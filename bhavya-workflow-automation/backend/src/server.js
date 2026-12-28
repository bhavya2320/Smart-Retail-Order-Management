require("dotenv").config();
const express=require("express");const cors=require("cors");const helmet=require("helmet");const morgan=require("morgan");const rateLimit=require("express-rate-limit");
const connectDB=require("./config/db");const authRoutes=require("./routes/auth");const productRoutes=require("./routes/products");const customerRoutes=require("./routes/customers");const orderRoutes=require("./routes/orders");const analyticsRoutes=require("./routes/analytics");const repeatRoutes=require("./routes/repeatOrders");
const automationRoutes=require("./routes/automation");
const {runStockMonitoring}=require("./services/stockMonitor");
const {sendPendingNotifications}=require("./services/notificationService");
const {User}=require("./models");
const {processDueRepeatOrders}=require("./services/repeatOrderService");
const {processOutboxEvents}=require("./services/workflowService");
const app=express();
function validateStartupSecrets(){
  for(const name of ["JWT_ACCESS_SECRET","JWT_REFRESH_SECRET"]){
    if(!process.env[name]||process.env[name].length<32){
      throw new Error(`${name} is missing or shorter than 32 characters`);
    }
  }
}
app.disable("x-powered-by");
app.use(helmet());
const origins=(process.env.FRONTEND_ORIGIN||"http://localhost:3000").split(",").map(x=>x.trim());
app.use(cors({origin:(origin,cb)=>!origin||origins.includes(origin)?cb(null,true):cb(new Error("Origin not allowed by CORS")),credentials:true}));
app.use(express.json({limit:"1mb"}));app.use(morgan("dev"));
app.use("/api/v1",rateLimit({windowMs:15*60*1000,limit:300,standardHeaders:true,legacyHeaders:false}));
app.get("/health",(req,res)=>res.json({success:true,status:"healthy",service:"VyaparMitra API",timestamp:new Date().toISOString()}));
app.use("/api/v1/auth",authRoutes);
app.use("/api/v1/products",productRoutes);
app.use("/api/v1/customers",customerRoutes);
app.use("/api/v1/orders",orderRoutes);
app.use("/api/v1/analytics",analyticsRoutes);
app.use("/api/v1/reports",analyticsRoutes);
app.use("/api/v1/repeat-orders",repeatRoutes);
app.use("/api/v1/automation",automationRoutes);
app.use((req,res)=>res.status(404).json({success:false,message:"Route not found",path:req.originalUrl}));
app.use((err,req,res,next)=>{if(err.name==="ZodError")return res.status(400).json({success:false,message:"Validation failed",errors:err.issues||err.errors});if(err.code===11000)return res.status(409).json({success:false,message:"Duplicate value",fields:err.keyValue});console.error(err);res.status(err.status||500).json({success:false,message:process.env.NODE_ENV==="production"?"Internal server error":err.message||"Internal server error"});});
const port=process.env.PORT||5000;
Promise.resolve().then(validateStartupSecrets).then(()=>connectDB()).then(()=>{
  app.listen(port,()=>{
    console.log(`VyaparMitra API listening on http://localhost:${port}`);
    const intervalMs=Math.max(60000,Number(process.env.STOCK_MONITOR_INTERVAL_MS||300000));
    setInterval(async()=>{
      try {
        const users=await User.find({isActive:true}).select("_id");
        for(const user of users){
          await runStockMonitoring(user._id);
          await processDueRepeatOrders({shopId:user._id,actorId:user._id});
          await processOutboxEvents({shopId:user._id});
        }
        await sendPendingNotifications();
      } catch(error){console.error("Automation monitor cycle failed:",error.message);}
    },intervalMs).unref();
  });
}).catch(err=>{console.error("Startup failed:",err.message);process.exit(1);});
module.exports=app;
