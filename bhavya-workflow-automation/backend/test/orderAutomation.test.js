const test = require("node:test");
const assert = require("node:assert/strict");
const { aggregateOrderLines, transitions } = require("../src/services/orderAutomation");
const { templates, configuredProvider } = require("../src/services/notificationService");
const { validateIdempotencyKey, requestHash } = require("../src/utils/idempotency");
const { failEvent } = require("../src/services/workflowService");

test("aggregateOrderLines combines duplicate product quantities", () => {
  const quantities = aggregateOrderLines([
    { product: "product-1", quantity: 2 },
    { product: "product-1", quantity: 3 },
    { product: "product-2", quantity: 1 }
  ]);

  assert.equal(quantities.get("product-1"), 5);
  assert.equal(quantities.get("product-2"), 1);
});

test("order lifecycle rejects delivery before dispatch completion", () => {
  assert.equal(transitions.pending.includes("delivered"), false);
  assert.equal(transitions.out_for_delivery.includes("delivered"), true);
  assert.equal(transitions.pending.includes("confirmed"), true);
});

test("notification templates include order numbers and no provider is falsely configured", () => {
  const template = templates["order.confirmed"]({ orderNumber: "VM-123" });
  assert.match(template.body, /VM-123/);
  assert.equal(configuredProvider(), process.env.NOTIFICATION_PROVIDER === "mock" ? "mock" : null);
});

test("idempotency keys reject unsafe values and validate request hashes", () => {
  const req = { get: () => "bad key with spaces" };
  assert.throws(() => validateIdempotencyKey(req), /Invalid Idempotency-Key/);
  assert.equal(requestHash({ quantity: 2 }), requestHash({ quantity: 2 }));
  assert.notEqual(requestHash({ quantity: 2 }), requestHash({ quantity: 3 }));
});

test("notification provider defaults to unconfigured outside mock mode", () => {
  const previous = process.env.NOTIFICATION_PROVIDER;
  delete process.env.NOTIFICATION_PROVIDER;
  assert.equal(configuredProvider(), null);
  process.env.NOTIFICATION_PROVIDER = previous;
});

test("workflow failures retry until they reach dead-letter state", async () => {
  process.env.WORKFLOW_MAX_ATTEMPTS = "2";
  const event = {
    attempts: 0,
    maxAttempts: 2,
    status: "claimed",
    save: async function () {}
  };
  await failEvent(event, new Error("temporary"));
  assert.equal(event.status, "failed");
  assert.equal(event.attempts, 1);
  await failEvent(event, new Error("permanent"));
  assert.equal(event.status, "dead");
  assert.equal(event.attempts, 2);
});
