const router=require("express").Router();
const {z}=require("zod");
const {Order,Product,Customer,Payment,OrderStatusEvent,IdempotencyRecord}=require("../models");
const {requireAuth,allowRoles}=require("../middleware/auth");
const {asyncHandler,pageOptions,sendList,audit}=require("../utils/helpers");
const {transitionOrder,recordPayment,returnItems}=require("../services/orderService");
const {runTransaction}=require("../utils/transactions");
const {requestHash,validateIdempotencyKey}=require("../utils/idempotency");
const {publishEvent}=require("../services/workflowService");
router.use(requireAuth);
router.get("/",asyncHandler(async(req,res)=>{const {page,limit,skip}=pageOptions(req.query);const f={shopId:req.shopId};if(req.query.status)f.status=req.query.status;if(req.query.search)f.orderNumber=new RegExp(req.query.search,"i");const [data,total]=await Promise.all([Order.find(f).populate("customer","name phone").sort({createdAt:-1}).skip(skip).limit(limit),Order.countDocuments(f)]);sendList(res,data,total,page,limit);}));
router.post("/",asyncHandler(async(req,res)=>{
  const b=z.object({customerId:z.string().optional(),customerName:z.string().optional(),items:z.array(z.object({productId:z.string(),quantity:z.coerce.number().int().positive()})).min(1),tax:z.coerce.number().min(0).default(0),discount:z.coerce.number().min(0).default(0),notes:z.string().optional()}).parse(req.body);
  const idempotencyKey=validateIdempotencyKey(req);
  if(idempotencyKey){
    const existing=await IdempotencyRecord.findOne({shopId:req.shopId,operation:"order.create",key:idempotencyKey});
    if(existing){
      if(existing.requestHash!==requestHash(b))return res.status(409).json({success:false,message:"Idempotency-Key was reused with a different request"});
      return res.json({success:true,data:existing.response,replayed:true});
    }
  }
  const result=await runTransaction(async(session)=>{
    let customer=null;
    if(b.customerId){
      customer=await Customer.findOne({_id:b.customerId,shopId:req.shopId}).session(session||null);
      if(!customer){const error=new Error("Customer not found");error.status=404;throw error;}
    }
    const quantities=new Map();
    for(const line of b.items)quantities.set(line.productId,(quantities.get(line.productId)||0)+line.quantity);
    const items=[];
    for(const [productId,quantity] of quantities){
      const product=await Product.findOne({_id:productId,shopId:req.shopId,isActive:true}).session(session||null);
      if(!product){const error=new Error(`Product ${productId} not found`);error.status=404;throw error;}
      if(product.stock-product.reserved<quantity){const error=new Error(`Insufficient available stock for ${product.name}`);error.status=409;throw error;}
      items.push({product:product._id,name:product.name,sku:product.sku,quantity,unitPrice:product.price,lineTotal:product.price*quantity});
    }
    const subtotal=items.reduce((sum,line)=>sum+line.lineTotal,0);
    if(b.discount>subtotal){const error=new Error("Discount cannot exceed subtotal");error.status=400;throw error;}
    const total=Math.max(0,subtotal+b.tax-b.discount);
    const [order]=await Order.create([{
      shopId:req.shopId,
      orderNumber:idempotencyKey?`VM-${idempotencyKey}`:`VM-${Date.now()}-${Math.floor(Math.random()*1000)}`,
      customer:customer?._id,
      customerName:customer?.name||b.customerName||"Walk-in customer",
      items,subtotal,tax:b.tax,discount:b.discount,total,notes:b.notes,createdBy:req.user._id,status:"pending"
    }],session?{session}:undefined);
    await audit(req,"order.created","order",order._id);
    await publishEvent({shopId:req.shopId,eventType:"order.created",payload:{orderId:String(order._id)},dedupeKey:`order.created:${order._id}`,session});
    return order;
  });
  if(idempotencyKey){
    await IdempotencyRecord.create({
      shopId:req.shopId,
      operation:"order.create",
      key:idempotencyKey,
      requestHash:requestHash(b),
      entityType:"order",
      entityId:result._id,
      response:result,
      statusCode:201,
      expiresAt:new Date(Date.now()+24*3600000)
    }).catch(error=>{
      if(!error||error.code!==11000)throw error;
    });
  }
  res.status(201).json({success:true,data:result,replayed:false});
}));
router.get("/:id",asyncHandler(async(req,res)=>{const o=await Order.findOne({_id:req.params.id,shopId:req.shopId}).populate("customer");if(!o)return res.status(404).json({success:false,message:"Order not found"});const payments=await Payment.find({order:o._id,shopId:req.shopId});res.json({success:true,data:{...o.toObject(),payments}});}));
router.patch("/:id/status",allowRoles("owner","sales","dispatch"),asyncHandler(async(req,res)=>{
  const {status}=z.object({status:z.enum(["confirmed","processing","packed","dispatched","out_for_delivery","delivered","delivery_failed","cancelled"])}).parse(req.body);
  const idempotencyKey=validateIdempotencyKey(req);
  const hash=requestHash({orderId:req.params.id,status});
  if(idempotencyKey){
    const existing=await IdempotencyRecord.findOne({shopId:req.shopId,operation:"order.status",key:idempotencyKey});
    if(existing){
      if(existing.requestHash!==hash)return res.status(409).json({success:false,message:"Idempotency-Key was reused with a different request"});
      return res.json(existing.response);
    }
  }
  const changed=await runTransaction(async(session)=>{
    const o=await Order.findOne({_id:req.params.id,shopId:req.shopId}).session(session||null);
    if(!o){const error=new Error("Order not found");error.status=404;throw error;}
    const previous=o.status;
    const updated=await transitionOrder({order:o,toStatus:status,shopId:req.shopId,actorId:req.user._id,session});
    await audit(req,"order.status_changed","order",o._id,{previousStatus:previous,newStatus:status,trigger:"api"});
    return updated;
  });
  if(idempotencyKey){
    await IdempotencyRecord.create({
      shopId:req.shopId,
      operation:"order.status",
      key:idempotencyKey,
      requestHash:hash,
      entityType:"order",
      entityId:changed._id,
      response:{success:true,data:changed,replayed:true},
      statusCode:200,
      expiresAt:new Date(Date.now()+24*3600000)
    }).catch(error=>{
      if(!error||error.code!==11000)throw error;
    });
  }
  res.json({success:true,data:changed,replayed:false});
}));
router.post("/:id/payments",asyncHandler(async(req,res)=>{
  const b=z.object({method:z.enum(["cash","upi","card","bank","store_credit"]),amount:z.coerce.number().positive(),reference:z.string().optional()}).parse(req.body);
  const key=validateIdempotencyKey(req);
  const hash=requestHash({orderId:req.params.id,...b});
  if(key){
    const existing=await IdempotencyRecord.findOne({shopId:req.shopId,operation:"order.payment",key});
    if(existing){
      if(existing.requestHash!==hash)return res.status(409).json({success:false,message:"Idempotency-Key was reused with a different request"});
      return res.json(existing.response);
    }
  }
  const result=await runTransaction(async(session)=>{
    const o=await Order.findOne({_id:req.params.id,shopId:req.shopId}).session(session||null);
    if(!o){const error=new Error("Order not found");error.status=404;throw error;}
    const recorded=await recordPayment({order:o,shopId:req.shopId,actorId:req.user._id,input:b,idempotencyKey:key,session});
    await audit(req,"payment.recorded","payment",recorded.payment._id,{orderId:o._id,amount:b.amount});
    return recorded;
  });
  if(key){
    await IdempotencyRecord.create({
      shopId:req.shopId,
      operation:"order.payment",
      key,
      requestHash:hash,
      entityType:"payment",
      entityId:result.payment._id,
      response:{success:true,data:result.payment,replayed:true,order:result.order},
      statusCode:result.replayed?200:201,
      expiresAt:new Date(Date.now()+24*3600000)
    }).catch(error=>{
      if(!error||error.code!==11000)throw error;
    });
  }
  res.status(result.replayed?200:201).json({success:true,data:result.payment,replayed:result.replayed,order:result.order});
}));
router.post("/:id/returns",asyncHandler(async(req,res)=>{
  const b=z.object({reason:z.string().min(2),items:z.array(z.object({productId:z.string(),quantity:z.coerce.number().int().positive()})).min(1)}).parse(req.body);
  const key=validateIdempotencyKey(req);
  const hash=requestHash({orderId:req.params.id,...b});
  if(key){
    const existing=await IdempotencyRecord.findOne({shopId:req.shopId,operation:"order.return",key});
    if(existing){
      if(existing.requestHash!==hash)return res.status(409).json({success:false,message:"Idempotency-Key was reused with a different request"});
      return res.json(existing.response);
    }
  }
  const result=await runTransaction(async(session)=>{
    const o=await Order.findOne({_id:req.params.id,shopId:req.shopId}).session(session||null);
    if(!o){const error=new Error("Order not found");error.status=404;throw error;}
    const returned=await returnItems({order:o,shopId:req.shopId,actorId:req.user._id,reason:b.reason,lines:b.items,idempotencyKey:key,session});
    await audit(req,"return.received","order",o._id,{reason:b.reason,refund:returned.refundAmount||0,replayed:returned.replayed});
    return returned;
  });
  if(key){
    const response={
      success:true,
      replayed:true,
      data:{order:result.order,refund:result.refundAmount||0,notice:"Refund must be recorded against the original payment separately."}
    };
    await IdempotencyRecord.create({
      shopId:req.shopId,
      operation:"order.return",
      key,
      requestHash:hash,
      entityType:"order",
      entityId:result.order._id,
      response,
      statusCode:201,
      expiresAt:new Date(Date.now()+24*3600000)
    }).catch(error=>{
      if(!error||error.code!==11000)throw error;
    });
  }
  res.status(result.replayed?200:201).json({
    success:true,
    replayed:result.replayed,
    data:{order:result.order,refund:result.refundAmount||0,notice:"Refund must be recorded against the original payment separately."}
  });
}));
router.patch("/:id",asyncHandler(async(req,res)=>{const b=z.object({notes:z.string().optional()}).parse(req.body);const o=await Order.findOneAndUpdate({_id:req.params.id,shopId:req.shopId,status:"pending"},{$set:b},{new:true});if(!o)return res.status(404).json({success:false,message:"Pending order not found"});res.json({success:true,data:o});}));
module.exports=router;
