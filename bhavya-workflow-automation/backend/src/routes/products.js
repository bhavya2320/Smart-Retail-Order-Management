const router = require("express").Router();
const { z } = require("zod");
const { Product, IdempotencyRecord } = require("../models");
const { requireAuth, allowRoles } = require("../middleware/auth");
const { asyncHandler, pageOptions, audit, sendList } = require("../utils/helpers");
const { adjustStock } = require("../services/inventoryService");
const { runTransaction } = require("../utils/transactions");
const { requestHash, validateIdempotencyKey } = require("../utils/idempotency");
router.use(requireAuth);
const schema = z.object({ name: z.string().min(1), sku: z.string().min(1), category: z.string().optional(), description: z.string().optional(), price: z.coerce.number().min(0), costPrice: z.coerce.number().min(0).optional(), stock: z.coerce.number().int().min(0).optional(), lowStockThreshold: z.coerce.number().int().min(0).optional() });
router.get("/", asyncHandler(async (req,res)=>{ const {page,limit,skip}=pageOptions(req.query); const filter={shopId:req.shopId,isActive:true}; if(req.query.search) filter.$or=[{name:new RegExp(req.query.search,"i")},{sku:new RegExp(req.query.search,"i")}]; if(req.query.category) filter.category=req.query.category; const [data,total]=await Promise.all([Product.find(filter).sort({createdAt:-1}).skip(skip).limit(limit),Product.countDocuments(filter)]); sendList(res,data,total,page,limit); }));
router.get("/:id", asyncHandler(async(req,res)=>{const p=await Product.findOne({_id:req.params.id,shopId:req.shopId,isActive:true}); if(!p)return res.status(404).json({success:false,message:"Product not found"}); res.json({success:true,data:p});}));
router.post("/", allowRoles("owner","sales"), asyncHandler(async(req,res)=>{const input=schema.parse(req.body); const p=await Product.create({...input,shopId:req.shopId}); await audit(req,"product.created","product",p._id); res.status(201).json({success:true,data:p});}));
router.patch("/:id", allowRoles("owner","sales"), asyncHandler(async(req,res)=>{const input=schema.partial().parse(req.body); const p=await Product.findOneAndUpdate({_id:req.params.id,shopId:req.shopId,isActive:true},{$set:input},{new:true,runValidators:true}); if(!p)return res.status(404).json({success:false,message:"Product not found"}); await audit(req,"product.updated","product",p._id,input); res.json({success:true,data:p});}));
router.delete("/:id", allowRoles("owner"), asyncHandler(async(req,res)=>{const p=await Product.findOneAndUpdate({_id:req.params.id,shopId:req.shopId},{$set:{isActive:false}},{new:true}); if(!p)return res.status(404).json({success:false,message:"Product not found"}); await audit(req,"product.archived","product",p._id); res.json({success:true,message:"Product archived"});}));
router.post("/:id/adjust-stock", allowRoles("owner"), asyncHandler(async(req,res)=>{
  const b=z.object({quantity:z.coerce.number().int().refine(n=>n!==0),reason:z.string().min(2)}).parse(req.body);
  const key=validateIdempotencyKey(req);
  const hash=requestHash({productId:req.params.id,...b});
  if(key){
    const existing=await IdempotencyRecord.findOne({shopId:req.shopId,operation:"inventory.adjust",key});
    if(existing){
      if(existing.requestHash!==hash)return res.status(409).json({success:false,message:"Idempotency-Key was reused with a different request"});
      return res.json({success:true,data:existing.response,replayed:true});
    }
  }
  const p=await runTransaction(async(session)=>{
    const adjusted=await adjustStock({shopId:req.shopId,productId:req.params.id,quantity:b.quantity,session,actorId:req.user._id,reason:b.reason,entityId:req.params.id});
    await audit(req,"inventory.adjusted","product",adjusted._id,b);
    return adjusted;
  });
  if(key){
    await IdempotencyRecord.create({
      shopId:req.shopId,
      operation:"inventory.adjust",
      key,
      requestHash:hash,
      entityType:"product",
      entityId:p._id,
      response:p,
      statusCode:200,
      expiresAt:new Date(Date.now()+24*3600000)
    }).catch(error=>{
      if(!error||error.code!==11000)throw error;
    });
  }
  res.json({success:true,data:p,replayed:false});
}));
router.get("/inventory/low-stock", asyncHandler(async(req,res)=>{const data=await Product.find({shopId:req.shopId,isActive:true,$expr:{$lte:[{$subtract:["$stock","$reserved"]},"$lowStockThreshold"]}}).sort({stock:1}); res.json({success:true,data});}));
module.exports=router;
