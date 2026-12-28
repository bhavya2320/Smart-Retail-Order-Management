const { AuditLog } = require("../models");
function asyncHandler(fn) { return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next); }
function pageOptions(query) {
  const page = Math.max(1, Number.parseInt(query.page || "1", 10));
  const limit = Math.min(100, Math.max(1, Number.parseInt(query.limit || "20", 10)));
  return { page, limit, skip: (page - 1) * limit };
}
async function audit(req, action, entityType, entityId, details = {}) {
  await AuditLog.create({ shopId: req.shopId, actor: req.user?._id, action, entityType, entityId: String(entityId || ""), details });
}
function sendList(res, data, total, page, limit) {
  res.json({ success: true, data, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
}
module.exports = { asyncHandler, pageOptions, audit, sendList };
