import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-retail-part21-e2e-'));
process.env.OMS_DB_PATH = path.join(tmpDir, 'part21_e2e.json');
process.env.ALLOW_DEMO_LOGIN = 'true';

import { createApiRouter, ensureSeededDatabase } from '../api.ts';
import { getDevSeedPassword } from '../auth.ts';
import { db } from '../db.ts';
import { verifyDatabaseIntegrity } from '../verify.ts';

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

type Role = 'owner' | 'sales' | 'dispatch';

interface StoreAccount {
  role: Role;
  label: string;
  name: string;
  email: string;
}

interface DemoStore {
  id: string;
  name: string;
  scenario: string;
  accounts: StoreAccount[];
}

interface ShopOrder {
  id: string;
  shopId: string;
  orderNumber: string;
  status: string;
}

interface ShopProduct {
  id: string;
  shopId: string;
  name: string;
  variants: Array<{ id: string; sku: string; isActive: boolean; availableStock: number; sellingPrice: number }>;
}

interface ShopCustomer {
  id: string;
  shopId: string;
  name: string;
  addresses: Array<{ id: string; label: string }>;
}

const DEV_PASSWORD = getDevSeedPassword();
const tokens = new Map<string, string>();
let demoStores: DemoStore[] = [];

function tokenFor(storeId: string, role: Role): string {
  const t = tokens.get(`${storeId}:${role}`);
  assert.ok(t, `Missing access token for ${storeId}:${role}`);
  return t;
}

async function login(storeId: string, role: Role): Promise<string> {
  const store = demoStores.find((s) => s.id === storeId)!;
  const account = store.accounts.find((a) => a.role === role)!;
  const res = await api<{ accessToken: string; user: { shopId: string; role: string } }>('POST', '/auth/login', {
    body: { email: account.email, password: DEV_PASSWORD, rememberMe: true },
  });
  assert.equal(res.status, 200, `Login failed for ${account.email}: ${res.body.error?.message}`);
  assert.equal(res.body.data!.user.shopId, storeId);
  assert.equal(res.body.data!.user.role, role);
  tokens.set(`${storeId}:${role}`, res.body.data!.accessToken);
  return res.body.data!.accessToken;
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
  const res = await api<{ stores: DemoStore[] }>('GET', '/auth/demo-accounts');
  demoStores = res.body.data!.stores;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('Part 21 E2E - All 5 stores × 3 roles against the real API', () => {
  it('authenticates every store × role through /auth/login and enforces backend RBAC', async () => {
    assert.equal(demoStores.length, 5);

    for (const store of demoStores) {
      for (const account of store.accounts) {
        await login(store.id, account.role);
      }

      // Owner-only surfaces
      for (const [role, expected] of [
        ['owner', 200],
        ['sales', 403],
        ['dispatch', 403],
      ] as const) {
        const admin = await api('GET', '/admin/overview', { token: tokenFor(store.id, role) });
        assert.equal(admin.status, expected, `${store.id}/${role} GET /admin/overview`);
        const users = await api('GET', '/users', { token: tokenFor(store.id, role) });
        assert.equal(users.status, expected, `${store.id}/${role} GET /users`);
      }

      // Sales & owner can create orders; dispatch cannot
      const dispatchOrder = await api('POST', '/orders', { token: tokenFor(store.id, 'dispatch'), body: {} });
      assert.equal(dispatchOrder.status, 403, `${store.id} dispatch must not create orders`);

      // Fulfillment mutations are owner/dispatch only
      const salesPick = await api('PATCH', '/picking/nonexistent', {
        token: tokenFor(store.id, 'sales'),
        body: { items: [] },
      });
      assert.equal(salesPick.status, 403, `${store.id} sales must not mutate picking`);
      const dispatchPick = await api('PATCH', '/picking/nonexistent', {
        token: tokenFor(store.id, 'dispatch'),
        body: { items: [] },
      });
      assert.equal(dispatchPick.status, 404, `${store.id} dispatch should reach picking route (404 on unknown task)`);

      // Return review & refunds are owner-only
      const salesReview = await api('POST', '/returns/nonexistent/review', { token: tokenFor(store.id, 'sales'), body: {} });
      assert.equal(salesReview.status, 403, `${store.id} sales must not review returns`);
      const salesRefund = await api('POST', '/refunds', { token: tokenFor(store.id, 'sales'), body: {} });
      assert.equal(salesRefund.status, 403, `${store.id} sales must not issue refunds`);
    }
  });

  it('keeps shop data isolated across every store pair and every role', async () => {
    const orderByStore = new Map<string, string>();
    for (const store of demoStores) {
      const res = await api<{ items: ShopOrder[] }>('GET', '/orders?limit=5', { token: tokenFor(store.id, 'owner') });
      assert.equal(res.status, 200);
      assert.ok(res.body.data!.items.length > 0, `${store.id} has no orders`);
      for (const o of res.body.data!.items) assert.equal(o.shopId, store.id);
      orderByStore.set(store.id, res.body.data!.items[0].id);
    }

    for (const storeA of demoStores) {
      for (const storeB of demoStores) {
        if (storeA.id === storeB.id) continue;
        const foreignOrderId = orderByStore.get(storeB.id)!;
        const crossRead = await api('GET', `/orders/${foreignOrderId}`, { token: tokenFor(storeA.id, 'owner') });
        assert.equal(crossRead.status, 404, `${storeA.id} owner must not read ${storeB.id} order`);
      }
      const foreignOrderId = orderByStore.get(demoStores.find((s) => s.id !== storeA.id)!.id)!;
      for (const role of ['sales', 'dispatch'] as const) {
        const crossRead = await api('GET', `/orders/${foreignOrderId}`, { token: tokenFor(storeA.id, role) });
        assert.equal(crossRead.status, 404, `${storeA.id} ${role} must not read foreign order`);
      }
    }
  });

  it('runs a create → reserve → cancel round trip for every store as sales + owner', async () => {
    for (const store of demoStores) {
      const salesToken = tokenFor(store.id, 'sales');
      const ownerToken = tokenFor(store.id, 'owner');

      const customers = await api<ShopCustomer[]>('GET', '/customers', { token: salesToken });
      const products = await api<{ items: ShopProduct[] }>('GET', '/products?limit=500', { token: salesToken });
      const variant = products.body
        .data!.items.flatMap((p) => p.variants)
        .find((v) => v.isActive && v.availableStock >= 1);
      assert.ok(customers.body.data!.length > 0, `${store.id} has no customers`);
      assert.ok(variant, `${store.id} has no sellable variant`);

      const created = await api<{ order: ShopOrder }>('POST', '/orders', {
        token: salesToken,
        body: {
          customerId: customers.body.data![0].id,
          items: [{ variantId: variant!.id, quantity: 1 }],
          confirmImmediately: true,
          notes: `E2E round trip ${store.id}`,
        },
      });
      assert.equal(created.status, 201, `${store.id} order creation failed: ${created.body.error?.message}`);
      assert.equal(created.body.data!.order.status, 'confirmed');

      const cancelled = await api<ShopOrder>('POST', `/orders/${created.body.data!.order.id}/cancel`, {
        token: ownerToken,
        body: { reason: 'E2E round trip cleanup' },
      });
      assert.equal(cancelled.status, 200, `${store.id} cancel failed: ${cancelled.body.error?.message}`);
      assert.equal(cancelled.body.data!.status, 'cancelled');
    }
  });

  it('serves store-scoped dashboard, reports, notifications, audit logs, orders, customers and products for every store', async () => {
    for (const store of demoStores) {
      const ownerToken = tokenFor(store.id, 'owner');
      const dashboard = await api('GET', '/dashboard', { token: ownerToken });
      assert.equal(dashboard.status, 200, `${store.id} dashboard`);

      for (const kind of ['daily-sales', 'fulfillment', 'products']) {
        const report = await api('GET', `/reports/${kind}?range=30d`, { token: ownerToken });
        assert.equal(report.status, 200, `${store.id} report ${kind}`);
      }

      for (const route of ['/notifications', '/audit-logs', '/orders?limit=100', '/customers', '/deliveries', '/returns', '/refunds']) {
        const res = await api<Array<{ shopId: string }> | { items?: Array<{ shopId: string }> }>('GET', route, {
          token: ownerToken,
        });
        assert.equal(res.status, 200, `${store.id} ${route}`);
        const rows = Array.isArray(res.body.data) ? res.body.data : res.body.data?.items || [];
        assert.ok(rows.length > 0, `${store.id} ${route} should have seeded rows`);
        for (const row of rows) assert.equal(row.shopId, store.id, `${store.id} ${route} leaked foreign row`);
      }
    }
  });

  it('rejects insufficient stock, invalid payloads and forged tokens', async () => {
    const storeId = 'shop_urban_essentials';
    const ownerToken = tokenFor(storeId, 'owner');

    const products = await api<{ items: ShopProduct[] }>('GET', '/products?limit=500', { token: ownerToken });
    const variant = products.body.data!.items.flatMap((p) => p.variants).find((v) => v.isActive)!;
    const customers = await api<ShopCustomer[]>('GET', '/customers', { token: ownerToken });

    const overStock = await api('POST', '/orders', {
      token: ownerToken,
      body: {
        customerId: customers.body.data![0].id,
        items: [{ variantId: variant.id, quantity: variant.availableStock + 1 }],
        confirmImmediately: true,
      },
    });
    assert.equal(overStock.status, 409);
    assert.equal(overStock.body.error?.code, 'INSUFFICIENT_STOCK');

    const invalidPayload = await api('POST', '/orders', { token: ownerToken, body: { items: [] } });
    assert.equal(invalidPayload.status, 400);
    assert.equal(invalidPayload.body.error?.code, 'VALIDATION_ERROR');

    const forged = await api('GET', '/orders', { token: 'not-a-real-jwt' });
    assert.equal(forged.status, 401);

    const missing = await api('GET', '/orders/ord_does_not_exist', { token: ownerToken });
    assert.equal(missing.status, 404);
  });

  it('never oversells when two reservations race for the same SKU', async () => {
    const storeId = 'shop_fresh_basket';
    const ownerToken = tokenFor(storeId, 'owner');
    const products = await api<{ items: ShopProduct[] }>('GET', '/products?limit=500', { token: ownerToken });
    const variant = products.body.data!.items.flatMap((p) => p.variants).find((v) => v.isActive && v.availableStock >= 2);
    assert.ok(variant, 'Fresh Basket should have a variant with available stock');
    const customers = await api<ShopCustomer[]>('GET', '/customers', { token: ownerToken });

    const makeOrder = () =>
      api('POST', '/orders', {
        token: ownerToken,
        body: {
          customerId: customers.body.data![0].id,
          items: [{ variantId: variant!.id, quantity: variant!.availableStock }],
          confirmImmediately: true,
        },
      });
    const [a, b] = await Promise.all([makeOrder(), makeOrder()]);
    const statuses = [a.status, b.status].sort();
    assert.deepEqual(statuses, [201, 409], `Expected exactly one reservation to win, got ${statuses.join('/')}`);
  });

  it('runs the full lifecycle: product → stock → customer → order → pick → pack → dispatch → deliver → return → refund', async () => {
    const storeId = 'shop_urban_essentials';
    const ownerToken = tokenFor(storeId, 'owner');
    const salesToken = tokenFor(storeId, 'sales');
    const dispatchToken = tokenFor(storeId, 'dispatch');

    // 1. Product creation + stock adjustment (owner)
    const productRes = await api<ShopProduct>('POST', '/products', {
      token: ownerToken,
      body: {
        name: 'E2E Copper Desk Lamp',
        description: 'Lifecycle test product',
        category: 'Home and Living',
        subcategory: 'Lighting',
        brand: 'QA Studio',
        variants: [
          {
            sku: 'E2E-UE-LAMP-01',
            size: 'Standard',
            color: 'Copper',
            unit: 'pcs',
            sellingPrice: 1200,
            costPrice: 640,
            physicalStock: 40,
            reorderLevel: 5,
          },
        ],
      },
    });
    assert.equal(productRes.status, 201, productRes.body.error?.message);
    const variantId = productRes.body.data!.variants[0].id;

    const received = await api<{ variant: { physicalStock: number } }>('POST', '/inventory/adjust', {
      token: ownerToken,
      body: { variantId, movementType: 'stock_received', quantityDelta: 10, reason: 'E2E replenishment' },
    });
    assert.equal(received.status, 201);
    assert.equal(received.body.data!.variant.physicalStock, 50);

    const negative = await api('POST', '/inventory/adjust', {
      token: ownerToken,
      body: { variantId, movementType: 'manual_adjustment', quantityDelta: -1000, reason: 'E2E invalid reduction' },
    });
    assert.equal(negative.status, 409);
    assert.equal(negative.body.error?.code, 'NEGATIVE_STOCK');

    // 2. Customer creation (sales)
    const customerRes = await api<ShopCustomer>('POST', '/customers', {
      token: salesToken,
      body: {
        name: 'E2E Lifecycle Customer',
        phoneNationalNumber: '9820199999',
        phoneCountryCode: 'IN',
        countryCode: 'IN',
        email: 'e2e.lifecycle@example.in',
        notes: 'Created by automated E2E suite',
        addresses: [
          {
            label: 'Home',
            line1: '12 Test Street',
            city: 'Mumbai',
            state: 'Maharashtra',
            postalCode: '400001',
            countryCode: 'IN',
            isDefault: true,
          },
        ],
      },
    });
    assert.equal(customerRes.status, 201, customerRes.body.error?.message);
    const customer = customerRes.body.data!;

    // 3. Order creation with reservation + idempotent replay
    const orderBody = {
      customerId: customer.id,
      deliveryAddressId: customer.addresses[0].id,
      items: [{ variantId, quantity: 2 }],
      discountType: 'percentage',
      discountValue: 5,
      notes: 'E2E lifecycle order',
      confirmImmediately: true,
    };
    const orderRes = await api<{ order: ShopOrder }>('POST', '/orders', {
      token: salesToken,
      body: orderBody,
      headers: { 'Idempotency-Key': 'e2e-lifecycle-order-1' },
    });
    assert.equal(orderRes.status, 201, orderRes.body.error?.message);
    const orderId = orderRes.body.data!.order.id;
    assert.equal(orderRes.body.data!.order.status, 'confirmed');

    const replay = await api<{ order: ShopOrder }>('POST', '/orders', {
      token: salesToken,
      body: orderBody,
      headers: { 'Idempotency-Key': 'e2e-lifecycle-order-1' },
    });
    assert.equal(replay.status, 201);
    assert.equal(replay.headers.get('x-idempotent-replay'), 'true');
    assert.equal(replay.body.data!.order.id, orderId);

    // 4. Picking (dispatch)
    const pickingList = await api<Array<{ id: string; orderId: string; items: Array<{ orderItemId: string; requiredQty: number }> }>>(
      'GET',
      '/picking',
      { token: dispatchToken }
    );
    const pickTask = pickingList.body.data!.find((t) => t.orderId === orderId);
    assert.ok(pickTask, 'Pick task should exist for confirmed order');

    const partial = await api('PATCH', `/picking/${pickTask!.id}`, {
      token: dispatchToken,
      body: { items: [{ orderItemId: pickTask!.items[0].orderItemId, pickedQty: 1 }], completePicking: false },
    });
    assert.equal(partial.status, 200);
    const incomplete = await api('PATCH', `/picking/${pickTask!.id}`, {
      token: dispatchToken,
      body: {
        items: [{ orderItemId: pickTask!.items[0].orderItemId, pickedQty: pickTask!.items[0].requiredQty }],
        completePicking: true,
      },
    });
    assert.equal(incomplete.status, 200, incomplete.body.error?.message);

    // 5. Packing (dispatch)
    const packingList = await api<Array<{ id: string; orderId: string; packingChecklist: Array<{ id: string }> }>>('GET', '/packing', {
      token: dispatchToken,
    });
    const packTask = packingList.body.data!.find((t) => t.orderId === orderId);
    assert.ok(packTask, 'Pack task should exist after picking');
    const earlyPack = await api('PATCH', `/packing/${packTask!.id}`, {
      token: dispatchToken,
      body: { confirmPacked: true },
    });
    assert.equal(earlyPack.status, 409);
    assert.equal(earlyPack.body.error?.code, 'CHECKLIST_INCOMPLETE');

    const packed = await api('PATCH', `/packing/${packTask!.id}`, {
      token: dispatchToken,
      body: {
        checklist: packTask!.packingChecklist.map((c) => ({ id: c.id, checked: true })),
        packageCount: 1,
        weightKg: 2.4,
        confirmPacked: true,
      },
    });
    assert.equal(packed.status, 200, packed.body.error?.message);

    // 6. Dispatch → out for delivery → delivered (dispatch)
    const deliveries = await api<Array<{ id: string; orderId: string; status: string }>>('GET', '/deliveries', {
      token: dispatchToken,
    });
    const delivery = deliveries.body.data!.find((d) => d.orderId === orderId);
    assert.ok(delivery, 'Delivery record should exist after packing');
    assert.equal(delivery!.status, 'ready_for_dispatch');

    const dispatched = await api('PATCH', `/deliveries/${delivery!.id}`, {
      token: dispatchToken,
      body: { status: 'dispatched', carrier: 'Blue Dart', trackingRef: 'E2E-TRK-1001' },
    });
    assert.equal(dispatched.status, 200, dispatched.body.error?.message);

    const outForDelivery = await api('PATCH', `/deliveries/${delivery!.id}`, {
      token: dispatchToken,
      body: { status: 'out_for_delivery' },
    });
    assert.equal(outForDelivery.status, 200);

    const delivered = await api('PATCH', `/deliveries/${delivery!.id}`, {
      token: dispatchToken,
      body: { status: 'delivered', recipientName: 'E2E Lifecycle Customer' },
    });
    assert.equal(delivered.status, 200);

    // 7. Return request (sales) → owner review → dispatch receive → owner refund
    const returnables = await api<Array<{ orderItemId: string; returnableQuantity: number }>>(
      'GET',
      `/orders/${orderId}/returnable-items`,
      { token: salesToken }
    );
    assert.equal(returnables.body.data![0].returnableQuantity, 2);

    const excessReturn = await api('POST', '/returns', {
      token: salesToken,
      body: {
        orderId,
        reason: 'E2E return over quantity',
        items: [{ orderItemId: returnables.body.data![0].orderItemId, quantity: 3, condition: 'sellable' }],
      },
    });
    assert.equal(excessReturn.status, 409);
    assert.equal(excessReturn.body.error?.code, 'RETURN_QTY_EXCEEDED');

    const returnRes = await api<{ id: string; returnNumber: string; requestedAmount: number }>('POST', '/returns', {
      token: salesToken,
      body: {
        orderId,
        reason: 'E2E lifecycle return',
        items: [{ orderItemId: returnables.body.data![0].orderItemId, quantity: 1, condition: 'sellable' }],
      },
    });
    assert.equal(returnRes.status, 201, returnRes.body.error?.message);
    const returnId = returnRes.body.data!.id;

    const reviewed = await api<{ status: string; approvedAmount: number }>('POST', `/returns/${returnId}/review`, {
      token: ownerToken,
      body: { decision: 'approve', reviewNote: 'E2E approval' },
    });
    assert.equal(reviewed.status, 200);
    assert.equal(reviewed.body.data!.status, 'approved');
    assert.equal(reviewed.body.data!.approvedAmount, returnRes.body.data!.requestedAmount);

    const receivedReturn = await api('POST', `/returns/${returnId}/receive`, {
      token: dispatchToken,
      body: { note: 'E2E inspection complete' },
    });
    assert.equal(receivedReturn.status, 200, receivedReturn.body.error?.message);

    const refund = await api<{ id: string; amount: number }>('POST', '/refunds', {
      token: ownerToken,
      body: { returnId, method: 'bank_transfer', reference: 'E2E-PAY-REF-1', note: 'E2E refund' },
    });
    assert.equal(refund.status, 201, refund.body.error?.message);

    const duplicateRefund = await api('POST', '/refunds', {
      token: ownerToken,
      body: { returnId, method: 'cash', reference: 'E2E-PAY-REF-2' },
    });
    assert.equal(duplicateRefund.status, 409);
    assert.equal(duplicateRefund.body.error?.code, 'DUPLICATE_REFUND');

    // 8. Final stock reconciliation: 50 physical − 2 dispatched + 1 restocked = 49
    const finalView = await api<{ variants: Array<{ id: string; physicalStock: number; reservedStock: number }> }>(
      'GET',
      `/products/${productRes.body.data!.id}`,
      { token: ownerToken }
    );
    const finalVariant = finalView.body.data!.variants.find((v) => v.id === variantId)!;
    assert.equal(finalVariant.physicalStock, 49);
    assert.equal(finalVariant.reservedStock, 0);

    const detail = await api<{ order: { status: string }; refunds: Array<{ id: string }>; returns: Array<{ id: string }> }>(
      'GET',
      `/orders/${orderId}`,
      { token: ownerToken }
    );
    assert.equal(detail.body.data!.order.status, 'returned');
    assert.equal(detail.body.data!.returns.length, 1);
    assert.equal(detail.body.data!.refunds.length, 1);

    const integrity = db.read((state) => verifyDatabaseIntegrity(state));
    assert.equal(integrity.ok, true, `Integrity failed: ${JSON.stringify(integrity.checks.filter((c) => !c.passed))}`);
  });

  it('signs in additional same-role staff accounts with identical backend permissions', async () => {
    const extraAccounts: Array<{ email: string; role: Role; storeId: string }> = [
      { email: 'shreya@homeharmony.demo', role: 'owner', storeId: 'shop_home_harmony' },
      { email: 'arjun@homeharmony.demo', role: 'sales', storeId: 'shop_home_harmony' },
      { email: 'farhan@techsquare.demo', role: 'dispatch', storeId: 'shop_tech_square' },
    ];
    for (const acc of extraAccounts) {
      const res = await api<{ accessToken: string; user: { role: string; shopId: string; email: string } }>(
        'POST',
        '/auth/login',
        { body: { email: acc.email, password: DEV_PASSWORD } }
      );
      assert.equal(res.status, 200, `Extra account login failed: ${acc.email}`);
      assert.equal(res.body.data!.user.role, acc.role);
      assert.equal(res.body.data!.user.shopId, acc.storeId);
      assert.equal(res.body.data!.user.email, acc.email);

      const admin = await api('GET', '/admin/overview', { token: res.body.data!.accessToken });
      assert.equal(admin.status, acc.role === 'owner' ? 200 : 403, `${acc.email} admin access`);
    }
  });
});
