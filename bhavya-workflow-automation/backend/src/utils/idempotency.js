const crypto = require("crypto");
const { IdempotencyRecord } = require("../models");

function requestHash(value) {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function validateIdempotencyKey(req) {
  const key = req.get("Idempotency-Key");
  if (!key) return null;
  if (key.length > 128 || !/^[A-Za-z0-9._:-]+$/.test(key)) {
    const error = new Error("Invalid Idempotency-Key");
    error.status = 400;
    throw error;
  }
  return key;
}

async function replayOrCreate({ req, operation, entityType, entityId, response, statusCode = 200, ttlHours = 24 }) {
  const key = req.get("Idempotency-Key");
  if (!key) return { replayed: false, record: null };

  const hash = requestHash(req.body || {});
  const existing = await IdempotencyRecord.findOne({
    shopId: req.shopId,
    operation,
    key
  });
  if (existing) {
    if (existing.requestHash !== hash) {
      const error = new Error("Idempotency-Key was reused with a different request");
      error.status = 409;
      throw error;
    }
    return { replayed: true, record: existing, response: existing.response, statusCode: existing.statusCode };
  }

  try {
    const record = await IdempotencyRecord.create({
      shopId: req.shopId,
      operation,
      key,
      requestHash: hash,
      entityType,
      entityId,
      response,
      statusCode,
      expiresAt: new Date(Date.now() + ttlHours * 3600000)
    });
    return { replayed: false, record };
  } catch (error) {
    if (error && error.code === 11000) {
      const raced = await IdempotencyRecord.findOne({ shopId: req.shopId, operation, key });
      if (raced && raced.requestHash === hash) {
        return { replayed: true, record: raced, response: raced.response, statusCode: raced.statusCode };
      }
      const mismatch = new Error("Idempotency-Key was reused with a different request");
      mismatch.status = 409;
      throw mismatch;
    }
    throw error;
  }
}

module.exports = { requestHash, replayOrCreate, validateIdempotencyKey };
