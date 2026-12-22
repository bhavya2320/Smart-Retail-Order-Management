import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vyaparmitra-fulfillment-test-'));
process.env.OMS_DB_PATH = path.join(tmpDir, 'fulfillment_oms.json');
process.env.ALLOW_DEMO_LOGIN = 'true';

import { createApiRouter, ensureSeededDatabase } from '../api.ts';
import { getDevSeedPassword } from '../auth.ts';
import { db } from '../db.ts';

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;

interface ApiResult<T = Record<string, unknown>> {
  status: number;
  body: { success: boolean; data?: T; error?: { code: string; message: string } };
}

async function api<T = Record<string, unknown>>(
  method: string,
  route: string,
  options?: { token?: string; body?: unknown }
): Promise<ApiResult<T>> {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'LedgerlineApp',
      ...(options?.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const body = (await res.json()) as ApiResult<T>['body'];
  return { status: res.status, body };
}

interface PickTask {
  id: string;
  orderId: string;
  orderNumber: string;
  status: string;
  items: Array<{ orderItemId: string; sku: string; requiredQty: number; pickedQty: number; checked: boolean }>;
  packingChecklist: Array<{ id: string; checked: boolean }>;
}

const tokens: Record<'owner' | 'sales' | 'dispatch', string> = { owner: '', sales: '', dispatch: '' };

async function loginRole(role: 'owner' | 'sales' | 'dispatch', domain: string, local: string): Promise<string> {
  const res = await api<{ accessToken: string }>('POST', '/auth/login', {
    body: { email: `${local}@${domain}`, password: getDevSeedPassword() },
  });
  assert.equal(res.status, 200, `login failed for ${local}@${domain}`);
  return res.body.data!.accessToken;
}

let lifecycleOrderId = '';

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
  tokens.owner = await loginRole('owner', 'urbanessentials.demo', 'owner');
  tokens.sales = await loginRole('sales', 'urbanessentials.demo', 'sales');
  tokens.dispatch = await loginRole('dispatch', 'urbanessentials.demo', 'dispatch');
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('Fulfillment workflow - picking, packing and delivery guards', () => {
  it('creates a confirmed order ready for picking', async () => {
    const customers = await api<Array<{ id: string }>>('GET', '/customers', { token: tokens.sales });
    const products = await api<{ items: Array<{ variants: Array<{ id: string; isActive: boolean; availableStock: number }> }> }>(
      'GET',
      '/products?limit=200',
      { token: tokens.sales }
    );
    const variant = products.body
      .data!.items.flatMap((p) => p.variants)
      .find((v) => v.isActive && v.availableStock >= 3);
    assert.ok(variant, 'expected a stocked variant');

    const created = await api<{ order: { id: string; status: string } }>('POST', '/orders', {
      token: tokens.sales,
      body: {
        customerId: customers.body.data![0].id,
        items: [{ variantId: variant!.id, quantity: 3 }],
        confirmImmediately: true,
      },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.data!.order.status, 'confirmed');
    lifecycleOrderId = created.body.data!.order.id;
  });

  it('rejects negative, excessive and foreign picking quantities', async () => {
    const queue = await api<PickTask[]>('GET', '/picking', { token: tokens.dispatch });
    const task = queue.body.data!.find((t) => t.orderId === lifecycleOrderId)!;
    assert.ok(task, 'pick task should exist');
    const line = task.items[0];

    const negative = await api('PATCH', `/picking/${task.id}`, {
      token: tokens.dispatch,
      body: { items: [{ orderItemId: line.orderItemId, pickedQty: -1 }], completePicking: false },
    });
    assert.equal(negative.status, 400, 'negative quantities must be rejected');

    const excessive = await api('PATCH', `/picking/${task.id}`, {
      token: tokens.dispatch,
      body: { items: [{ orderItemId: line.orderItemId, pickedQty: line.requiredQty + 1 }], completePicking: false },
    });
    assert.equal(excessive.status, 400);
    assert.equal(excessive.body.error?.code, 'INVALID_PICK_QUANTITY');

    const foreign = await api('PATCH', `/picking/${task.id}`, {
      token: tokens.dispatch,
      body: { items: [{ orderItemId: 'oit_not_mine', pickedQty: 1 }], completePicking: false },
    });
    assert.equal(foreign.status, 400);
    assert.equal(foreign.body.error?.code, 'PICK_LINE_NOT_FOUND');
  });

  it('blocks completion with missing quantities and persists partial picks', async () => {
    const queue = await api<PickTask[]>('GET', '/picking', { token: tokens.dispatch });
    const task = queue.body.data!.find((t) => t.orderId === lifecycleOrderId)!;
    const line = task.items[0];

    const partial = await api('PATCH', `/picking/${task.id}`, {
      token: tokens.dispatch,
      body: {
        items: [{ orderItemId: line.orderItemId, pickedQty: line.requiredQty - 1, checked: true }],
        completePicking: false,
      },
    });
    assert.equal(partial.status, 200);

    const persisted = await api<PickTask[]>('GET', '/picking', { token: tokens.dispatch });
    const reloaded = persisted.body.data!.find((t) => t.id === task.id)!;
    assert.equal(reloaded.items[0].pickedQty, line.requiredQty - 1, 'partial pick must persist');
    assert.equal(reloaded.items[0].checked, false, 'checked must require full quantity');

    const incomplete = await api('PATCH', `/picking/${task.id}`, {
      token: tokens.dispatch,
      body: { items: [], completePicking: true },
    });
    assert.equal(incomplete.status, 409);
    assert.equal(incomplete.body.error?.code, 'INCOMPLETE_PICK');

    const untouched = await api<PickTask[]>('GET', '/picking', { token: tokens.dispatch });
    assert.equal(
      untouched.body.data!.find((t) => t.id === task.id)!.items[0].pickedQty,
      line.requiredQty - 1,
      'rejected completion must not corrupt saved quantities'
    );
  });

  it('completes picking once, moves to packing and prevents duplicates', async () => {
    const queue = await api<PickTask[]>('GET', '/picking', { token: tokens.dispatch });
    const task = queue.body.data!.find((t) => t.orderId === lifecycleOrderId)!;

    const done = await api('PATCH', `/picking/${task.id}`, {
      token: tokens.dispatch,
      body: {
        items: task.items.map((i) => ({ orderItemId: i.orderItemId, pickedQty: i.requiredQty, checked: true })),
        completePicking: true,
      },
    });
    assert.equal(done.status, 200);

    const duplicate = await api('PATCH', `/picking/${task.id}`, {
      token: tokens.dispatch,
      body: { items: [], completePicking: true },
    });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.error?.code, 'ALREADY_PICKED');

    const packing = await api<PickTask[]>('GET', '/packing', { token: tokens.dispatch });
    assert.ok(packing.body.data!.some((t) => t.id === task.id && t.status === 'ready_to_pack'));
  });

  it('blocks packing until the checklist is verified, then packs once', async () => {
    const packing = await api<PickTask[]>('GET', '/packing', { token: tokens.dispatch });
    const task = packing.body.data!.find((t) => t.orderId === lifecycleOrderId)!;

    const early = await api('PATCH', `/packing/${task.id}`, {
      token: tokens.dispatch,
      body: { confirmPacked: true },
    });
    assert.equal(early.status, 409);
    assert.equal(early.body.error?.code, 'CHECKLIST_INCOMPLETE');

    const packed = await api('PATCH', `/packing/${task.id}`, {
      token: tokens.dispatch,
      body: {
        checklist: task.packingChecklist.map((c) => ({ id: c.id, checked: true })),
        packageCount: 2,
        weightKg: 3.5,
        confirmPacked: true,
      },
    });
    assert.equal(packed.status, 200);

    const duplicate = await api('PATCH', `/packing/${task.id}`, {
      token: tokens.dispatch,
      body: { confirmPacked: true },
    });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.error?.code, 'ALREADY_PACKED');
  });

  it('validates delivery transitions and synchronizes the order status', async () => {
    const list = await api<Array<{ id: string; orderId: string; status: string }>>('GET', '/deliveries', {
      token: tokens.dispatch,
    });
    const delivery = list.body.data!.find((d) => d.orderId === lifecycleOrderId)!;
    assert.equal(delivery.status, 'ready_for_dispatch');

    const skip = await api('PATCH', `/deliveries/${delivery.id}`, {
      token: tokens.dispatch,
      body: { status: 'delivered' },
    });
    assert.equal(skip.status, 409);
    assert.equal(skip.body.error?.code, 'INVALID_DELIVERY_TRANSITION');

    const dispatched = await api('PATCH', `/deliveries/${delivery.id}`, {
      token: tokens.dispatch,
      body: { status: 'dispatched', carrier: 'Blue Dart', trackingRef: 'TRK-FUL-1' },
    });
    assert.equal(dispatched.status, 200);
    const afterDispatch = await api<{ order: { status: string } }>('GET', `/orders/${lifecycleOrderId}`, {
      token: tokens.owner,
    });
    assert.equal(afterDispatch.body.data!.order.status, 'dispatched');

    const out = await api('PATCH', `/deliveries/${delivery.id}`, {
      token: tokens.dispatch,
      body: { status: 'out_for_delivery' },
    });
    assert.equal(out.status, 200);

    const delivered = await api('PATCH', `/deliveries/${delivery.id}`, {
      token: tokens.dispatch,
      body: { status: 'delivered', recipientName: 'QA Recipient' },
    });
    assert.equal(delivered.status, 200);
    const afterDelivered = await api<{ order: { status: string } }>('GET', `/orders/${lifecycleOrderId}`, {
      token: tokens.owner,
    });
    assert.equal(afterDelivered.body.data!.order.status, 'delivered');

    const revert = await api('PATCH', `/deliveries/${delivery.id}`, {
      token: tokens.dispatch,
      body: { status: 'out_for_delivery' },
    });
    assert.equal(revert.status, 409, 'delivered deliveries must not be reverted');
  });

  it('restricts fulfillment mutations by role', async () => {
    const packing = await api<PickTask[]>('GET', '/packing', { token: tokens.owner });
    const anyTask = packing.body.data![0];
    const salesPack = await api('PATCH', `/packing/${anyTask.id}`, {
      token: tokens.sales,
      body: { confirmPacked: false },
    });
    assert.equal(salesPack.status, 403);
    const dispatchPack = await api('PATCH', `/packing/${anyTask.id}`, {
      token: tokens.dispatch,
      body: { confirmPacked: false },
    });
    assert.notEqual(dispatchPack.status, 403, 'dispatch staff may update packing');
  });
});
