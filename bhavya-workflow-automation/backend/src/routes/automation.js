const router = require("express").Router();
const { requireAuth, allowRoles } = require("../middleware/auth");
const { asyncHandler, audit } = require("../utils/helpers");
const { Notification, StockAlert, WorkflowExecution, RepeatOrderTemplate, Order, InventoryLedger } = require("../models");
const { runStockMonitoring } = require("../services/stockMonitor");
const { sendPendingNotifications } = require("../services/notificationService");
const { enqueueNotification } = require("../services/notificationService");
const { claimPendingEvents, completeEvent, failEvent } = require("../services/workflowService");
const { processDueRepeatOrders } = require("../services/repeatOrderService");

router.use(requireAuth);

router.get("/notifications", asyncHandler(async (req, res) => {
  const data = await Notification.find({ shopId: req.shopId }).sort({ createdAt: -1 }).limit(100);
  res.json({ success: true, data });
}));

router.post("/notifications/process", allowRoles("owner"), asyncHandler(async (req, res) => {
  const result = await sendPendingNotifications();
  await audit(req, "notifications.processed", "automation", req.user._id, result);
  res.json({ success: true, data: result });
}));

router.post("/stock-monitor/run", allowRoles("owner", "sales"), asyncHandler(async (req, res) => {
  const result = await runStockMonitoring(req.shopId);
  await audit(req, "stock.monitor_run", "shop", req.shopId, result);
  res.json({ success: true, data: result });
}));

router.get("/stock-alerts", asyncHandler(async (req, res) => {
  const data = await StockAlert.find({ shopId: req.shopId }).sort({ createdAt: -1 }).limit(100);
  res.json({ success: true, data });
}));

router.get("/workflow-executions", allowRoles("owner"), asyncHandler(async (req, res) => {
  const data = await WorkflowExecution.find({ shopId: req.shopId }).sort({ createdAt: -1 }).limit(100);
  res.json({ success: true, data });
}));

router.get("/inventory-ledger", allowRoles("owner", "sales"), asyncHandler(async (req, res) => {
  const data = await InventoryLedger.find({ shopId: req.shopId }).sort({ createdAt: -1 }).limit(200);
  res.json({ success: true, data });
}));

router.get("/reorder-suggestions", allowRoles("owner", "sales"), asyncHandler(async (req, res) => {
  const products = await require("../models").Product.find({
    shopId: req.shopId,
    isActive: true
  }).sort({ stock: 1 });
  const suggestions = products
    .map((product) => {
      const availableStock = product.stock - product.reserved;
      const reorderQuantity = Math.max(0, product.lowStockThreshold * 2 - availableStock);
      return {
        productId: product._id,
        name: product.name,
        sku: product.sku,
        availableStock,
        threshold: product.lowStockThreshold,
        reorderQuantity,
        method: "rule-based",
        rationale: "Target quantity is twice the configured low-stock threshold."
      };
    })
    .filter((suggestion) => suggestion.reorderQuantity > 0);
  res.json({ success: true, data: suggestions });
}));

router.post("/workflows/process", allowRoles("owner"), asyncHandler(async (req, res) => {
  const claimed = await claimPendingEvents({ shopId: req.shopId });
  let succeeded = 0;
  let failed = 0;
  for (const event of claimed.events) {
    try {
      if (event.eventType.startsWith("order.") || event.eventType === "payment.recorded" || event.eventType === "return.received") {
        if (event.payload?.orderId) {
          const order = await Order.findOne({ _id: event.payload.orderId, shopId: req.shopId }).populate("customer");
          if (order) {
            await enqueueNotification({
              shopId: req.shopId,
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
      }
      await completeEvent(event, { processedAt: new Date().toISOString() });
      succeeded += 1;
    } catch (error) {
      await failEvent(event, error);
      failed += 1;
    }
  }
  await audit(req, "workflows.processed", "automation", req.user._id, { claimed: claimed.events.length, succeeded, failed });
  res.json({ success: true, data: { claimed: claimed.events.length, succeeded, failed } });
}));

router.post("/repeat-orders/process", allowRoles("owner"), asyncHandler(async (req, res) => {
  const result = await processDueRepeatOrders({ shopId: req.shopId, actorId: req.user._id });
  await audit(req, "repeat_orders.processed", "automation", req.user._id, result);
  res.json({ success: true, data: result });
}));

module.exports = router;
