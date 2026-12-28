const { Notification, AuditLog } = require("../models");

const templates = Object.freeze({
  "order.confirmed": (order) => ({ subject: "Order confirmed", body: `Your order ${order.orderNumber} has been confirmed.` }),
  "order.status_changed": (order, status) => ({ subject: "Order status updated", body: `Your order ${order.orderNumber} is now ${status}.` }),
  "order.dispatched": (order) => ({ subject: "Order dispatched", body: `Your order ${order.orderNumber} has been dispatched.` }),
  "order.delivered": (order) => ({ subject: "Order delivered", body: `Your order ${order.orderNumber} has been delivered.` }),
  "order.cancelled": (order) => ({ subject: "Order cancelled", body: `Your order ${order.orderNumber} has been cancelled.` }),
  "repeat.reminder": (template) => ({ subject: "Repeat order reminder", body: `A repeat order is due for ${template.customerName || "your customer"}.` }),
  "stock.low": (product) => ({ subject: "Low stock alert", body: `${product.name} (${product.sku}) has ${product.stock - product.reserved} units available; threshold is ${product.lowStockThreshold}.` })
});

function configuredProvider() {
  if (process.env.NOTIFICATION_PROVIDER === "mock") return "mock";
  if (["email", "sms", "whatsapp", "webhook"].includes(process.env.NOTIFICATION_PROVIDER) && process.env.NOTIFICATION_WEBHOOK_URL) {
    return process.env.NOTIFICATION_PROVIDER;
  }
  return null;
}

async function enqueueNotification({ shopId, customer, recipient, channel = "mock", template, entity, dedupeKey }) {
  const templateFactory = templates[template];
  if (!templateFactory) throw new Error(`Unknown notification template: ${template}`);
  const content = templateFactory(entity, entity.status);
  try {
    return await Notification.create({
      shopId, customer, recipient, channel, template, subject: content.subject, body: content.body,
      dedupeKey, status: "pending"
    });
  } catch (error) {
    if (error && error.code === 11000) return Notification.findOne({ shopId, dedupeKey });
    throw error;
  }
}

async function sendPendingNotifications(limit = 20) {
  const provider = configuredProvider();
  const notifications = await Notification.find({
    status: { $in: ["pending", "retry"] },
    $or: [{ retryAt: null }, { retryAt: { $exists: false } }, { retryAt: { $lte: new Date() } }]
  }).sort({ createdAt: 1 }).limit(limit);

  for (const notification of notifications) {
    const attemptedAt = new Date();
    if (!provider) {
      notification.attempts.push({ attemptedAt, provider: "none", success: false, error: "No notification provider configured" });
      const maxAttempts = Math.max(1, Number(process.env.NOTIFICATION_MAX_ATTEMPTS || 5));
      if (notification.attempts.length >= maxAttempts) {
        notification.status = "failed";
        notification.failedAt = attemptedAt;
      } else {
        notification.status = "retry";
        notification.retryAt = new Date(Date.now() + Math.min(3600000, 1000 * Math.pow(2, notification.attempts.length)));
      }
      await notification.save();
      continue;
    }
    if (provider === "mock") {
      notification.status = "sent";
      notification.sentAt = attemptedAt;
      notification.attempts.push({ attemptedAt, provider: "mock", success: true });
      await notification.save();
      continue;
    }

    try {
      if (!notification.recipient) throw new Error("Notification recipient is missing");
      const headers = {
        "Content-Type": "application/json",
        ...(process.env.NOTIFICATION_WEBHOOK_TOKEN ? { Authorization: `Bearer ${process.env.NOTIFICATION_WEBHOOK_TOKEN}` } : {})
      };
      const response = await fetch(process.env.NOTIFICATION_WEBHOOK_URL, {
        method: "POST",
        headers,
        body: JSON.stringify({
          channel: provider,
          recipient: notification.recipient,
          subject: notification.subject,
          body: notification.body,
          dedupeKey: notification.dedupeKey
        })
      });
      if (!response.ok) throw new Error(`Provider returned HTTP ${response.status}`);
      notification.status = "sent";
      notification.sentAt = attemptedAt;
      notification.attempts.push({ attemptedAt, provider, success: true });
    } catch (error) {
      notification.attempts.push({ attemptedAt, provider, success: false, error: error.message });
      const maxAttempts = Math.max(1, Number(process.env.NOTIFICATION_MAX_ATTEMPTS || 5));
      if (notification.attempts.length >= maxAttempts) {
        notification.status = "failed";
        notification.failedAt = attemptedAt;
      } else {
        notification.status = "retry";
        notification.retryAt = new Date(Date.now() + Math.min(3600000, 1000 * Math.pow(2, notification.attempts.length)));
      }
    }
    await notification.save();
  }
  return { processed: notifications.length, provider: provider || null };
}

module.exports = { templates, configuredProvider, enqueueNotification, sendPendingNotifications };
