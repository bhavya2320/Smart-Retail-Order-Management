const { Product, StockAlert, WorkflowExecution, Notification, User } = require("../models");

async function runStockMonitoring(shopId) {
  const key = `stock.monitor:${shopId}:${new Date().toISOString().slice(0, 16)}`;
  let execution;
  try {
    execution = await WorkflowExecution.create({
      shopId, workflow: "stock.monitor", entityType: "shop", entityId: String(shopId),
      dedupeKey: key
    });
  } catch (error) {
    if (error && error.code === 11000) return { duplicate: true };
    throw error;
  }

  const products = await Product.find({ shopId, isActive: true });
  let created = 0;
  let resolved = 0;

  for (const product of products) {
    const available = product.stock - product.reserved;
    if (available <= product.lowStockThreshold) {
      const active = await StockAlert.findOne({ shopId, product: product._id, status: "active" });
      if (!active) {
        const alert = await StockAlert.create({
          shopId, product: product._id, name: product.name, sku: product.sku,
          availableStock: available, threshold: product.lowStockThreshold
        });
        created += 1;
        const users = await User.find({ _id: shopId, isActive: true }).select("_id email");
        for (const user of users) {
          await Notification.create({
            shopId,
            recipient: user.email,
            channel: ["email", "sms", "whatsapp"].includes(process.env.NOTIFICATION_PROVIDER)
              ? process.env.NOTIFICATION_PROVIDER
              : "mock",
            template: "stock.low",
            subject: "Low stock alert",
            body: `${product.name} (${product.sku}) has ${available} units available; threshold is ${product.lowStockThreshold}.`,
            dedupeKey: `stock.notification:${alert._id}:${user._id}`,
            status: "pending"
          }).catch(error => {
            if (!error || error.code !== 11000) throw error;
          });
        }
      } else if (active.availableStock !== available) {
        active.availableStock = available;
        active.threshold = product.lowStockThreshold;
        await active.save();
      }
    } else {
      const active = await StockAlert.find({ shopId, product: product._id, status: "active" });
      for (const alert of active) {
        alert.status = "resolved";
        alert.resolvedAt = new Date();
        alert.resolvedAvailableStock = available;
        await alert.save();
        resolved += 1;
      }
    }
  }

  execution.status = "succeeded";
  execution.completedAt = new Date();
  execution.details = { checked: products.length, created, resolved };
  await execution.save();
  return { checked: products.length, created, resolved };
}

module.exports = { runStockMonitoring };
