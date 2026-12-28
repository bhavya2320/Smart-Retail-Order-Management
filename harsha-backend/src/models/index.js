const mongoose = require("mongoose");
const { Schema, model } = mongoose;

const opts = { timestamps: true, versionKey: false };
const userSchema = new Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, lowercase: true, trim: true, unique: true },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ["owner", "sales", "dispatch"], default: "owner" },
  shopName: { type: String, default: "My Store" },
  isActive: { type: Boolean, default: true },
  refreshTokenHash: { type: String, select: false }
}, opts);

const productSchema = new Schema({
  shopId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  name: { type: String, required: true, trim: true },
  sku: { type: String, required: true, trim: true },
  category: { type: String, default: "General" },
  description: String,
  price: { type: Number, required: true, min: 0 },
  costPrice: { type: Number, default: 0, min: 0 },
  stock: { type: Number, default: 0, min: 0 },
  reserved: { type: Number, default: 0, min: 0 },
  lowStockThreshold: { type: Number, default: 10, min: 0 },
  isActive: { type: Boolean, default: true }
}, opts);
productSchema.index({ shopId: 1, sku: 1 }, { unique: true });

const customerSchema = new Schema({
  shopId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  name: { type: String, required: true, trim: true },
  phone: { type: String, trim: true },
  email: { type: String, lowercase: true, trim: true },
  address: String,
  notes: String
}, opts);

const orderSchema = new Schema({
  shopId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  orderNumber: { type: String, required: true },
  customer: { type: Schema.Types.ObjectId, ref: "Customer" },
  customerName: String,
  items: [{ product: { type: Schema.Types.ObjectId, ref: "Product", required: true }, name: String, sku: String, quantity: { type: Number, min: 1, required: true }, unitPrice: { type: Number, min: 0, required: true }, lineTotal: Number }],
  subtotal: Number, tax: { type: Number, default: 0 }, discount: { type: Number, default: 0 },
  total: { type: Number, required: true }, paidAmount: { type: Number, default: 0 },
  paymentStatus: { type: String, enum: ["unpaid", "partial", "paid", "refunded"], default: "unpaid" },
  status: { type: String, enum: ["pending", "confirmed", "processing", "packed", "dispatched", "out_for_delivery", "delivered", "delivery_failed", "cancelled", "partially_returned", "returned"], default: "pending" },
  notes: String, createdBy: { type: Schema.Types.ObjectId, ref: "User" }
}, opts);
orderSchema.index({ shopId: 1, orderNumber: 1 }, { unique: true });

const paymentSchema = new Schema({
  shopId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  order: { type: Schema.Types.ObjectId, ref: "Order", required: true },
  method: { type: String, enum: ["cash", "upi", "card", "bank", "store_credit"], required: true },
  amount: { type: Number, required: true, min: 0.01 },
  reference: String,
  idempotencyKey: String,
  recordedBy: { type: Schema.Types.ObjectId, ref: "User" }
}, opts);
paymentSchema.index({ shopId: 1, idempotencyKey: 1 }, { unique: true, sparse: true });

const templateSchema = new Schema({
  shopId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  customer: { type: Schema.Types.ObjectId, ref: "Customer" },
  customerName: String,
  items: [{ product: { type: Schema.Types.ObjectId, ref: "Product" }, name: String, quantity: Number }],
  cadence: { type: String, enum: ["weekly", "monthly", "none"], default: "none" },
  nextRunAt: Date,
  enabled: { type: Boolean, default: false }
}, opts);

const auditSchema = new Schema({
  shopId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  actor: { type: Schema.Types.ObjectId, ref: "User" },
  action: String, entityType: String, entityId: String, details: Schema.Types.Mixed
}, opts);

module.exports = {
  User: model("User", userSchema),
  Product: model("Product", productSchema),
  Customer: model("Customer", customerSchema),
  Order: model("Order", orderSchema),
  Payment: model("Payment", paymentSchema),
  RepeatOrderTemplate: model("RepeatOrderTemplate", templateSchema),
  AuditLog: model("AuditLog", auditSchema)
};
