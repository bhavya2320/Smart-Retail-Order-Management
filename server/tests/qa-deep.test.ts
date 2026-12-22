import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import jwt from 'jsonwebtoken';
import type express from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledgerline-qa-deep-'));
process.env.OMS_DB_PATH = path.join(tmpDir, 'qa_oms.json');
process.env.ALLOW_DEMO_LOGIN = 'true';
process.env.JWT_SECRET = 'qa-test-access-secret-key-32-chars-min!!';
process.env.JWT_REFRESH_SECRET = 'qa-test-refresh-secret-key-32-chars-min!';

import { createExpressApp } from '../../server.ts';
import { db } from '../db.ts';
import { verifyDatabaseIntegrity } from '../verify.ts';

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;

// Minimal valid 1x1 PNG binary
const VALID_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

interface ApiRes<T = any> {
  status: number;
  headers: Headers;
  text: string;
  body: { success: boolean; data?: T; error?: { code: string; message: string; details?: unknown } };
}

async function req<T = any>(
  method: string,
  route: string,
  opts?: {
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
    cookie?: string;
  }
): Promise<ApiRes<T>> {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'LedgerlineApp',
      ...(opts?.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      ...(opts?.cookie ? { Cookie: opts.cookie } : {}),
      ...(opts?.headers || {}),
    },
    body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let body: ApiRes<T>['body'];
  try {
    body = JSON.parse(text);
  } catch {
    body = { success: res.ok };
  }
  return { status: res.status, headers: res.headers, text, body };
}

function extractRefreshCookie(res: ApiRes): string {
  const raw = res.headers.get('set-cookie') || '';
  const match = /ledgerline_rt=[^;]+/.exec(raw);
  return match ? match[0] : '';
}

function roundMoney(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

before(async () => {
  db.setPath(process.env.OMS_DB_PATH!);
  const app = createExpressApp();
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

describe('PART 19 - Deep End-to-End QA Suite', () => {
  let shopAOwnerToken = '';
  let shopASalesToken = '';
  let shopADispatchToken = '';
  let shopAOwnerCookie = '';
  let shopACustomerId = '';
  let shopASecondAddrId = '';
  let shopBOwnerToken = '';
  let shopBProductId = '';
  let shopBCustomerId = '';

  describe('1. Authentication & Session Security', () => {
    it('rejects missing, invalid, weak, and duplicate registrations', async () => {
      const badEmail = await req('POST', '/auth/register', {
        body: { shopName: 'Bad', ownerName: 'Bad', email: 'not-an-email', password: 'StrongPassword1!' },
      });
      assert.equal(badEmail.status, 400);

      const weakPw = await req('POST', '/auth/register', {
        body: { shopName: 'Weak', ownerName: 'Weak', email: 'weak@test.com', password: '123' },
      });
      assert.equal(weakPw.status, 400);

      const emptyPw = await req('POST', '/auth/register', {
        body: { shopName: 'Empty', ownerName: 'Empty', email: 'empty@test.com', password: '' },
      });
      assert.equal(emptyPw.status, 400);

      const regA = await req('POST', '/auth/register', {
        body: {
          shopName: 'QA Alpha Retail',
          ownerName: 'Alpha Owner',
          email: 'alpha@qatest.local',
          password: 'StrongPassword!2026',
          countryCode: 'US',
          currency: 'USD',
        },
      });
      assert.equal(regA.status, 201);
      assert.equal('passwordHash' in regA.body.data.user, false);
      shopAOwnerToken = regA.body.data.accessToken;
      shopAOwnerCookie = extractRefreshCookie(regA);
      assert.ok(shopAOwnerCookie.includes('ledgerline_rt='));

      const dup = await req('POST', '/auth/register', {
        body: {
          shopName: 'QA Alpha Dup',
          ownerName: 'Alpha Dup',
          email: 'ALPHA@qatest.local',
          password: 'StrongPassword!2026',
        },
      });
      assert.equal(dup.status, 409);
      assert.equal(dup.body.error?.code, 'EMAIL_EXISTS');
    });

    it('validates login errors, expired/forged JWTs, and algorithm-none attacks', async () => {
      const missingEmail = await req('POST', '/auth/login', { body: { password: 'x' } });
      assert.equal(missingEmail.status, 400);

      const wrongPw = await req('POST', '/auth/login', {
        body: { email: 'alpha@qatest.local', password: 'WrongPassword!' },
      });
      assert.equal(wrongPw.status, 401);

      const nonexistent = await req('POST', '/auth/login', {
        body: { email: 'nobody@qatest.local', password: 'StrongPassword!2026' },
      });
      assert.equal(nonexistent.status, 401);

      const noAuth = await req('GET', '/auth/me');
      assert.equal(noAuth.status, 401);

      const badJwt = await req('GET', '/auth/me', { token: 'not.a.real.jwt' });
      assert.equal(badJwt.status, 401);

      const expiredJwt = jwt.sign(
        { sub: 'usr_fake', shopId: 'shop_fake', role: 'owner', email: 'a@b.com', typ: 'access' },
        process.env.JWT_SECRET!,
        { expiresIn: -10 }
      );
      const expRes = await req('GET', '/auth/me', { token: expiredJwt });
      assert.equal(expRes.status, 401);

      const forgedJwt = jwt.sign(
        { sub: 'usr_fake', shopId: 'shop_fake', role: 'owner', email: 'a@b.com', typ: 'access' },
        'wrong-attacker-secret'
      );
      const forgedRes = await req('GET', '/auth/me', { token: forgedJwt });
      assert.equal(forgedRes.status, 401);

      // unsigned alg:none token
      const h = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
      const p = Buffer.from(JSON.stringify({ sub: 'usr_fake', role: 'owner', typ: 'access' })).toString('base64url');
      const noneRes = await req('GET', '/auth/me', { token: `${h}.${p}.` });
      assert.equal(noneRes.status, 401);
    });

    it('rotates refresh tokens, detects token reuse, revokes family, and logs out cleanly', async () => {
      const login1 = await req('POST', '/auth/login', {
        body: { email: 'alpha@qatest.local', password: 'StrongPassword!2026' },
      });
      assert.equal(login1.status, 200);
      const oldCookie = extractRefreshCookie(login1);
      assert.ok(oldCookie);

      // Refresh #1 succeeds and rotates token
      const refresh1 = await req('POST', '/auth/refresh', { cookie: oldCookie });
      assert.equal(refresh1.status, 200);
      const rotatedCookie = extractRefreshCookie(refresh1);
      assert.notEqual(rotatedCookie, oldCookie);

      // Reusing oldCookie triggers reuse detection and revokes the entire family
      const reused = await req('POST', '/auth/refresh', { cookie: oldCookie });
      assert.equal(reused.status, 401);
      assert.equal(reused.body.error?.code, 'TOKEN_REUSED');

      // Now even the rotatedCookie from that compromised family is revoked!
      const familyRevoked = await req('POST', '/auth/refresh', { cookie: rotatedCookie });
      assert.equal(familyRevoked.status, 401);

      // Fresh login -> logout revokes refresh token
      const login2 = await req('POST', '/auth/login', {
        body: { email: 'alpha@qatest.local', password: 'StrongPassword!2026' },
      });
      const cookie2 = extractRefreshCookie(login2);
      const out = await req('POST', '/auth/logout', { cookie: cookie2 });
      assert.equal(out.status, 200);
      const afterLogout = await req('POST', '/auth/refresh', { cookie: cookie2 });
      assert.equal(afterLogout.status, 401);

      // Regression: refresh token signed with a different/stale secret returns 401 (never 500)
      const staleRefresh = jwt.sign(
        { sub: 'usr_stale', shopId: 'shop_stale', jti: 'rt_stale', fam: 'fam_stale', typ: 'refresh' },
        'old-rotated-server-secret'
      );
      const staleRes = await req('POST', '/auth/refresh', {
        cookie: `ledgerline_rt=${encodeURIComponent(staleRefresh)}`,
      });
      assert.equal(staleRes.status, 401);
      assert.equal(staleRes.body.error?.code, 'INVALID_REFRESH_TOKEN');
    });
  });

  describe('2. User Management, RBAC & Cross-Shop Isolation', () => {
    it('manages staff accounts, blocks escalation, and enforces deactivation', async () => {
      const salesRes = await req('POST', '/users', {
        token: shopAOwnerToken,
        body: { name: 'Alpha Sales', email: 'sales@qatest.local', role: 'sales', password: 'SalesPassword!1' },
      });
      assert.equal(salesRes.status, 201);

      const dispRes = await req('POST', '/users', {
        token: shopAOwnerToken,
        body: { name: 'Alpha Dispatch', email: 'dispatch@qatest.local', role: 'dispatch', password: 'DispPassword!1' },
      });
      assert.equal(dispRes.status, 201);

      const dupUser = await req('POST', '/users', {
        token: shopAOwnerToken,
        body: { name: 'Dup', email: 'sales@qatest.local', role: 'sales', password: 'SalesPassword!1' },
      });
      assert.equal(dupUser.status, 409);

      const badRole = await req('POST', '/users', {
        token: shopAOwnerToken,
        body: { name: 'Admin', email: 'super@qatest.local', role: 'superadmin', password: 'SalesPassword!1' },
      });
      assert.equal(badRole.status, 400);

      const salesLogin = await req('POST', '/auth/login', {
        body: { email: 'sales@qatest.local', password: 'SalesPassword!1' },
      });
      shopASalesToken = salesLogin.body.data.accessToken;

      const dispLogin = await req('POST', '/auth/login', {
        body: { email: 'dispatch@qatest.local', password: 'DispPassword!1' },
      });
      shopADispatchToken = dispLogin.body.data.accessToken;

      // Sales cannot escalate role via PATCH /users/me or access owner endpoints
      const selfEsc = await req('PATCH', '/users/me', {
        token: shopASalesToken,
        body: { name: 'Alpha Sales', role: 'owner' },
      });
      assert.equal(selfEsc.status, 200);
      assert.equal(selfEsc.body.data.role, 'sales'); // mass-assignment stripped

      assert.equal((await req('GET', '/users', { token: shopASalesToken })).status, 403);
      assert.equal((await req('GET', '/audit-logs', { token: shopASalesToken })).status, 403);
      assert.equal((await req('PATCH', '/shops/current', { token: shopASalesToken, body: { taxRatePercent: 0 } })).status, 403);
      assert.equal((await req('GET', '/reports/daily-sales', { token: shopADispatchToken })).status, 403);
      assert.equal((await req('GET', '/admin/verify', { token: shopASalesToken })).status, 403);

      // Owner cannot deactivate or demote self
      const me = await req('GET', '/auth/me', { token: shopAOwnerToken });
      const ownerId = me.body.data.user.id;
      assert.equal((await req('PATCH', `/users/${ownerId}`, { token: shopAOwnerToken, body: { isActive: false } })).status, 400);
      assert.equal((await req('PATCH', `/users/${ownerId}`, { token: shopAOwnerToken, body: { role: 'sales' } })).status, 400);

      // Deactivate temporary user and confirm login & token blocked
      const tempUser = await req('POST', '/users', {
        token: shopAOwnerToken,
        body: { name: 'Temp', email: 'temp@qatest.local', role: 'sales', password: 'TempPassword!1' },
      });
      const tempLogin = await req('POST', '/auth/login', {
        body: { email: 'temp@qatest.local', password: 'TempPassword!1' },
      });
      const tempToken = tempLogin.body.data.accessToken;
      await req('PATCH', `/users/${tempUser.body.data.id}`, {
        token: shopAOwnerToken,
        body: { isActive: false },
      });
      assert.equal((await req('GET', '/auth/me', { token: tempToken })).status, 401);
      assert.equal(
        (await req('POST', '/auth/login', { body: { email: 'temp@qatest.local', password: 'TempPassword!1' } })).status,
        403
      );

      // Register Shop B for strict cross-shop isolation testing
      const regB = await req('POST', '/auth/register', {
        body: {
          shopName: 'QA Beta Retail',
          ownerName: 'Beta Owner',
          email: 'beta@qatest.local',
          password: 'BetaPassword!2026',
          countryCode: 'US',
        },
      });
      assert.equal(regB.status, 201);
      shopBOwnerToken = regB.body.data.accessToken;

      const bProd = await req('POST', '/products', {
        token: shopBOwnerToken,
        body: {
          name: 'Beta Secret Product',
          category: 'Electronics',
          subcategory: 'Audio',
          variants: [{ sku: 'BETA-001', sellingPrice: 99, costPrice: 40, physicalStock: 10 }],
        },
      });
      assert.equal(bProd.status, 201);
      shopBProductId = bProd.body.data.id;

      const bCust = await req('POST', '/customers', {
        token: shopBOwnerToken,
        body: {
          name: 'Beta Private Customer',
          phone: '+1-555-900-0001',
          addresses: [{ label: 'HQ', line1: '100 Beta Way', city: 'Austin', state: 'TX', postalCode: '78701' }],
        },
      });
      assert.equal(bCust.status, 201);
      shopBCustomerId = bCust.body.data.id;

      // Shop A owner MUST NOT read/modify Shop B's product or customer
      assert.equal((await req('GET', `/products/${shopBProductId}`, { token: shopAOwnerToken })).status, 404);
      assert.equal((await req('PATCH', `/products/${shopBProductId}`, { token: shopAOwnerToken, body: { name: 'Hacked' } })).status, 404);
      assert.equal((await req('GET', `/customers/${shopBCustomerId}`, { token: shopAOwnerToken })).status, 404);
      assert.equal((await req('PATCH', `/users/${me.body.data.user.id}`, { token: shopBOwnerToken, body: { isActive: false } })).status, 404);
    });
  });

  describe('3. Catalog, Uploads, Inventory & Customers', () => {
    let prodId = '';
    let varActiveId = '';
    let varInactiveId = '';

    it('validates product creation, subcategory updates, uploads, and inactive SKU handling', async () => {
      // Missing name & negative price
      assert.equal(
        (await req('POST', '/products', { token: shopAOwnerToken, body: { category: 'Electronics', variants: [{ sku: 'X1', sellingPrice: 10 }] } })).status,
        400
      );
      assert.equal(
        (await req('POST', '/products', { token: shopAOwnerToken, body: { name: 'Bad Price', category: 'Electronics', variants: [{ sku: 'X2', sellingPrice: -5 }] } })).status,
        400
      );
      // Unsafe javascript: imageUrl rejected
      assert.equal(
        (await req('POST', '/products', {
          token: shopAOwnerToken,
          body: { name: 'XSS Img', category: 'Electronics', imageUrl: 'javascript:alert(1)', variants: [{ sku: 'X3', sellingPrice: 10 }] },
        })).status,
        400
      );

      // Invalid image signature (SVG/fake PNG) rejected
      const fakePng = await req('POST', '/products/upload-image', {
        token: shopAOwnerToken,
        body: { dataUrl: 'data:image/png;base64,' + Buffer.from('<svg>alert(1)</svg>').toString('base64') },
      });
      assert.equal(fakePng.status, 400);

      // Oversized image (>2MB) rejected
      const bigBuf = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(2 * 1024 * 1024 + 50)]);
      const bigImg = await req('POST', '/products/upload-image', {
        token: shopAOwnerToken,
        body: { dataUrl: `data:image/png;base64,${bigBuf.toString('base64')}` },
      });
      assert.equal(bigImg.status, 413);

      // Valid PNG upload succeeds & serves with nosniff
      const okImg = await req('POST', '/products/upload-image', {
        token: shopAOwnerToken,
        body: { dataUrl: VALID_PNG_DATA_URL },
      });
      assert.equal(okImg.status, 201);
      const imgUrl: string = okImg.body.data.imageUrl;
      const imgGet = await fetch(`${baseUrl.replace('/api/v1', '')}${imgUrl}`);
      assert.equal(imgGet.status, 200);
      assert.equal(imgGet.headers.get('x-content-type-options'), 'nosniff');

      // BUG-008 check: explicit traversal rejection
      const traversal = await req('GET', '/uploads/..%2F..%2Fpackage.json');
      assert.ok([400, 403, 404].includes(traversal.status));
      assert.equal(traversal.status, 400, 'Expected explicit 400 rejection for path traversal attempt');

      // Create product with 2 variants & duplicate SKU check
      const dupPayload = await req('POST', '/products', {
        token: shopAOwnerToken,
        body: {
          name: 'Dup Payload',
          category: 'Electronics',
          variants: [
            { sku: 'DUP-1', sellingPrice: 10 },
            { sku: 'dup-1', sellingPrice: 12 },
          ],
        },
      });
      assert.equal(dupPayload.status, 400);

      const created = await req('POST', '/products', {
        token: shopAOwnerToken,
        body: {
          name: 'QA Smart Hub',
          category: 'Electronics',
          subcategory: 'Mobile Accessories',
          brand: 'QA Labs',
          imageUrl: imgUrl,
          attributes: { Material: 'Anodized Aluminum', Warranty: '2 Years' },
          variants: [
            { sku: 'QA-HUB-BLK', size: 'Standard', color: 'Black', unit: 'pcs', sellingPrice: 50, costPrice: 25, physicalStock: 20, reorderLevel: 5 },
            { sku: 'QA-HUB-OLD', size: 'Legacy', color: 'Silver', unit: 'pcs', sellingPrice: 40, costPrice: 20, physicalStock: 5, reorderLevel: 2 },
          ],
        },
      });
      assert.equal(created.status, 201);
      prodId = created.body.data.id;
      varActiveId = created.body.data.variants[0].id;
      varInactiveId = created.body.data.variants[1].id;

      // Deactivate legacy variant
      const patchVar = await req('PATCH', `/variants/${varInactiveId}`, {
        token: shopAOwnerToken,
        body: { isActive: false },
      });
      assert.equal(patchVar.status, 200);

      // BUG-005 check: PATCH /products/:id updates subcategory & attributes
      const patchProd = await req('PATCH', `/products/${prodId}`, {
        token: shopAOwnerToken,
        body: { subcategory: 'Smart Home', attributes: { Connectivity: 'Zigbee' } },
      });
      assert.equal(patchProd.status, 200);
      assert.equal(patchProd.body.data.subcategory, 'Smart Home');

      // Search, filter & pagination
      const filtered = await req('GET', '/products?category=Electronics&subcategory=Smart%20Home&search=QA-HUB&page=1&limit=10', {
        token: shopASalesToken,
      });
      assert.equal(filtered.status, 200);
      assert.equal(filtered.body.data.items.length, 1);
      assert.equal(filtered.body.data.pagination.total, 1);
    });

    it('enforces customer validation, duplicate phone check, and consistent orderCount', async () => {
      const badPhone = await req('POST', '/customers', {
        token: shopASalesToken,
        body: {
          name: 'Bad Phone',
          phone: '123',
          addresses: [{ label: 'Home', line1: '1 Main St', city: 'NYC', state: 'NY', postalCode: '10001' }],
        },
      });
      assert.equal(badPhone.status, 400);

      const cust = await req('POST', '/customers', {
        token: shopASalesToken,
        body: {
          name: 'Elena Brooks',
          phone: '+1-555-200-3000',
          email: 'elena@customer.test',
          addresses: [
            { label: 'Home', line1: '12 Oak Lane', city: 'Portland', state: 'OR', postalCode: '97201', isDefault: true },
            { label: 'Studio', line1: '88 River Rd', city: 'Portland', state: 'OR', postalCode: '97209', isDefault: false },
          ],
        },
      });
      assert.equal(cust.status, 201);
      shopACustomerId = cust.body.data.id;
      shopASecondAddrId = cust.body.data.addresses[1].id;

      // BUG-003 check: duplicate normalized phone rejected within same shop
      const dupPhone = await req('POST', '/customers', {
        token: shopASalesToken,
        body: {
          name: 'Elena Duplicate',
          phone: '(555) 200-3000',
          addresses: [{ label: 'Other', line1: '5 Elm St', city: 'Portland', state: 'OR', postalCode: '97201' }],
        },
      });
      assert.equal(dupPhone.status, 409);

      // Same phone allowed in a different shop (Shop B)
      const samePhoneShopB = await req('POST', '/customers', {
        token: shopBOwnerToken,
        body: {
          name: 'Elena in Shop B',
          phone: '+1-555-200-3000',
          addresses: [{ label: 'Home', line1: '12 Oak Lane', city: 'Portland', state: 'OR', postalCode: '97201' }],
        },
      });
      assert.equal(samePhoneShopB.status, 201);

      // Create & cancel an order to test BUG-007 (customer detail orderCount consistency)
      const cancelledOrd = await req('POST', '/orders', {
        token: shopASalesToken,
        body: {
          customerId: shopACustomerId,
          items: [{ variantId: varActiveId, quantity: 1 }],
          confirmImmediately: false,
        },
      });
      assert.equal(cancelledOrd.status, 201);
      await req('POST', `/orders/${cancelledOrd.body.data.order.id}/cancel`, {
        token: shopASalesToken,
        body: { reason: 'Customer changed mind' },
      });

      const listRes = await req('GET', '/customers?search=Elena', { token: shopASalesToken });
      const detailRes = await req('GET', `/customers/${shopACustomerId}`, { token: shopASalesToken });
      assert.equal(detailRes.body.data.customer.orderCount, listRes.body.data[0].orderCount);

      // Attempt ordering inactive variant must fail
      const inactiveOrd = await req('POST', '/orders', {
        token: shopASalesToken,
        body: { customerId: shopACustomerId, items: [{ variantId: varInactiveId, quantity: 1 }] },
      });
      assert.equal(inactiveOrd.status, 404);
    });
  });

  describe('4. Orders, Idempotency, Picking, Packing, Delivery & Returns State Machines', () => {
    let skuVarId = '';

    it('enforces order math, idempotency payload hash, and blocks picking/packing cancelled orders', async () => {
      const prod = await req('POST', '/products', {
        token: shopAOwnerToken,
        body: {
          name: 'QA State Machine Lamp',
          category: 'Home and Living',
          subcategory: 'Lighting',
          variants: [{ sku: 'QA-SM-01', sellingPrice: 80, costPrice: 35, physicalStock: 20, reorderLevel: 3 }],
        },
      });
      skuVarId = prod.body.data.variants[0].id;

      // Negative discount, invalid qty, excessive sales discount
      assert.equal((await req('POST', '/orders', { token: shopASalesToken, body: { customerId: shopACustomerId, items: [{ variantId: skuVarId, quantity: 0 }] } })).status, 400);
      assert.equal((await req('POST', '/orders', { token: shopASalesToken, body: { customerId: shopACustomerId, items: [{ variantId: skuVarId, quantity: 1 }], discountType: 'percentage', discountValue: -5 } })).status, 400);
      assert.equal((await req('POST', '/orders', { token: shopASalesToken, body: { customerId: shopACustomerId, items: [{ variantId: skuVarId, quantity: 1 }], discountType: 'percentage', discountValue: 25 } })).status, 403);

      // BUG-004 check: idempotency key with DIFFERENT deliveryAddressId must conflict
      const idemKey = 'qa-idem-addr-test-1';
      const ord1 = await req('POST', '/orders', {
        token: shopASalesToken,
        headers: { 'Idempotency-Key': idemKey },
        body: {
          customerId: shopACustomerId,
          items: [{ variantId: skuVarId, quantity: 2 }],
          discountType: 'percentage',
          discountValue: 10,
          confirmImmediately: true,
        },
      });
      assert.equal(ord1.status, 201);
      // Verify exact financial math (8% tax from registration default)
      const expectedSub = 160;
      const expectedDisc = 16;
      const expectedTax = roundMoney((expectedSub - expectedDisc) * 0.08);
      assert.equal(ord1.body.data.order.subtotal, expectedSub);
      assert.equal(ord1.body.data.order.discountAmount, expectedDisc);
      assert.equal(ord1.body.data.order.taxAmount, expectedTax);
      assert.equal(ord1.body.data.order.totalAmount, roundMoney(expectedSub - expectedDisc + expectedTax));

      const conflictAddr = await req('POST', '/orders', {
        token: shopASalesToken,
        headers: { 'Idempotency-Key': idemKey },
        body: {
          customerId: shopACustomerId,
          deliveryAddressId: shopASecondAddrId,
          items: [{ variantId: skuVarId, quantity: 2 }],
          discountType: 'percentage',
          discountValue: 10,
          confirmImmediately: true,
        },
      });
      assert.equal(conflictAddr.status, 409);
      assert.equal(conflictAddr.body.error?.code, 'IDEMPOTENCY_CONFLICT');

      // BUG-011 check: cancel order -> pick task must NOT be pickable/packable!
      const ordCancel = await req('POST', '/orders', {
        token: shopASalesToken,
        body: { customerId: shopACustomerId, items: [{ variantId: skuVarId, quantity: 1 }], confirmImmediately: true },
      });
      const cancelOrdId = ordCancel.body.data.order.id;
      const cancelItemId = ordCancel.body.data.items[0].id;
      const pickQueueBefore = await req('GET', '/picking', { token: shopADispatchToken });
      const cancelledTask = pickQueueBefore.body.data.find((t: any) => t.orderId === cancelOrdId);
      assert.ok(cancelledTask);

      await req('POST', `/orders/${cancelOrdId}/cancel`, { token: shopASalesToken, body: { reason: 'Cancel before pick' } });

      const pickCancelled = await req('PATCH', `/picking/${cancelledTask.id}`, {
        token: shopADispatchToken,
        body: { items: [{ orderItemId: cancelItemId, pickedQty: 1, checked: true }], completePicking: true },
      });
      assert.equal(pickCancelled.status, 409);
      assert.equal(pickCancelled.body.error?.code, 'ORDER_CANCELLED');

      // Confirm ord1 cannot jump straight to delivered (BUG-001) or be double-packed (BUG-002)
      const ord1Id = ord1.body.data.order.id;
      const ord1ItemId = ord1.body.data.items[0].id;
      const pickQ = await req('GET', '/picking', { token: shopADispatchToken });
      const task1 = pickQ.body.data.find((t: any) => t.orderId === ord1Id);
      assert.ok(task1);

      // Partial pick stays picking
      const partialPick = await req('PATCH', `/picking/${task1.id}`, {
        token: shopADispatchToken,
        body: { items: [{ orderItemId: ord1ItemId, pickedQty: 1, checked: false }], completePicking: false },
      });
      assert.equal(partialPick.status, 200);
      assert.equal(partialPick.body.data.status, 'picking');

      // Attempting completePicking with only 1/2 fails
      const badComplete = await req('PATCH', `/picking/${task1.id}`, {
        token: shopADispatchToken,
        body: { items: [{ orderItemId: ord1ItemId, pickedQty: 1, checked: true }], completePicking: true },
      });
      assert.equal(badComplete.status, 409);

      // Full pick succeeds
      const fullPick = await req('PATCH', `/picking/${task1.id}`, {
        token: shopADispatchToken,
        body: { items: [{ orderItemId: ord1ItemId, pickedQty: 2, checked: true }], completePicking: true },
      });
      assert.equal(fullPick.status, 200);
      assert.equal(fullPick.body.data.status, 'ready_to_pack');

      // Pack fails without full checklist
      const badPack = await req('PATCH', `/packing/${task1.id}`, {
        token: shopADispatchToken,
        body: { checklist: [{ id: 'chk_qty', checked: true }], confirmPacked: true },
      });
      assert.equal(badPack.status, 409);

      // Complete pack succeeds
      const okPack = await req('PATCH', `/packing/${task1.id}`, {
        token: shopADispatchToken,
        body: {
          checklist: [
            { id: 'chk_qty', checked: true },
            { id: 'chk_wrap', checked: true },
            { id: 'chk_seal', checked: true },
          ],
          confirmPacked: true,
        },
      });
      assert.equal(okPack.status, 200);
      assert.equal(okPack.body.data.status, 'packed');

      // BUG-002 check: duplicate pack confirmation blocked!
      const dupPack = await req('PATCH', `/packing/${task1.id}`, {
        token: shopADispatchToken,
        body: { confirmPacked: true },
      });
      assert.equal(dupPack.status, 409);
      assert.equal(dupPack.body.error?.code, 'ALREADY_PACKED');

      // Get delivery record
      const dlvRes = await req('GET', '/deliveries', { token: shopADispatchToken });
      const dlv = dlvRes.body.data.find((d: any) => d.orderId === ord1Id);
      assert.ok(dlv);

      // BUG-001 check: skipping dispatched -> delivered MUST BE BLOCKED!
      const skipDispatch = await req('PATCH', `/deliveries/${dlv.id}`, {
        token: shopADispatchToken,
        body: { status: 'delivered', recipientName: 'Skipper' },
      });
      assert.equal(skipDispatch.status, 409);
      assert.equal(skipDispatch.body.error?.code, 'INVALID_DELIVERY_TRANSITION');

      // Valid transition: ready_for_dispatch -> dispatched (deducts stock 20 -> 18)
      const disp = await req('PATCH', `/deliveries/${dlv.id}`, {
        token: shopADispatchToken,
        body: { status: 'dispatched', carrier: 'DHL', trackingRef: 'DHL-QA-1' },
      });
      assert.equal(disp.status, 200);

      // Delivery failure -> out_for_delivery retry -> delivered
      const failAttempt = await req('PATCH', `/deliveries/${dlv.id}`, {
        token: shopADispatchToken,
        body: { status: 'delivery_failed', notes: 'Recipient unavailable' },
      });
      assert.equal(failAttempt.status, 200);

      const retry = await req('PATCH', `/deliveries/${dlv.id}`, {
        token: shopADispatchToken,
        body: { status: 'out_for_delivery', notes: 'Second delivery attempt' },
      });
      assert.equal(retry.status, 200);

      // Upload proof & complete delivery
      const proof = await req('POST', '/deliveries/upload-proof', {
        token: shopADispatchToken,
        body: { dataUrl: VALID_PNG_DATA_URL },
      });
      assert.equal(proof.status, 201);
      const delivered = await req('PATCH', `/deliveries/${dlv.id}`, {
        token: shopADispatchToken,
        body: { status: 'delivered', recipientName: 'Elena', proofImageUrl: proof.body.data.proofImageUrl },
      });
      assert.equal(delivered.status, 200);

      // BUG-001 check: reverting delivered -> dispatched MUST BE BLOCKED!
      const revertDlv = await req('PATCH', `/deliveries/${dlv.id}`, {
        token: shopADispatchToken,
        body: { status: 'dispatched' },
      });
      assert.equal(revertDlv.status, 409);

      // Partial damaged return (1 unit) MUST NOT restock sellable stock (stays 18)
      const dmgRet = await req('POST', '/returns', {
        token: shopASalesToken,
        body: {
          orderId: ord1Id,
          reason: 'Arrived cracked',
          items: [{ orderItemId: ord1ItemId, quantity: 1, condition: 'damaged' }],
        },
      });
      assert.equal(dmgRet.status, 201);
      await req('POST', `/returns/${dmgRet.body.data.id}/review`, {
        token: shopAOwnerToken,
        body: { decision: 'approve', reviewNote: 'Damaged in transit' },
      });
      await req('POST', `/returns/${dmgRet.body.data.id}/receive`, {
        token: shopADispatchToken,
        body: { items: [{ orderItemId: ord1ItemId, condition: 'damaged' }] },
      });

      const invAfterDmg = await req('GET', '/inventory/summary?search=QA-SM-01', { token: shopAOwnerToken });
      assert.equal(invAfterDmg.body.data.items[0].physicalStock, 18);

      // Exceed remaining returnable qty (trying 2 when only 1 remains) MUST FAIL
      const overRet = await req('POST', '/returns', {
        token: shopASalesToken,
        body: {
          orderId: ord1Id,
          reason: 'Too many',
          items: [{ orderItemId: ord1ItemId, quantity: 2, condition: 'sellable' }],
        },
      });
      assert.equal(overRet.status, 409);
      assert.equal(overRet.body.error?.code, 'RETURN_QTY_EXCEEDED');

      // Sellable return of remaining 1 unit restores stock 18 -> 19
      const okRet = await req('POST', '/returns', {
        token: shopASalesToken,
        body: {
          orderId: ord1Id,
          reason: 'Unopened extra',
          items: [{ orderItemId: ord1ItemId, quantity: 1, condition: 'sellable' }],
        },
      });
      assert.equal(okRet.status, 201);
      await req('POST', `/returns/${okRet.body.data.id}/review`, {
        token: shopAOwnerToken,
        body: { decision: 'approve', reviewNote: 'Resellable' },
      });
      await req('POST', `/returns/${okRet.body.data.id}/receive`, {
        token: shopADispatchToken,
        body: { items: [{ orderItemId: ord1ItemId, condition: 'sellable' }] },
      });

      const invAfterSellable = await req('GET', '/inventory/summary?search=QA-SM-01', { token: shopAOwnerToken });
      assert.equal(invAfterSellable.body.data.items[0].physicalStock, 19);

      // Refund succeeds once, duplicate blocked
      assert.equal(
        (await req('POST', '/refunds', { token: shopAOwnerToken, body: { returnId: dmgRet.body.data.id, method: 'original_payment', reference: 'RF-DMG-1' } })).status,
        201
      );
      assert.equal(
        (await req('POST', '/refunds', { token: shopAOwnerToken, body: { returnId: dmgRet.body.data.id, method: 'original_payment', reference: 'RF-DMG-2' } })).status,
        409
      );
    });
  });

  describe('5. Reports, Custom Date Validation, CSV Safety & Full Ledger Reconciliation', () => {
    it('validates custom date ranges, sanitizes CSV formula injection, and reconciles ledger', async () => {
      // BUG-006 check: invalid range / malformed dates return 400
      const badRange = await req('GET', '/reports/daily-sales?range=bogus', { token: shopAOwnerToken });
      assert.equal(badRange.status, 400);

      const badDate = await req('GET', '/reports/daily-sales?from=not-a-date&to=2026-12-31', { token: shopAOwnerToken });
      assert.equal(badDate.status, 400);

      const validCustom = await req('GET', '/reports/daily-sales?from=2026-01-01&to=2026-12-31', { token: shopAOwnerToken });
      assert.equal(validCustom.status, 200);

      const emptyRange = await req('GET', '/reports/daily-sales?from=2020-01-01&to=2020-01-31', { token: shopAOwnerToken });
      assert.equal(emptyRange.status, 200);
      assert.equal(emptyRange.body.data.rows.length, 0);

      // Unknown report returns 404
      assert.equal((await req('GET', '/reports/unknown-report', { token: shopAOwnerToken })).status, 404);

      // CSV export includes formula-injection protection
      const csvCustomer = await req('POST', '/customers', {
        token: shopASalesToken,
        body: {
          name: '=CMD|"/C calc"!A0',
          phone: '+1-555-777-8888',
          addresses: [{ label: 'HQ', line1: '1 Test St', city: 'NYC', state: 'NY', postalCode: '10001' }],
        },
      });
      assert.equal(csvCustomer.status, 201);
      const csvProd = await req('GET', '/products?search=QA-SM-01', { token: shopAOwnerToken });
      await req('POST', '/orders', {
        token: shopASalesToken,
        body: {
          customerId: csvCustomer.body.data.id,
          items: [{ variantId: csvProd.body.data.items[0].variants[0].id, quantity: 1 }],
          confirmImmediately: false,
        },
      });
      const csvRes = await req('GET', '/reports/fulfillment?range=all&format=csv', { token: shopAOwnerToken });
      assert.equal(csvRes.status, 200);
      assert.ok(csvRes.text.includes("'=CMD"), 'CSV export must neutralize leading formula characters');

      // Security headers, /admin/overview RBAC, and password-confirmed seed reset
      assert.ok(csvRes.headers.get('x-content-type-options') === 'nosniff');
      assert.equal((await req('GET', '/admin/overview')).status, 401);
      assert.equal((await req('GET', '/admin/overview', { token: shopASalesToken })).status, 403);
      assert.equal((await req('GET', '/admin/overview', { token: shopADispatchToken })).status, 403);
      const adminOverview = await req('GET', '/admin/overview', { token: shopAOwnerToken });
      assert.equal(adminOverview.status, 200);
      assert.equal(adminOverview.body.data.report.ok, true);

      const unconfirmedReset = await req('POST', '/admin/seed-reset', { token: shopAOwnerToken, body: { confirm: 'nope' } });
      assert.equal(unconfirmedReset.status, 400);
      const missingPwReset = await req('POST', '/admin/seed-reset', {
        token: shopAOwnerToken,
        body: { confirm: 'RESET_DEV_DATA' },
      });
      assert.equal(missingPwReset.status, 400);
      const wrongPwReset = await req('POST', '/admin/seed-reset', {
        token: shopAOwnerToken,
        body: { confirm: 'RESET_DEV_DATA', password: 'WrongPassword!' },
      });
      assert.equal(wrongPwReset.status, 403);

      // Remember me = false emits session cookie without Max-Age
      const sessionLogin = await req('POST', '/auth/login', {
        body: { email: 'alpha@qatest.local', password: 'StrongPassword!2026', rememberMe: false },
      });
      assert.equal(sessionLogin.status, 200);
      assert.equal((sessionLogin.headers.get('set-cookie') || '').includes('Max-Age='), false);

      // Deep database integrity check across ALL shops and records
      const report = db.read((state) => verifyDatabaseIntegrity(state));
      assert.equal(report.ok, true, `Integrity check failed: ${JSON.stringify(report.checks.filter((c) => !c.passed))}`);
      assert.ok(report.checks.every((c) => c.passed && c.issueCount === 0));

      // Verify order subtotal/discount/tax/total math on every single order in DB
      const badMath = db.read((state) => {
        const issues: string[] = [];
        for (const o of state.orders) {
          const items = state.orderItems.filter((i) => i.orderId === o.id);
          const sub = roundMoney(items.reduce((s, i) => s + i.quantity * i.unitPrice, 0));
          if (Math.abs(sub - o.subtotal) > 0.02) issues.push(`${o.orderNumber} subtotal mismatch`);
          const taxable = Math.max(0, sub - o.discountAmount);
          const tax = roundMoney(taxable * (o.taxRatePercent / 100));
          const tot = roundMoney(taxable + tax);
          if (Math.abs(tot - o.totalAmount) > 0.02) issues.push(`${o.orderNumber} total mismatch`);
        }
        return issues;
      });
      assert.deepEqual(badMath, []);

      // Verify zero passwordHash leakage in /users
      const usersRes = await req('GET', '/users', { token: shopAOwnerToken });
      assert.equal(usersRes.status, 200);
      for (const u of usersRes.body.data) {
        assert.equal('passwordHash' in u, false);
      }
    });
  });
});
