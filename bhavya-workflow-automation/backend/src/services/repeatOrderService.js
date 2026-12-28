const { RepeatOrderTemplate, Product, Order, WorkflowExecution, Customer } = require("../models");
const { runTransaction } = require("../utils/transactions");
const { publishEvent } = require("./workflowService");
const { enqueueNotification } = require("./notificationService");

async function processDueRepeatOrders({ shopId, actorId, now = new Date() }) {
  const templates = await RepeatOrderTemplate.find({ shopId, enabled: true, nextRunAt: { $lte: now } });
  let checked = 0;
  let created = 0;
  for (const template of templates) {
    checked += 1;
    const scheduleKey = template.nextRunAt.toISOString();
    let execution;
    try {
      execution = await WorkflowExecution.create({
        shopId,
        workflow: "repeat-order.generation",
        entityType: "repeat-order-template",
        entityId: String(template._id),
        dedupeKey: `repeat-order:${template._id}:${scheduleKey}`
      });
    } catch (error) {
      if (error && error.code === 11000) continue;
      throw error;
    }

    try {
      const order = await runTransaction(async (session) => {
        const quantities = new Map();
        for (const line of template.items) {
          quantities.set(String(line.product), (quantities.get(String(line.product)) || 0) + line.quantity);
        }
        const items = [];
        for (const [productId, quantity] of quantities) {
          const product = await Product.findOne({ _id: productId, shopId, isActive: true }).session(session || null);
          if (!product || product.stock - product.reserved < quantity) {
            const error = new Error("Insufficient stock for repeat order");
            error.status = 409;
            throw error;
          }
          items.push({ product: product._id, name: product.name, sku: product.sku, quantity, unitPrice: product.price, lineTotal: product.price * quantity });
        }
        const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
        const [createdOrder] = await Order.create([{
          shopId,
          orderNumber: `VM-REPEAT-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          customer: template.customer,
          customerName: template.customerName,
          items,
          subtotal,
          total: subtotal,
          status: "pending",
          createdBy: actorId,
          notes: "Created by repeat-order automation"
        }], session ? { session } : undefined);
        await publishEvent({
          shopId,
          eventType: "order.created",
          payload: { orderId: String(createdOrder._id), repeatTemplateId: String(template._id) },
          dedupeKey: `order.created:${createdOrder._id}`,
          session
        });
        const days = template.cadence === "weekly" ? 7 : template.cadence === "monthly" ? 30 : 30;
        template.nextRunAt = new Date(now.getTime() + days * 86400000);
        await template.save({ session: session || undefined });
        return createdOrder;
      });

      execution.status = "succeeded";
      execution.completedAt = new Date();
      execution.details = { orderId: String(order._id) };
      await execution.save();
      const customer = template.customer ? await Customer.findOne({ _id: template.customer, shopId }) : null;
      const provider = process.env.NOTIFICATION_PROVIDER;
      const channel = ["email", "sms", "whatsapp"].includes(provider) ? provider : "mock";
      await enqueueNotification({
        shopId,
        customer: template.customer,
        recipient: customer?.email || customer?.phone,
        channel,
        template: "repeat.reminder",
        entity: template,
        dedupeKey: `repeat.reminder:${template._id}:${now.toISOString().slice(0, 10)}`
      });
      created += 1;
    } catch (error) {
      execution.status = "failed";
      execution.completedAt = new Date();
      execution.error = error.message;
      execution.details = { statusCode: error.status || 500 };
      await execution.save();
    }
  }
  return { checked, created };
}

module.exports = { processDueRepeatOrders };
