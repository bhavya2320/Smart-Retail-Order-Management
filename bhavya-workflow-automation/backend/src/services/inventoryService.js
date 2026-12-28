const { Product, InventoryLedger } = require("../models");

async function recordLedger({ shopId, product, change, reservedChange = 0, reason, entityType, entityId, actorId, session }) {
  await InventoryLedger.create([{
    shopId,
    product: product._id,
    sku: product.sku,
    change,
    reservedChange,
    resultingStock: product.stock,
    resultingReserved: product.reserved,
    reason,
    entityType,
    entityId: String(entityId),
    actor: actorId
  }], session ? { session } : undefined);
}

function aggregateLines(items) {
  const quantities = new Map();
  for (const item of items) {
    const productId = String(item.product || item.productId);
    if (!productId) throw Object.assign(new Error("Product is required"), { status: 400 });
    quantities.set(productId, (quantities.get(productId) || 0) + item.quantity);
  }
  return quantities;
}

async function reserveQuantities({ shopId, quantities, session, entityId, actorId }) {
  const reserved = [];
  for (const [productId, quantity] of quantities) {
    const product = await Product.findOneAndUpdate(
      {
        _id: productId,
        shopId,
        isActive: true,
        $expr: { $gte: [{ $subtract: ["$stock", "$reserved"] }, quantity] }
      },
      { $inc: { reserved: quantity } },
      { new: true, session }
    );
    if (!product) {
      for (const [reservedProductId, reservedQuantity] of reserved) {
        await Product.updateOne(
          { _id: reservedProductId, shopId },
          { $inc: { reserved: -reservedQuantity } },
          { session }
        );
      }
      const error = new Error("Insufficient available stock");
      error.status = 409;
      throw error;
    }
    reserved.push([productId, quantity]);
    await recordLedger({
      shopId,
      product,
      change: 0,
      reservedChange: quantity,
      reason: "stock.reserved",
      entityType: "order",
      entityId: entityId || "unknown",
      actorId,
      session
    });
  }
  return reserved;
}

async function releaseQuantities({ shopId, quantities, session, entityId, actorId }) {
  for (const [productId, quantity] of quantities) {
    const product = await Product.findOneAndUpdate(
      { _id: productId, shopId, reserved: { $gte: quantity } },
      { $inc: { reserved: -quantity } },
      { new: true, session }
    );
    if (!product) {
      const error = new Error("Stock reservation mismatch; cancellation blocked");
      error.status = 409;
      throw error;
    }
    await recordLedger({ shopId, product, change: 0, reservedChange: -quantity, reason: "stock.reservation_released", entityType: "order", entityId: entityId || "unknown", actorId, session });
  }
}

async function dispatchQuantities({ shopId, quantities, session, entityId, actorId }) {
  for (const [productId, quantity] of quantities) {
    const product = await Product.findOneAndUpdate(
      {
        _id: productId,
        shopId,
        isActive: true,
        stock: { $gte: quantity },
        reserved: { $gte: quantity }
      },
      { $inc: { stock: -quantity, reserved: -quantity } },
      { new: true, session }
    );
    if (!product) {
      const error = new Error("Stock reservation mismatch; dispatch blocked");
      error.status = 409;
      throw error;
    }
    await recordLedger({ shopId, product, change: -quantity, reservedChange: -quantity, reason: "stock.dispatched", entityType: "order", entityId: entityId || "unknown", actorId, session });
  }
}

async function adjustStock({ shopId, productId, quantity, session, actorId, reason = "stock.adjusted", entityId }) {
  const product = await Product.findOneAndUpdate(
    {
      _id: productId,
      shopId,
      isActive: true,
      stock: quantity < 0 ? { $gte: Math.abs(quantity) } : { $gte: 0 },
      $expr: quantity < 0
        ? { $gte: [{ $add: ["$stock", quantity] }, "$reserved"] }
        : { $gte: [{ $add: ["$stock", quantity] }, "$reserved"] }
    },
    { $inc: { stock: quantity } },
    { new: true, session }
  );
  if (!product) {
    const error = new Error("Stock cannot become negative or reduce below reservations");
    error.status = 409;
    throw error;
  }
  await recordLedger({ shopId, product, change: quantity, reservedChange: 0, reason, entityType: "product", entityId: entityId || productId, actorId, session });
  return product;
}

async function restoreReturnedQuantities({ shopId, quantities, session, entityId, actorId }) {
  for (const [productId, quantity] of quantities) {
    const product = await Product.findOneAndUpdate(
      { _id: productId, shopId, isActive: true },
      { $inc: { stock: quantity } },
      { new: true, session }
    );
    if (product) await recordLedger({ shopId, product, change: quantity, reservedChange: 0, reason: "stock.returned", entityType: "order", entityId: entityId || "unknown", actorId, session });
  }
}

module.exports = { aggregateLines, reserveQuantities, releaseQuantities, dispatchQuantities, adjustStock, restoreReturnedQuantities };
