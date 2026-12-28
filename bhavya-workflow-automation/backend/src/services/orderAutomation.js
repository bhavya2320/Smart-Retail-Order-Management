const { Product, OrderStatusEvent, WorkflowExecution } = require("../models");

const transitions = Object.freeze({
  pending: ["confirmed", "cancelled"],
  confirmed: ["processing", "cancelled"],
  processing: ["packed", "cancelled"],
  packed: ["dispatched", "cancelled"],
  dispatched: ["out_for_delivery", "delivery_failed"],
  out_for_delivery: ["delivered", "delivery_failed"],
  delivery_failed: ["out_for_delivery", "cancelled"]
});

function aggregateOrderLines(items) {
  const quantities = new Map();
  for (const item of items) {
    const id = String(item.product);
    quantities.set(id, (quantities.get(id) || 0) + item.quantity);
  }
  return quantities;
}

async function beginExecution({ shopId, workflow, entityType, entityId, dedupeKey }) {
  try {
    return await WorkflowExecution.create({
      shopId, workflow, entityType, entityId: String(entityId), dedupeKey
    });
  } catch (error) {
    if (error && error.code === 11000) {
      const existing = await WorkflowExecution.findOne({ shopId, dedupeKey });
      if (existing && existing.status === "failed") {
        existing.status = "running";
        existing.startedAt = new Date();
        existing.completedAt = undefined;
        existing.error = undefined;
        await existing.save();
        return existing;
      }
      return null;
    }
    throw error;
  }
}

async function finishExecution(execution, status, details = {}, error) {
  if (!execution) return;
  execution.status = status;
  execution.completedAt = new Date();
  execution.details = details;
  if (error) execution.error = error;
  await execution.save();
}

async function validateAndReserveOrder(order, shopId) {
  const execution = await beginExecution({
    shopId,
    workflow: "order.confirmation",
    entityType: "order",
    entityId: order._id,
    dedupeKey: `order.confirmation:${order._id}`
  });
  if (!execution) return { duplicate: true };

  try {
    if (order.status !== "pending") {
      await finishExecution(execution, "succeeded", { skipped: true, reason: "Order is not pending" });
      return { skipped: true };
    }

    const quantities = aggregateOrderLines(order.items);
    const reserved = [];
    for (const [productId, quantity] of quantities) {
      const result = await Product.updateOne(
        { _id: productId, shopId, isActive: true, $expr: { $gte: [{ $subtract: ["$stock", "$reserved"] }, quantity] } },
        { $inc: { reserved: quantity } }
      );
      if (result.modifiedCount !== 1) {
        for (const [reservedProductId, reservedQuantity] of reserved) {
          await Product.updateOne({ _id: reservedProductId, shopId }, { $inc: { reserved: -reservedQuantity } });
        }
        throw Object.assign(new Error("Insufficient available stock"), { code: "INSUFFICIENT_STOCK" });
      }
      reserved.push([productId, quantity]);
    }

    await finishExecution(execution, "succeeded", { reservedQuantities: Object.fromEntries(quantities) });
    return { reserved: true, quantities };
  } catch (error) {
    await finishExecution(execution, "failed", {}, error.message);
    throw error;
  }
}

async function transitionOrder({ order, status, actor, req }) {
  if (!transitions[order.status] || !transitions[order.status].includes(status)) {
    const error = new Error(`Cannot move order from ${order.status} to ${status}`);
    error.status = 409;
    throw error;
  }

  if (status === "confirmed") {
    await validateAndReserveOrder(order, req.shopId);
  }

  if (status === "cancelled" && ["confirmed", "processing", "packed"].includes(order.status)) {
    const quantities = aggregateOrderLines(order.items);
    for (const [productId, quantity] of quantities) {
      const product = await Product.findOne({ _id: productId, shopId: req.shopId, reserved: { $gte: quantity } }).select("_id");
      if (!product) {
        const error = new Error("Stock reservation mismatch; cancellation blocked");
        error.status = 409;
        throw error;
      }
    }
    for (const [productId, quantity] of quantities) {
      const result = await Product.updateOne(
        { _id: productId, shopId: req.shopId, reserved: { $gte: quantity } },
        { $inc: { reserved: -quantity } }
      );
      if (result.modifiedCount !== 1) {
        const error = new Error("Stock reservation mismatch; cancellation blocked");
        error.status = 409;
        throw error;
      }
    }
  }

  if (status === "dispatched") {
    const quantities = aggregateOrderLines(order.items);
    for (const [productId, quantity] of quantities) {
      const product = await Product.findOne({
        _id: productId,
        shopId: req.shopId,
        isActive: true,
        stock: { $gte: quantity },
        reserved: { $gte: quantity }
      }).select("_id");
      if (!product) {
        const error = new Error("Stock reservation mismatch; dispatch blocked");
        error.status = 409;
        throw error;
      }
    }
    for (const [productId, quantity] of quantities) {
      const result = await Product.updateOne(
        { _id: productId, shopId: req.shopId, isActive: true, stock: { $gte: quantity }, reserved: { $gte: quantity } },
        { $inc: { stock: -quantity, reserved: -quantity } }
      );
      if (result.modifiedCount !== 1) {
        const error = new Error("Stock reservation mismatch; dispatch blocked");
        error.status = 409;
        throw error;
      }
    }
  }

  const previousStatus = order.status;
  const event = `order.${status}`;
  const updated = await OrderStatusEvent.findOne({ order: order._id, event });
  if (updated) return order;

  const changed = await order.constructor.findOneAndUpdate(
    { _id: order._id, shopId: req.shopId, status: previousStatus },
    { $set: { status } },
    { new: true }
  );
  if (!changed) {
    const error = new Error("Order status changed concurrently; retry the operation");
    error.status = 409;
    throw error;
  }

  await OrderStatusEvent.create({
    shopId: req.shopId,
    order: order._id,
    fromStatus: previousStatus,
    toStatus: status,
    event,
    actor: actor?._id
  });
  return changed;
}

module.exports = { aggregateOrderLines, validateAndReserveOrder, transitionOrder, transitions };
