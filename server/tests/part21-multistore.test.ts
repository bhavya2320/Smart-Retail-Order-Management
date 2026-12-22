import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-retail-part21-test-'));
process.env.OMS_DB_PATH = path.join(tmpDir, 'part21_oms.json');
process.env.ALLOW_DEMO_LOGIN = 'true';

import { createApiRouter, ensureSeededDatabase } from '../api.ts';
import { getDevSeedPassword } from '../auth.ts';
import { db } from '../db.ts';
import { verifyDatabaseIntegrity } from '../verify.ts';

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;

const EXPECTED_STORE_IDS = [
  'shop_urban_essentials',
  'shop_fresh_basket',
  'shop_tech_square',
  'shop_style_avenue',
  'shop_home_harmony',
] as const;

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

describe('Part 21 - Five Indian Demo Stores, Multi-Store Isolation & RBAC', () => {
  it('seeds all 5 interconnected Indian stores with complete minimum record counts and passes integrity checks', () => {
    const report = db.read((state) => {
      assert.equal(state.seedMeta?.version, 4);
      const demoShops = state.shops.filter((s) => s.isDemoSeed);
      assert.equal(demoShops.length, 5);

      for (const storeId of EXPECTED_STORE_IDS) {
        const shop = demoShops.find((s) => s.id === storeId);
        assert.ok(shop, `Missing demo store ${storeId}`);
        assert.equal(shop.countryCode, 'IN');
        assert.equal(shop.currency, 'INR');
        assert.equal(shop.locale, 'en-IN');

        const users = state.users.filter((u) => u.shopId === storeId && u.isActive);
        assert.ok(users.some((u) => u.role === 'owner'), `${storeId} missing owner`);
        assert.ok(users.some((u) => u.role === 'sales'), `${storeId} missing sales`);
        assert.ok(users.some((u) => u.role === 'dispatch'), `${storeId} missing dispatch`);

        const categories = state.categories.filter((c) => c.shopId === storeId);
        assert.ok(categories.length >= 7, `${storeId} has only ${categories.length} categories`);
        for (const cat of categories) {
          const subs = state.subcategories.filter((s) => s.shopId === storeId && s.categoryId === cat.id);
          assert.ok(subs.length >= 5, `${storeId}/${cat.name} has only ${subs.length} subcategories`);
          for (const sub of subs) {
            const prods = state.products.filter(
              (p) => p.shopId === storeId && p.category === cat.name && p.subcategory === sub.name
            );
            assert.ok(prods.length >= 5, `${storeId}/${cat.name}/${sub.name} has only ${prods.length} products`);
          }
        }

        const customers = state.customers.filter((c) => c.shopId === storeId);
        assert.ok(customers.length >= 15, `${storeId} has only ${customers.length} customers`);

        const orders = state.orders.filter((o) => o.shopId === storeId);
        assert.ok(orders.length >= 15, `${storeId} has only ${orders.length} orders`);
      }

      // Fresh Basket: low stock & out-of-stock scenario
      const fbVariants = state.skuVariants.filter((v) => v.shopId === 'shop_fresh_basket' && v.isActive);
      const fbLow = fbVariants.filter((v) => v.physicalStock - v.reservedStock > 0 && v.physicalStock - v.reservedStock <= v.reorderLevel);
      const fbOut = fbVariants.filter((v) => v.physicalStock - v.reservedStock === 0);
      assert.ok(fbLow.length >= 10, `Fresh Basket expected rich low stock items, got ${fbLow.length}`);
      assert.ok(fbOut.length >= 5, `Fresh Basket expected out-of-stock items, got ${fbOut.length}`);

      // Style Avenue: high returns scenario
      const saReturns = state.returns.filter((r) => r.shopId === 'shop_style_avenue');
      assert.ok(saReturns.length >= 8, `Style Avenue expected rich returns, got ${saReturns.length}`);

      // Home Harmony: multi-user enterprise scenario
      const hhUsers = state.users.filter((u) => u.shopId === 'shop_home_harmony' && u.isActive);
      assert.ok(hhUsers.length >= 7, `Home Harmony expected >=7 staff accounts, got ${hhUsers.length}`);

      return verifyDatabaseIntegrity(state);
    });

    assert.equal(report.ok, true, `Integrity checks failed: ${JSON.stringify(report.checks.filter((c) => !c.passed))}`);
  });

  it('exposes all 5 demo stores from /auth/demo-accounts and preserves flat default accounts', async () => {
    const res = await api<{
      enabled: boolean;
      workspaceName: string;
      accounts: Array<{ role: string; email: string }>;
      stores: Array<{ id: string; name: string; scenario: string; accounts: Array<{ role: string; email: string }> }>;
    }>('GET', '/auth/demo-accounts');

    assert.equal(res.status, 200);
    const demoData = res.body.data;
    assert.ok(demoData);
    assert.equal(demoData.enabled, true);
    assert.equal(demoData.workspaceName, 'Urban Essentials');
    assert.equal(demoData.accounts.length, 3);
    assert.equal(demoData.stores.length, 5);
    for (const storeId of EXPECTED_STORE_IDS) {
      const matchedStore: { id: string; name: string; scenario: string; accounts: Array<{ role: string; email: string }> } | undefined =
        demoData.stores.find((s) => s.id === storeId);
      assert.ok(matchedStore, `Store ${storeId} missing from demo-accounts`);
      assert.equal(matchedStore.accounts.length, 3);
    }
  });

  it('authenticates via real /auth/login across all 5 stores × all 3 roles (15 logins) and enforces RBAC', async () => {
    const demoRes = await api<{
      stores: Array<{ id: string; accounts: Array<{ role: 'owner' | 'sales' | 'dispatch'; email: string }> }>;
    }>('GET', '/auth/demo-accounts');
    const stores = demoRes.body.data!.stores;
    const devPassword = getDevSeedPassword();

    for (const store of stores) {
      for (const account of store.accounts) {
        const login = await api<{ accessToken: string; user: { role: string; shopId: string } }>(
          'POST',
          '/auth/login',
          { body: { email: account.email, password: devPassword } }
        );
        assert.equal(login.status, 200, `Login failed for ${account.email}`);
        assert.equal(login.body.data?.user.shopId, store.id);
        assert.equal(login.body.data?.user.role, account.role);

        const token = login.body.data!.accessToken;
        // RBAC check on owner-only /admin/overview
        const adminCheck = await api('GET', '/admin/overview', { token });
        if (account.role === 'owner') {
          assert.equal(adminCheck.status, 200, `Owner ${account.email} should access /admin/overview`);
        } else {
          assert.equal(adminCheck.status, 403, `${account.role} ${account.email} must be blocked from /admin/overview`);
        }
      }
    }
  });

  it('enforces strict multi-store data isolation between Urban Essentials and Fresh Basket', async () => {
    const ueLogin = await api<{ accessToken: string }>('POST', '/auth/demo-login', {
      body: { role: 'owner', shopId: 'shop_urban_essentials' },
    });
    const fbLogin = await api<{ accessToken: string }>('POST', '/auth/demo-login', {
      body: { role: 'owner', shopId: 'shop_fresh_basket' },
    });
    assert.equal(ueLogin.status, 200);
    assert.equal(fbLogin.status, 200);

    const ueToken = ueLogin.body.data!.accessToken;
    const fbToken = fbLogin.body.data!.accessToken;

    const ueOrders = await api<{ items: Array<{ id: string; shopId: string }> }>('GET', '/orders?limit=100', {
      token: ueToken,
    });
    const fbOrders = await api<{ items: Array<{ id: string; shopId: string }> }>('GET', '/orders?limit=100', {
      token: fbToken,
    });
    assert.ok((ueOrders.body.data?.items.length || 0) >= 15);
    assert.ok((fbOrders.body.data?.items.length || 0) >= 15);

    for (const o of ueOrders.body.data!.items) {
      assert.equal(o.shopId, 'shop_urban_essentials');
    }
    for (const o of fbOrders.body.data!.items) {
      assert.equal(o.shopId, 'shop_fresh_basket');
    }

    // Cross-store read must fail with 404
    const foreignOrderId = fbOrders.body.data!.items[0].id;
    const crossRead = await api('GET', `/orders/${foreignOrderId}`, { token: ueToken });
    assert.equal(crossRead.status, 404, 'Cross-store order read must be denied');

    // Cross-store customer isolation
    const fbCustomers = await api<Array<{ id: string; shopId: string }>>('GET', '/customers', { token: fbToken });
    const crossCustomer = await api('GET', `/customers/${fbCustomers.body.data![0].id}`, { token: ueToken });
    assert.equal(crossCustomer.status, 404, 'Cross-store customer read must be denied');
  });

  it('returns live counts for all 5 stores from /admin/demo-explorer', async () => {
    const login = await api<{ accessToken: string }>('POST', '/auth/demo-login', {
      body: { role: 'owner', shopId: 'shop_home_harmony' },
    });
    const res = await api<{
      seedMeta: { version: number };
      environment: string;
      stores: Array<{ id: string; counts: { products: number; customers: number; orders: number; users: number } }>;
    }>('GET', '/admin/demo-explorer', { token: login.body.data!.accessToken });

    assert.equal(res.status, 200);
    assert.equal(res.body.data?.seedMeta.version, 4);
    assert.equal(res.body.data?.stores.length, 5);
    for (const store of res.body.data!.stores) {
      assert.ok(store.counts.products >= 175, `${store.id} products count too low`);
      assert.ok(store.counts.customers >= 15, `${store.id} customers count too low`);
      assert.ok(store.counts.orders >= 15, `${store.id} orders count too low`);
      assert.ok(store.counts.users >= 3, `${store.id} users count too low`);
    }
  });

  it('keeps repeat ensureSeededDatabase() idempotent without duplicating records', () => {
    const before = db.read((s) => ({
      shops: s.shops.length,
      users: s.users.length,
      products: s.products.length,
      customers: s.customers.length,
      orders: s.orders.length,
    }));
    ensureSeededDatabase();
    const afterCounts = db.read((s) => ({
      shops: s.shops.length,
      users: s.users.length,
      products: s.products.length,
      customers: s.customers.length,
      orders: s.orders.length,
    }));
    assert.deepEqual(afterCounts, before);
  });
});
