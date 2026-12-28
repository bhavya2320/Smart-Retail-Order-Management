const crypto = require("crypto");
const { OutboxEvent } = require("../models");

async function publishEvent({ shopId, eventType, payload, dedupeKey, session }) {
  try {
    await OutboxEvent.create([{
      shopId,
      eventType,
      payload,
      dedupeKey,
      status: "pending",
      maxAttempts: Math.max(1, Number(process.env.WORKFLOW_MAX_ATTEMPTS || 5)),
      nextAttemptAt: new Date()
    }], session ? { session } : undefined);
  } catch (error) {
    if (!error || error.code !== 11000) throw error;
  }
}

async function claimPendingEvents({ shopId, limit = 20 } = {}) {
  const claimToken = crypto.randomUUID();
  const now = new Date();
  const filter = {
    status: { $in: ["pending", "claimed", "failed"] },
    nextAttemptAt: { $lte: now },
    $or: [{ claimedAt: null }, { claimedAt: { $exists: false } }, { claimedAt: { $lte: new Date(now.getTime() - 300000) } }],
    $expr: { $lt: ["$attempts", "$maxAttempts"] }
  };
  if (shopId) filter.shopId = shopId;
  const events = await OutboxEvent.find(filter).sort({ nextAttemptAt: 1 }).limit(limit);

  const claimed = [];
  for (const event of events) {
    const result = await OutboxEvent.findOneAndUpdate(
      { _id: event._id, status: event.status, attempts: { $lt: event.maxAttempts }, nextAttemptAt: { $lte: now } },
      { $set: { status: "claimed", claimToken, claimedAt: now } },
      { new: true }
    );
    if (result) claimed.push(result);
  }
  return { claimToken, events: claimed };
}

async function completeEvent(event, resultDetails) {
  event.status = "succeeded";
  event.completedAt = new Date();
  event.lastError = undefined;
  event.payload = { ...event.payload, result: resultDetails };
  await event.save();
}

async function failEvent(event, error) {
  event.attempts += 1;
  event.lastError = error.message || "Workflow processing failed";
  if (event.attempts >= event.maxAttempts) {
    event.status = "dead";
  } else {
    event.status = "failed";
    event.nextAttemptAt = new Date(Date.now() + Math.min(3600000, 1000 * Math.pow(2, event.attempts)));
  }
  event.claimedAt = undefined;
  event.claimToken = undefined;
  await event.save();
}

async function processOutboxEvents({ shopId, limit = 20 }) {
  const claimed = await claimPendingEvents({ shopId, limit });
  const { Order } = require("../models");
  const { enqueueNotification } = require("./notificationService");
  let succeeded = 0;
  let failed = 0;
  for (const event of claimed.events) {
    try {
      if (event.eventType.startsWith("order.") && event.payload?.orderId) {
        const order = await Order.findOne({ _id: event.payload.orderId, shopId }).populate("customer");
        if (order) {
          await enqueueNotification({
            shopId,
            customer: order.customer?._id,
            recipient: order.customer?.email || order.customer?.phone,
            channel: "mock",
            template: event.eventType === "order.dispatched"
              ? "order.dispatched"
              : event.eventType === "order.delivered"
                ? "order.delivered"
                : event.eventType === "order.cancelled"
                  ? "order.cancelled"
                  : event.eventType === "order.confirmed"
                    ? "order.confirmed"
                    : "order.status_changed",
            entity: order,
            dedupeKey: `notification:${event.dedupeKey}`
          });
        }
      }
      await completeEvent(event, { processedAt: new Date().toISOString() });
      succeeded += 1;
    } catch (error) {
      await failEvent(event, error);
      failed += 1;
    }
  }
  return { claimed: claimed.events.length, succeeded, failed };
}

module.exports = { publishEvent, claimPendingEvents, completeEvent, failEvent, processOutboxEvents };
