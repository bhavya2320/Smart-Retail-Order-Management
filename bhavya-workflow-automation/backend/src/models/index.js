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
  notes: String, createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  returnedItems: [{
    product: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    quantity: { type: Number, min: 1, required: true },
    returnedAt: { type: Date, default: Date.now }
  }]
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

const statusEventSchema = new Schema({
  shopId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  order: { type: Schema.Types.ObjectId, ref: "Order", required: true, index: true },
  fromStatus: { type: String, required: true },
  toStatus: { type: String, required: true },
  event: { type: String, required: true },
  actor: { type: Schema.Types.ObjectId, ref: "User" },
  occurredAt: { type: Date, default: Date.now }
}, opts);
statusEventSchema.index({ order: 1, event: 1 }, { unique: true });

const notificationSchema = new Schema({
  shopId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  customer: { type: Schema.Types.ObjectId, ref: "Customer" },
  recipient: { type: String, trim: true },
  channel: { type: String, enum: ["email", "sms", "whatsapp", "mock"], default: "mock" },
  template: { type: String, required: true },
  subject: String,
  body: { type: String, required: true },
  status: { type: String, enum: ["pending", "sent", "failed", "retry"], default: "pending" },
  dedupeKey: { type: String, required: true },
  attempts: [{
    attemptedAt: { type: Date, default: Date.now },
    provider: String,
    success: Boolean,
    error: String
  }],
  sentAt: Date,
  failedAt: Date,
  retryAt: Date
}, opts);
notificationSchema.index({ shopId: 1, dedupeKey: 1 }, { unique: true });

const stockAlertSchema = new Schema({
  shopId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  product: { type: Schema.Types.ObjectId, ref: "Product", required: true },
  name: { type: String, required: true },
  sku: { type: String, required: true },
  availableStock: { type: Number, required: true },
  threshold: { type: Number, required: true },
  status: { type: String, enum: ["active", "resolved"], default: "active" },
  resolvedAt: Date,
  resolvedAvailableStock: Number
}, opts);
stockAlertSchema.index({ shopId: 1, product: 1, status: 1 });

const workflowExecutionSchema = new Schema({
  shopId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  workflow: { type: String, required: true },
  entityType: { type: String, required: true },
  entityId: { type: String, required: true },
  dedupeKey: { type: String, required: true },
  status: { type: String, enum: ["running", "succeeded", "failed"], default: "running" },
  startedAt: { type: Date, default: Date.now },
  completedAt: Date,
  details: Schema.Types.Mixed,
  error: String
}, opts);
workflowExecutionSchema.index({ shopId: 1, dedupeKey: 1 }, { unique: true });

const idempotencySchema = new Schema({
  shopId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  operation: { type: String, required: true },
  key: { type: String, required: true },
  requestHash: { type: String, required: true },
  entityType: { type: String, required: true },
  entityId: { type: Schema.Types.ObjectId, required: true },
  response: Schema.Types.Mixed,
  statusCode: { type: Number, default: 200 },
  expiresAt: { type: Date, required: true }
}, opts);
idempotencySchema.index({ shopId: 1, operation: 1, key: 1 }, { unique: true });
idempotencySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const outboxSchema = new Schema({
  shopId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  eventType: { type: String, required: true },
  payload: { type: Schema.Types.Mixed, required: true },
  dedupeKey: { type: String, required: true },
  status: { type: String, enum: ["pending", "claimed", "succeeded", "failed", "dead"], default: "pending" },
  attempts: { type: Number, default: 0, min: 0 },
  maxAttempts: { type: Number, default: 5, min: 1 },
  claimedAt: Date,
  claimToken: String,
  nextAttemptAt: { type: Date, default: Date.now },
  completedAt: Date,
  lastError: String
}, opts);
outboxSchema.index({ shopId: 1, dedupeKey: 1 }, { unique: true });
outboxSchema.index({ status: 1, nextAttemptAt: 1 });

const refundSchema = new Schema({
  shopId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  order: { type: Schema.Types.ObjectId, ref: "Order", required: true, index: true },
  payment: { type: Schema.Types.ObjectId, ref: "Payment" },
  amount: { type: Number, required: true, min: 0.01 },
  reason: { type: String, required: true },
  dedupeKey: { type: String, required: true },
  recordedBy: { type: Schema.Types.ObjectId, ref: "User" }
}, opts);
refundSchema.index({ shopId: 1, dedupeKey: 1 }, { unique: true });
refundSchema.index({ shopId: 1, order: 1 });

const inventoryLedgerSchema = new Schema({
  shopId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  product: { type: Schema.Types.ObjectId, ref: "Product", required: true, index: true },
  sku: { type: String, required: true },
  change: { type: Number, required: true },
  reservedChange: { type: Number, default: 0 },
  resultingStock: { type: Number, required: true, min: 0 },
  resultingReserved: { type: Number, required: true, min: 0 },
  reason: { type: String, required: true },
  entityType: { type: String, required: true },
  entityId: { type: String, required: true },
  actor: { type: Schema.Types.ObjectId, ref: "User" }
}, opts);
inventoryLedgerSchema.index({ shopId: 1, product: 1, createdAt: -1 });

module.exports = {
  User: model("User", userSchema),
  Product: model("Product", productSchema),
  Customer: model("Customer", customerSchema),
  Order: model("Order", orderSchema),
  Payment: model("Payment", paymentSchema),
  RepeatOrderTemplate: model("RepeatOrderTemplate", templateSchema),
  AuditLog: model("AuditLog", auditSchema),
  OrderStatusEvent: model("OrderStatusEvent", statusEventSchema),
  Notification: model("Notification", notificationSchema),
  StockAlert: model("StockAlert", stockAlertSchema),
  WorkflowExecution: model("WorkflowExecution", workflowExecutionSchema),
  IdempotencyRecord: model("IdempotencyRecord", idempotencySchema),
  OutboxEvent: model("OutboxEvent", outboxSchema),
  Refund: model("Refund", refundSchema),
  InventoryLedger: model("InventoryLedger", inventoryLedgerSchema)
};
