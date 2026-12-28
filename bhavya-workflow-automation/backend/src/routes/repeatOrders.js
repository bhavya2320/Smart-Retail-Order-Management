const router=require("express").Router();const crypto=require("crypto");const {z}=require("zod");const {RepeatOrderTemplate,Product,Order,Customer,WorkflowExecution,IdempotencyRecord}=require("../models");const {requireAuth}=require("../middleware/auth");const {asyncHandler}=require("../utils/helpers");const {validateIdempotencyKey,requestHash}=require("../utils/idempotency");const {runTransaction}=require("../utils/transactions");router.use(requireAuth);
router.get("/",asyncHandler(async(req,res)=>{const data=await RepeatOrderTemplate.find({shopId:req.shopId}).sort({createdAt:-1});res.json({success:true,data});}));
router.post("/",asyncHandler(async(req,res)=>{const b=z.object({customerId:z.string().optional(),customerName:z.string().optional(),items:z.array(z.object({productId:z.string(),quantity:z.coerce.number().int().positive()})).min(1),cadence:z.enum(["weekly","monthly","none"]).default("none"),enabled:z.boolean().default(false)}).parse(req.body);const items=[];for(const x of b.items){const p=await Product.findOne({_id:x.productId,shopId:req.shopId,isActive:true});if(!p)return res.status(404).json({success:false,message:"Product not found"});items.push({product:p._id,name:p.name,quantity:x.quantity});}const customer=b.customerId?await Customer.findOne({_id:b.customerId,shopId:req.shopId}):null;const t=await RepeatOrderTemplate.create({shopId:req.shopId,customer:customer?._id,customerName:customer?.name||b.customerName,items,cadence:b.cadence,enabled:b.enabled,nextRunAt:b.enabled?new Date(Date.now()+(b.cadence==="weekly"?7:30)*86400000):null});res.status(201).json({success:true,data:t});}));
router.post("/:id/create-order",asyncHandler(async(req,res)=>{
  const key=validateIdempotencyKey(req);
  const hash=requestHash({templateId:req.params.id});
  if(key){
    const existing=await IdempotencyRecord.findOne({shopId:req.shopId,operation:"repeat.create",key});
    if(existing){
      if(existing.requestHash!==hash)return res.status(409).json({success:false,message:"Idempotency-Key was reused with a different request"});
      return res.json(existing.response);
    }
  }
  const result=await runTransaction(async(session)=>{
    const t=await RepeatOrderTemplate.findOne({_id:req.params.id,shopId:req.shopId}).session(session||null);
    if(!t){const error=new Error("Template not found");error.status=404;throw error;}
    const quantities=new Map();
    for(const x of t.items)quantities.set(String(x.product),(quantities.get(String(x.product))||0)+x.quantity);
    const items=[];
    for(const [productId,quantity] of quantities){
      const p=await Product.findOne({_id:productId,shopId:req.shopId,isActive:true}).session(session||null);
      if(!p||p.stock-p.reserved<quantity){const error=new Error("Insufficient stock for repeat order");error.status=409;throw error;}
      items.push({product:p._id,name:p.name,sku:p.sku,quantity,unitPrice:p.price,lineTotal:p.price*quantity});
    }
    const subtotal=items.reduce((s,x)=>s+x.lineTotal,0);
    const executionKey=`repeat.manual:${t._id}:${key||crypto.randomUUID()}`;
    try {
      await WorkflowExecution.create([{shopId:req.shopId,workflow:"repeat-order.manual",entityType:"repeat-order-template",entityId:String(t._id),dedupeKey:executionKey}],session?{session}:undefined);
    } catch(error){if(!error||error.code!==11000)throw error;}
    const [order]=await Order.create([{shopId:req.shopId,orderNumber:`VM-${Date.now()}-${Math.floor(Math.random()*1000)}`,customer:t.customer,customerName:t.customerName,items,subtotal,tax:0,discount:0,total:subtotal,status:"pending",createdBy:req.user._id,notes:"Created from repeat-order template"}],session?{session}:undefined);
    if(t.enabled){const days=t.cadence==="weekly"?7:t.cadence==="monthly"?30:30;t.nextRunAt=new Date(Date.now()+days*86400000);await t.save({session:session||undefined});}
    return order;
  });
  if(key){
    await IdempotencyRecord.create({shopId:req.shopId,operation:"repeat.create",key,requestHash:hash,entityType:"order",entityId:result._id,response:{success:true,data:result,replayed:true},statusCode:201,expiresAt:new Date(Date.now()+24*3600000)}).catch(error=>{if(!error||error.code!==11000)throw error;});
  }
  res.status(201).json({success:true,data:result,replayed:false});
}));
module.exports=router;
