import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledgerline-test-'));
process.env.OMS_DB_PATH = path.join(tmpDir, 'test_oms.json');
process.env.ALLOW_DEMO_LOGIN = 'true';

import { createApiRouter, ensureSeededDatabase } from '../api.ts';
import { db } from '../db.ts';

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;

interface ApiResult<T = Record<string, unknown>> {
  status: number;
  headers: Headers;
  body: { success: boolean; data?: T; error?: { code: string; message: string } };
}

async function api<T = Record<string, unknown>>(
  method: string,
  route: string,
  options?: { token?: string; body?: unknown; headers?: Record<string, string> }
): Promise<ApiResult<T>> {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'LedgerlineApp',
      ...(options?.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options?.headers || {}),
    },
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const body = (await res.json()) as ApiResult<T>['body'];
  return { status: res.status, headers: res.headers, body };
}

before(async () => {
  db.setPath(process.env.OMS_DB_PATH!);
  ensureSeededDatabase();
  const app = express();
  app.use(express.json({ limit: '4mb' }));
  app.use('/api/v1', createApiRouter());
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;
      resolve();
    });
  });
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('VyaparMitra OMS - Mandatory Acceptance Tests', () => {
  let ownerToken = '';
  let salesToken = '';
  let dispatchToken = '';
  let otherShopToken = '';
  let shopACustomerId = '';
  let testVariantId = '';
  let testProductId = '';

  it('authenticates Owner, Sales, and Dispatch roles and blocks unauthorized access', async () => {
    const noAuth = await api('GET', '/products');
    assert.equal(noAuth.status, 401);

    const ownerLogin = await api<{ accessToken: string }>('POST', '/auth/demo-login', { body: { role: 'owner' } });
    assert.equal(ownerLogin.status, 200);
    ownerToken = ownerLogin.body.data!.accessToken;

    const salesLogin = await api<{ accessToken: string }>('POST', '/auth/demo-login', { body: { role: 'sales' } });
    assert.equal(salesLogin.status, 200);
    salesToken = salesLogin.body.data!.accessToken;

    const dispLogin = await api<{ accessToken: string }>('POST', '/auth/demo-login', { body: { role: 'dispatch' } });
    assert.equal(dispLogin.status, 200);
    dispatchToken = dispLogin.body.data!.accessToken;

    // Sales cannot access owner-only audit logs or create products
    const salesAudit = await api('GET', '/audit-logs', { token: salesToken });
    assert.equal(salesAudit.status, 403);

    const dispOrderCreate = await api('POST', '/orders', {
      token: dispatchToken,
      body: { customerId: 'x', items: [{ variantId: 'y', quantity: 1 }] },
    });
    assert.equal(dispOrderCreate.status, 403);

    // Development account selector returns real seeded credentials that authenticate via /auth/login
    const demoAccounts = await api<{
      enabled: boolean;
      workspaceName: string;
      accounts: Array<{ role: string; email: string; password: string }>;
    }>('GET', '/auth/demo-accounts');
    assert.equal(demoAccounts.status, 200);
    assert.equal(demoAccounts.body.data!.enabled, true);
    assert.ok(demoAccounts.body.data!.accounts.length === 3);
    const ownerDemo = demoAccounts.body.data!.accounts.find((a) => a.role === 'owner')!;
    const realLogin = await api<{ accessToken: string }>('POST', '/auth/login', {
      body: { email: ownerDemo.email, password: ownerDemo.password, rememberMe: false },
    });
    assert.equal(realLogin.status, 200);
    assert.ok(realLogin.body.data!.accessToken);
  });

  it('enforces shop-level data isolation across separate registered shops', async () => {
    const reg = await api<{ accessToken: string }>('POST', '/auth/register', {
      body: {
        shopName: 'Isolated Second Shop',
        ownerName: 'Second Owner',
        email: 'second@isolatedshop.test',
        password: 'StrongPassword!123',
      },
    });
    assert.equal(reg.status, 201);
    otherShopToken = reg.body.data!.accessToken;

    const products = await api<{ items: unknown[] }>('GET', '/products', { token: otherShopToken });
    assert.equal(products.status, 200);
    assert.equal(products.body.data!.items.length, 0);

    const orders = await api<{ items: unknown[] }>('GET', '/orders', { token: otherShopToken });
    assert.equal(orders.status, 200);
    assert.equal(orders.body.data!.items.length, 0);
  });

  it('prevents duplicate SKU codes within the same shop', async () => {
    const createRes = await api<{ id: string; variants: Array<{ id: string; sku: string }> }>('POST', '/products', {
      token: ownerToken,
      body: {
        name: 'Atomic Test Vase',
        category: 'Homeware',
        brand: 'Test Lab',
        variants: [{ sku: 'ATOM-VASE-01', size: 'Tall', color: 'Gray', sellingPrice: 50, costPrice: 20, physicalStock: 5, reorderLevel: 2 }],
      },
    });
    assert.equal(createRes.status, 201);
    testProductId = createRes.body.data!.id;
    testVariantId = createRes.body.data!.variants[0].id;

    const dupRes = await api('POST', '/variants', {
      token: ownerToken,
      body: { productId: testProductId, sku: 'atom-vase-01', sellingPrice: 55, costPrice: 22, physicalStock: 10 },
    });
    assert.equal(dupRes.status, 409);
    assert.equal(dupRes.body.error?.code, 'SKU_EXISTS');
  });

  it('prevents negative inventory adjustments and enforces sales discount cap', async () => {
    const negRes = await api('POST', '/inventory/adjust', {
      token: ownerToken,
      body: {
        variantId: testVariantId,
        movementType: 'manual_adjustment',
        quantityDelta: -99,
        reason: 'Attempt invalid negative stock',
      },
    });
    assert.equal(negRes.status, 409);
    assert.equal(negRes.body.error?.code, 'NEGATIVE_STOCK');

    const customers = await api<Array<{ id: string }>>('GET', '/customers', { token: salesToken });
    shopACustomerId = customers.body.data![0].id;

    const badDiscount = await api('POST', '/orders', {
      token: salesToken,
      body: {
        customerId: shopACustomerId,
        items: [{ variantId: testVariantId, quantity: 1 }],
        discountType: 'percentage',
        discountValue: 35,
      },
    });
    assert.equal(badDiscount.status, 403);
    assert.equal(badDiscount.body.error?.code, 'DISCOUNT_LIMIT_EXCEEDED');
  });

  it('rejects orders exceeding available stock and prevents concurrent overselling', async () => {
    const overOrder = await api('POST', '/orders', {
      token: salesToken,
      body: {
        customerId: shopACustomerId,
        items: [{ variantId: testVariantId, quantity: 6 }],
        confirmImmediately: true,
      },
    });
    assert.equal(overOrder.status, 409);
    assert.equal(overOrder.body.error?.code, 'INSUFFICIENT_STOCK');

    // Race two concurrent orders for 4 units each when only 5 are available
    const [r1, r2] = await Promise.all([
      api('POST', '/orders', {
        token: salesToken,
        body: { customerId: shopACustomerId, items: [{ variantId: testVariantId, quantity: 4 }], confirmImmediately: true },
      }),
      api('POST', '/orders', {
        token: salesToken,
        body: { customerId: shopACustomerId, items: [{ variantId: testVariantId, quantity: 4 }], confirmImmediately: true },
      }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, [201, 409]);

    const inv = await api<{ items: Array<{ id: string; physicalStock: number; reservedStock: number; availableStock: number }> }>(
      'GET',
      '/inventory/summary',
      { token: ownerToken }
    );
    const v = inv.body.data!.items.find((x) => x.id === testVariantId)!;
    assert.equal(v.physicalStock, 5);
    assert.equal(v.reservedStock, 4);
    assert.equal(v.availableStock, 1);
  });

  it('prevents duplicate order submission with Idempotency-Key', async () => {
    const key = 'idem-order-key-001';
    const payload = {
      customerId: shopACustomerId,
      items: [{ variantId: testVariantId, quantity: 1 }],
      confirmImmediately: true,
    };
    const first = await api<{ order: { id: string } }>('POST', '/orders', {
      token: salesToken,
      headers: { 'Idempotency-Key': key },
      body: payload,
    });
    assert.equal(first.status, 201);
    assert.equal(first.headers.get('x-idempotent-replay'), 'false');

    const second = await api<{ order: { id: string } }>('POST', '/orders', {
      token: salesToken,
      headers: { 'Idempotency-Key': key },
      body: payload,
    });
    assert.equal(second.status, 201);
    assert.equal(second.headers.get('x-idempotent-replay'), 'true');
    assert.equal(second.body.data!.order.id, first.body.data!.order.id);
  });

  it('runs end-to-end fulfillment, blocks dispatch before packing, restocks sellable returns, and prevents duplicate refunds', async () => {
    // 5 physical, 5 reserved right now -> create fresh stock
    const addStock = await api('POST', '/inventory/adjust', {
      token: ownerToken,
      body: { variantId: testVariantId, movementType: 'stock_received', quantityDelta: 10, reason: 'Restock batch' },
    });
    assert.equal(addStock.status, 201);

    // Create & confirm order for 2 units
    const orderRes = await api<{ order: { id: string; orderNumber: string }; items: Array<{ id: string }> }>('POST', '/orders', {
      token: salesToken,
      body: { customerId: shopACustomerId, items: [{ variantId: testVariantId, quantity: 2 }], confirmImmediately: true },
    });
    assert.equal(orderRes.status, 201);
    const orderId = orderRes.body.data!.order.id;
    const orderItemId = orderRes.body.data!.items[0].id;

    // Fetch pick task
    const pickQueue = await api<Array<{ id: string; orderId: string; items: Array<{ orderItemId: string; requiredQty: number }> }>>(
      'GET',
      '/picking',
      { token: dispatchToken }
    );
    const pickTask = pickQueue.body.data!.find((t) => t.orderId === orderId)!;
    assert.ok(pickTask);

    // Attempting to pack before picking must fail
    const prematurePack = await api('PATCH', `/packing/${pickTask.id}`, {
      token: dispatchToken,
      body: { confirmPacked: true },
    });
    assert.equal(prematurePack.status, 409);

    // Complete picking
    const picked = await api('PATCH', `/picking/${pickTask.id}`, {
      token: dispatchToken,
      body: {
        items: [{ orderItemId, pickedQty: 2, checked: true }],
        completePicking: true,
      },
    });
    assert.equal(picked.status, 200);

    // Complete packing checklist
    const packed = await api('PATCH', `/packing/${pickTask.id}`, {
      token: dispatchToken,
      body: {
        checklist: [
          { id: 'chk_qty', checked: true },
          { id: 'chk_wrap', checked: true },
          { id: 'chk_seal', checked: true },
        ],
        confirmPacked: true,
      },
    });
    assert.equal(packed.status, 200);

    // Dispatch & Deliver
    const dlvList = await api<Array<{ id: string; orderId: string }>>('GET', '/deliveries', { token: dispatchToken });
    const delivery = dlvList.body.data!.find((d) => d.orderId === orderId)!;
    assert.ok(delivery);

    const dispatched = await api('PATCH', `/deliveries/${delivery.id}`, {
      token: dispatchToken,
      body: { status: 'dispatched', carrier: 'UPS Test', trackingRef: '1ZTEST001' },
    });
    assert.equal(dispatched.status, 200);

    const delivered = await api('PATCH', `/deliveries/${delivery.id}`, {
      token: dispatchToken,
      body: { status: 'delivered', recipientName: 'QA Receiver' },
    });
    assert.equal(delivered.status, 200);

    // Check stock after dispatch (15 - 2 = 13 physical)
    const invBeforeReturn = await api<{ items: Array<{ id: string; physicalStock: number }> }>('GET', '/inventory/summary', {
      token: ownerToken,
    });
    const stockBefore = invBeforeReturn.body.data!.items.find((x) => x.id === testVariantId)!.physicalStock;
    assert.equal(stockBefore, 13);

    // Return 1 sellable + 1 damaged via separate return requests? Submit 1 return for 1 sellable unit
    const retRes = await api<{ id: string }>('POST', '/returns', {
      token: salesToken,
      body: {
        orderId,
        reason: 'Customer ordered extra unit',
        items: [{ orderItemId, quantity: 1, condition: 'sellable' }],
      },
    });
    assert.equal(retRes.status, 201);
    const retId = retRes.body.data!.id;

    // Owner approves
    const review = await api('POST', `/returns/${retId}/review`, {
      token: ownerToken,
      body: { decision: 'approve', reviewNote: 'Eligible return' },
    });
    assert.equal(review.status, 200);

    // Dispatch receives as sellable -> physical stock goes 13 -> 14
    const receive = await api('POST', `/returns/${retId}/receive`, {
      token: dispatchToken,
      body: { items: [{ orderItemId, condition: 'sellable' }] },
    });
    assert.equal(receive.status, 200);

    const invAfterReturn = await api<{ items: Array<{ id: string; physicalStock: number }> }>('GET', '/inventory/summary', {
      token: ownerToken,
    });
    assert.equal(invAfterReturn.body.data!.items.find((x) => x.id === testVariantId)!.physicalStock, 14);

    // Issue refund once (succeeds), second attempt (rejected!)
    const refund1 = await api('POST', '/refunds', {
      token: ownerToken,
      body: { returnId: retId, method: 'original_payment', reference: 'REF-TEST-01' },
    });
    assert.equal(refund1.status, 201);

    const refund2 = await api('POST', '/refunds', {
      token: ownerToken,
      body: { returnId: retId, method: 'original_payment', reference: 'REF-TEST-02' },
    });
    assert.equal(refund2.status, 409);
    assert.equal(refund2.body.error?.code, 'DUPLICATE_REFUND');

    // Returnable items endpoint reflects 1 ordered remaining after 1 returned
    const returnable = await api<Array<{ orderItemId: string; orderedQuantity: number; alreadyReturnedQuantity: number; returnableQuantity: number }>>(
      'GET',
      `/orders/${orderId}/returnable-items`,
      { token: salesToken }
    );
    assert.equal(returnable.status, 200);
    const line = returnable.body.data!.find((x) => x.orderItemId === orderItemId)!;
    assert.equal(line.orderedQuantity, 2);
    assert.equal(line.alreadyReturnedQuantity, 1);
    assert.equal(line.returnableQuantity, 1);
  });

  it('serves hierarchical categories and passes all 13 database integrity checks after mutations', async () => {
    const cats = await api<Array<{ name: string; subcategories: Array<{ name: string }> }>>('GET', '/categories', {
      token: salesToken,
    });
    assert.equal(cats.status, 200);
    assert.ok(cats.body.data!.length >= 7);
    assert.ok(cats.body.data!.every((c) => c.subcategories.length >= 5));

    const verify = await api<{ ok: boolean; checks: Array<{ name: string; passed: boolean; issueCount: number }> }>(
      'GET',
      '/admin/verify?scope=all',
      { token: ownerToken }
    );
    assert.equal(verify.status, 200);
    assert.equal(verify.body.data!.ok, true);
    assert.equal(verify.body.data!.checks.length, 13);
    assert.ok(verify.body.data!.checks.every((c) => c.passed && c.issueCount === 0));
  });
});
