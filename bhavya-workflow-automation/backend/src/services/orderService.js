const crypto = require("crypto");
const { Order, OrderStatusEvent, Payment, Refund } = require("../models");
const { aggregateLines, reserveQuantities, releaseQuantities, dispatchQuantities, restoreReturnedQuantities } = require("./inventoryService");
const { Product } = require("../models");
const { publishEvent } = require("./workflowService");

const transitions = Object.freeze({
  pending: ["confirmed", "cancelled"],
  confirmed: ["processing", "cancelled"],
  processing: ["packed", "cancelled"],
  packed: ["dispatched", "cancelled"],
  dispatched: ["out_for_delivery", "delivery_failed"],
  out_for_delivery: ["delivered", "delivery_failed"],
  delivery_failed: ["out_for_delivery", "cancelled"]
});

async function transitionOrder({ order, toStatus, shopId, actorId, session }) {
  if (!transitions[order.status]?.includes(toStatus)) {
    const error = new Error(`Cannot move order from ${order.status} to ${toStatus}`);
    error.status = 409;
    throw error;
  }

  const quantities = aggregateLines(order.items);
  if (toStatus === "confirmed") {
    await reserveQuantities({ shopId, quantities, session, entityId: order._id, actorId });
  }
  if (toStatus === "cancelled" && ["confirmed", "processing", "packed"].includes(order.status)) {
    await releaseQuantities({ shopId, quantities, session, entityId: order._id, actorId });
  }
  if (toStatus === "dispatched") {
    await dispatchQuantities({ shopId, quantities, session, entityId: order._id, actorId });
  }

  const previousStatus = order.status;
  const changed = await Order.findOneAndUpdate(
    { _id: order._id, shopId, status: previousStatus },
    { $set: { status: toStatus } },
    { new: true, session }
  );
  if (!changed) {
    if (toStatus === "confirmed") await releaseQuantities({ shopId, quantities, session, entityId: order._id, actorId });
    if (toStatus === "cancelled" && ["confirmed", "processing", "packed"].includes(order.status)) {
      await reserveQuantities({ shopId, quantities, session, entityId: order._id, actorId });
    }
    if (toStatus === "dispatched") {
      for (const [productId, quantity] of quantities) {
        await Product.updateOne({ _id: productId, shopId }, { $inc: { stock: quantity, reserved: quantity } }, { session });
      }
    }
    const error = new Error("Order status changed concurrently; retry the operation");
    error.status = 409;
    throw error;
  }

  try {
    await OrderStatusEvent.create([{
      shopId,
      order: changed._id,
      fromStatus: previousStatus,
      toStatus,
      event: `order.${toStatus}`,
      actor: actorId
    }], session ? { session } : undefined);
  } catch (error) {
    if (!error || error.code !== 11000) throw error;
  }

  await publishEvent({
    shopId,
    eventType: `order.${toStatus}`,
    payload: { orderId: String(changed._id), previousStatus, status: toStatus },
    dedupeKey: `order.event:${changed._id}:${toStatus}`,
    session
  });

  return changed;
}

async function recordPayment({ order, shopId, actorId, input, idempotencyKey, session }) {
  if (idempotencyKey) {
    const existing = await Payment.findOne({ shopId, idempotencyKey }).session(session || null);
    if (existing) return { payment: existing, order, replayed: true };
  }

  if (order.paidAmount + input.amount > order.total) {
    const error = new Error("Payment exceeds outstanding balance");
    error.status = 400;
    throw error;
  }

  const [payment] = await Payment.create([{
    shopId,
    order: order._id,
    method: input.method,
    amount: input.amount,
    reference: input.reference,
    idempotencyKey,
    recordedBy: actorId
  }], session ? { session } : undefined);

  const paidAmount = order.paidAmount + input.amount;
  const updated = await Order.findOneAndUpdate(
    { _id: order._id, shopId, paidAmount: order.paidAmount },
    {
      $set: {
        paidAmount,
        paymentStatus: paidAmount === order.total ? "paid" : "partial"
      }
    },
    { new: true, session }
  );
  if (!updated) {
    await Payment.deleteOne({ _id: payment._id, shopId }).session(session || null);
    const error = new Error("Payment state changed concurrently; retry");
    error.status = 409;
    throw error;
  }

  await publishEvent({
    shopId,
    eventType: "payment.recorded",
    payload: { orderId: String(order._id), paymentId: String(payment._id), amount: input.amount },
    dedupeKey: `payment.event:${payment._id}`,
    session
  });
  return { payment, order: updated, replayed: false };
}

async function returnItems({ order, shopId, actorId, reason, lines, idempotencyKey, session }) {
  if (!["delivered", "partially_returned"].includes(order.status)) {
    const error = new Error("Only delivered or partially returned orders can be returned");
    error.status = 409;
    throw error;
  }
  if (idempotencyKey) {
    const existing = await Refund.findOne({ shopId, dedupeKey: idempotencyKey }).session(session || null);
    if (existing) return { replayed: true, refund: existing, order };
  }

  const quantities = new Map();
  let refundAmount = 0;
  const aggregated = new Map();
  for (const line of lines) {
    aggregated.set(line.productId, (aggregated.get(line.productId) || 0) + line.quantity);
  }
  for (const [productId, quantity] of aggregated) {
    const line = { productId, quantity };
    const item = order.items.find(value => String(value.product) === line.productId);
    if (!item) {
      const error = new Error("Invalid return quantity");
      error.status = 400;
      throw error;
    }
    const alreadyReturned = (order.returnedItems || [])
      .filter(value => String(value.product) === line.productId)
      .reduce((sum, value) => sum + value.quantity, 0);
    if (line.quantity + alreadyReturned > item.quantity) {
      const error = new Error("Return quantity exceeds original or cumulative purchased quantity");
      error.status = 400;
      throw error;
    }
    quantities.set(line.productId, (quantities.get(line.productId) || 0) + line.quantity);
    refundAmount += item.unitPrice * line.quantity;
  }

  await restoreReturnedQuantities({ shopId, quantities, session, entityId: order._id, actorId });

  const returnedItems = [...(order.returnedItems || [])];
  for (const [productId, quantity] of quantities) {
    returnedItems.push({ product: productId, quantity });
  }
  const totalReturned = returnedItems.reduce((sum, value) => sum + value.quantity, 0);
  const originalQuantity = order.items.reduce((sum, value) => sum + value.quantity, 0);
  const status = totalReturned >= originalQuantity ? "returned" : "partially_returned";

  const changed = await Order.findOneAndUpdate(
    { _id: order._id, shopId, status: { $in: ["delivered", "partially_returned"] } },
    { $set: { returnedItems, status } },
    { new: true, session }
  );
  if (!changed) {
    for (const [productId, quantity] of quantities) {
      await Product.updateOne(
        { _id: productId, shopId },
        { $inc: { stock: -quantity } },
        { session }
      );
    }
    const error = new Error("Order state changed concurrently; retry");
    error.status = 409;
    throw error;
  }

  let refund = null;
  if (idempotencyKey) {
    try {
      [refund] = await Refund.create([{
        shopId,
        order: changed._id,
        amount: refundAmount,
        reason,
        dedupeKey: idempotencyKey,
        recordedBy: actorId
      }], session ? { session } : undefined);
    } catch (error) {
      if (!error || error.code !== 11000) throw error;
    }
  }

  await publishEvent({
    shopId,
    eventType: "return.received",
    payload: { orderId: String(changed._id), refundAmount, reason, lines },
    dedupeKey: `return.event:${changed._id}:${idempotencyKey || crypto.randomUUID()}`,
    session
  });

  return { replayed: false, refund, refundAmount, order: changed };
}

module.exports = { transitions, transitionOrder, recordPayment, returnItems };
