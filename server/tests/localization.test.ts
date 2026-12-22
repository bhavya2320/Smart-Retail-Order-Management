import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-retail-i18n-test-'));
process.env.OMS_DB_PATH = path.join(tmpDir, 'i18n_oms.json');
process.env.ALLOW_DEMO_LOGIN = 'true';

import { COUNTRIES, searchCountries } from '../../shared/countries.ts';
import {
  calculateOrderTax,
  formatMoney,
  validateAndFormatPhone,
  validateGstin,
  validateIndianPinCode,
} from '../../shared/localization.ts';
import { createApiRouter, ensureSeededDatabase } from '../api.ts';
import { createEmptyState, db } from '../db.ts';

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

describe('VyaparMitra - India-First Localization & Top 50 Countries', () => {
  it('exposes exactly 50 countries with India first and supports rich search', async () => {
    const res = await api<{ defaultCountryCode: string; defaultCurrencyCode: string; countries: Array<{ iso2: string; name: string }> }>(
      'GET',
      '/config/countries'
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.data?.countries.length, 50);
    assert.equal(res.body.data?.defaultCountryCode, 'IN');
    assert.equal(res.body.data?.defaultCurrencyCode, 'INR');
    assert.equal(res.body.data?.countries[0].iso2, 'IN');
    assert.equal(res.body.data?.countries[0].name, 'India');
    assert.equal(COUNTRIES.length, 50);

    // Search by name, ISO2, ISO3, calling code, currency
    assert.ok(searchCountries('india').some((c) => c.iso2 === 'IN'));
    assert.ok(searchCountries('IND').some((c) => c.iso2 === 'IN'));
    assert.ok(searchCountries('+91').some((c) => c.iso2 === 'IN'));
    assert.ok(searchCountries('GBP').some((c) => c.iso2 === 'GB'));
    assert.ok(searchCountries('AU').some((c) => c.iso2 === 'AU'));
  });

  it('formats currencies with locale-aware Indian grouping, USD, and GBP', () => {
    assert.equal(formatMoney(1000, 'INR', 'en-IN'), '₹1,000');
    assert.equal(formatMoney(10000, 'INR', 'en-IN'), '₹10,000');
    assert.equal(formatMoney(100000, 'INR', 'en-IN'), '₹1,00,000');
    assert.equal(formatMoney(10000000, 'INR', 'en-IN'), '₹1,00,00,000');
    assert.equal(formatMoney(1250.5, 'INR', 'en-IN'), '₹1,250.50');
    assert.equal(formatMoney(1000, 'USD', 'en-US'), '$1,000.00');
    assert.equal(formatMoney(1000, 'GBP', 'en-GB'), '£1,000.00');
  });

  it('validates Indian PIN codes, GSTINs, and phone numbers without duplicate calling codes', () => {
    assert.equal(validateIndianPinCode('400001'), true);
    assert.equal(validateIndianPinCode('560001'), true);
    assert.equal(validateIndianPinCode('012345'), false);
    assert.equal(validateIndianPinCode('12345'), false);
    assert.equal(validateIndianPinCode('40000A'), false);

    assert.equal(validateGstin('27AABCI1234F1Z5'), true);
    assert.equal(validateGstin(''), true);
    assert.equal(validateGstin('INVALIDGSTIN'), false);
    assert.equal(validateGstin('27AABCI1234F1X5'), false);

    const validIn = validateAndFormatPhone('9820112345', 'IN');
    assert.equal(validIn.valid, true);
    assert.equal(validIn.callingCode, '+91');
    assert.equal(validIn.nationalNumber, '9820112345');
    assert.equal(validIn.e164, '+91 9820112345');

    const dedupIn = validateAndFormatPhone('+91 9820112345', 'IN');
    assert.equal(dedupIn.valid, true);
    assert.equal(dedupIn.nationalNumber, '9820112345');
    assert.ok(!dedupIn.e164.includes('+91+91'));

    const badStart = validateAndFormatPhone('1234567890', 'IN');
    assert.equal(badStart.valid, false);

    const shortIn = validateAndFormatPhone('98201', 'IN');
    assert.equal(shortIn.valid, false);
  });

  it('calculates intra-state CGST+SGST, inter-state IGST, flat tax, and zero-rated exports', () => {
    const baseShop = {
      countryCode: 'IN',
      state: 'Maharashtra',
      taxRatePercent: 18,
      gstEnabled: true,
      gstRegistered: true,
      gstin: '27AABCI1234F1Z5',
    };

    const intra = calculateOrderTax({
      taxableAmount: 1000,
      shop: baseShop,
      deliveryCountryCode: 'IN',
      deliveryState: 'Maharashtra',
    });
    assert.equal(intra.taxBreakdown.taxType, 'gst_intrastate');
    assert.equal(intra.taxAmount, 180);
    assert.equal(intra.taxBreakdown.cgstRatePercent, 9);
    assert.equal(intra.taxBreakdown.sgstRatePercent, 9);
    assert.equal(intra.taxBreakdown.cgstAmount, 90);
    assert.equal(intra.taxBreakdown.sgstAmount, 90);

    const inter = calculateOrderTax({
      taxableAmount: 1000,
      shop: baseShop,
      deliveryCountryCode: 'IN',
      deliveryState: 'Karnataka',
    });
    assert.equal(inter.taxBreakdown.taxType, 'gst_interstate');
    assert.equal(inter.taxAmount, 180);
    assert.equal(inter.taxBreakdown.igstRatePercent, 18);
    assert.equal(inter.taxBreakdown.igstAmount, 180);

    const exp = calculateOrderTax({
      taxableAmount: 1000,
      shop: baseShop,
      deliveryCountryCode: 'US',
      deliveryState: 'California',
    });
    assert.equal(exp.taxBreakdown.taxType, 'export_zero');
    assert.equal(exp.taxAmount, 0);

    const flat = calculateOrderTax({
      taxableAmount: 1000,
      shop: { ...baseShop, gstEnabled: false, gstRegistered: false },
      deliveryCountryCode: 'IN',
      deliveryState: 'Maharashtra',
    });
    assert.equal(flat.taxBreakdown.taxType, 'standard');
    assert.equal(flat.taxAmount, 180);
  });

  it('defaults new shop registration to India and supports country switching with manual currency override persistence', async () => {
    type ShopSummary = {
      id: string;
      countryCode: string;
      currency: string;
      callingCode: string;
      locale: string;
      timezone: string;
      dateFormat: string;
      currencyManualOverride?: boolean;
    };
    const reg = await api<{ accessToken: string; shop: ShopSummary }>('POST', '/auth/register', {
      body: {
        shopName: 'Sahyadri Mart',
        ownerName: 'Rohan Deshmukh',
        email: 'rohan@sahyadri.test',
        password: 'StrongPassword!99',
      },
    });
    assert.equal(reg.status, 201);
    const token = reg.body.data!.accessToken;
    assert.equal(reg.body.data!.shop.countryCode, 'IN');
    assert.equal(reg.body.data!.shop.currency, 'INR');
    assert.equal(reg.body.data!.shop.callingCode, '+91');
    assert.equal(reg.body.data!.shop.locale, 'en-IN');
    assert.equal(reg.body.data!.shop.timezone, 'Asia/Kolkata');
    assert.equal(reg.body.data!.shop.dateFormat, 'DD/MM/YYYY');

    // Switch India -> US (autofills USD, en-US, MM/DD/YYYY, America/New_York)
    const toUs = await api<ShopSummary>('PATCH', '/shops/current', {
      token,
      body: { countryCode: 'US' },
    });
    assert.equal(toUs.status, 200);
    assert.equal(toUs.body.data!.countryCode, 'US');
    assert.equal(toUs.body.data!.currency, 'USD');
    assert.equal(toUs.body.data!.locale, 'en-US');
    assert.equal(toUs.body.data!.dateFormat, 'MM/DD/YYYY');
    assert.equal(toUs.body.data!.timezone, 'America/New_York');

    // Switch US -> UK (autofills GBP, en-GB, DD/MM/YYYY, Europe/London)
    const toGb = await api<ShopSummary>('PATCH', '/shops/current', {
      token,
      body: { countryCode: 'GB' },
    });
    assert.equal(toGb.status, 200);
    assert.equal(toGb.body.data!.currency, 'GBP');
    assert.equal(toGb.body.data!.locale, 'en-GB');
    assert.equal(toGb.body.data!.dateFormat, 'DD/MM/YYYY');
    assert.equal(toGb.body.data!.timezone, 'Europe/London');

    // Manually override currency to INR while staying in GB
    const manual = await api<ShopSummary>('PATCH', '/shops/current', {
      token,
      body: { currency: 'INR', currencyManualOverride: true },
    });
    assert.equal(manual.status, 200);
    assert.equal(manual.body.data!.currency, 'INR');
    assert.equal(manual.body.data!.currencyManualOverride, true);

    // Unrelated edit (renaming shop) MUST preserve manual currency override
    const rename = await api<ShopSummary>('PATCH', '/shops/current', {
      token,
      body: { name: 'Sahyadri Mart Global' },
    });
    assert.equal(rename.status, 200);
    assert.equal(rename.body.data!.currency, 'INR');
    assert.equal(rename.body.data!.currencyManualOverride, true);

    // Even changing country without explicit currency preserves manual override
    const toIn = await api<ShopSummary>('PATCH', '/shops/current', {
      token,
      body: { countryCode: 'IN', state: 'Maharashtra', gstEnabled: true, gstRegistered: true },
    });
    assert.equal(toIn.status, 200);
    assert.equal(toIn.body.data!.currency, 'INR');
  });

  it('validates Indian customer phones & PINs, preserves customer country on edit, and preserves per-order/return/refund currency', async () => {
    const owner = await api<{ accessToken: string }>('POST', '/auth/demo-login', { body: { role: 'owner' } });
    assert.equal(owner.status, 200);
    const token = owner.body.data!.accessToken;

    // Invalid Indian mobile rejected
    const badPhone = await api('POST', '/customers', {
      token,
      body: {
        name: 'Bad Phone User',
        phoneCountryCode: 'IN',
        phoneNationalNumber: '1234567890',
      },
    });
    assert.equal(badPhone.status, 400);

    // Invalid Indian PIN rejected
    const badPin = await api('POST', '/customers', {
      token,
      body: {
        name: 'Bad Pin User',
        phoneCountryCode: 'IN',
        phoneNationalNumber: '9820111222',
        addresses: [
          {
            label: 'Home',
            line1: '12 MG Road',
            city: 'Mumbai',
            state: 'Maharashtra',
            postalCode: '012345',
            country: 'India',
            countryCode: 'IN',
            isDefault: true,
          },
        ],
      },
    });
    assert.equal(badPin.status, 400);

    // Create UK customer inside an India-default shop
    const ukCust = await api<{ id: string; phoneCountryCode: string; addresses: Array<{ countryCode: string }> }>('POST', '/customers', {
      token,
      body: {
        name: 'Oliver Grant',
        phoneCountryCode: 'GB',
        phoneNationalNumber: '7911123456',
        addresses: [
          {
            label: 'London Office',
            line1: '22 Bishopsgate',
            city: 'London',
            state: 'Greater London',
            postalCode: 'EC2N 4BQ',
            country: 'United Kingdom',
            countryCode: 'GB',
            isDefault: true,
          },
        ],
      },
    });
    assert.equal(ukCust.status, 201);
    assert.equal(ukCust.body.data!.phoneCountryCode, 'GB');
    assert.equal(ukCust.body.data!.addresses[0].countryCode, 'GB');

    // Editing only customer name must NOT reset their saved country
    const renamed = await api<{ id: string; name: string; phoneCountryCode: string; addresses: Array<{ countryCode: string }> }>(
      'PATCH',
      `/customers/${ukCust.body.data!.id}`,
      { token, body: { name: 'Oliver Grant Jr.' } }
    );
    assert.equal(renamed.status, 200);
    assert.equal(renamed.body.data!.name, 'Oliver Grant Jr.');
    assert.equal(renamed.body.data!.phoneCountryCode, 'GB');
    assert.equal(renamed.body.data!.addresses[0].countryCode, 'GB');

    // Register fresh Indian shop to test historical order/return/refund currency lock
    const freshReg = await api<{ accessToken: string }>('POST', '/auth/register', {
      body: {
        shopName: 'Deccan Lock Test',
        ownerName: 'Meera Iyer',
        email: 'meera@locktest.local',
        password: 'StrongPassword!22',
      },
    });
    const freshToken = freshReg.body.data!.accessToken;

    const prod = await api<{ id: string; variants: Array<{ id: string }> }>('POST', '/products', {
      token: freshToken,
      body: {
        name: 'Brass Filter Coffee Set',
        category: 'Home & Kitchen',
        subcategory: 'Drinkware',
        hsnCode: '7418',
        gstRatePercent: 12,
        variants: [{ sku: 'BRL-COF-01', sellingPrice: 1500, costPrice: 800, physicalStock: 20 }],
      },
    });
    assert.equal(prod.status, 201);

    const cust = await api<{ id: string }>('POST', '/customers', {
      token: freshToken,
      body: {
        name: 'Karthik Nair',
        phoneCountryCode: 'IN',
        phoneNationalNumber: '9840112233',
        addresses: [
          {
            label: 'Home',
            line1: '18 Anna Salai',
            city: 'Chennai',
            state: 'Tamil Nadu',
            postalCode: '600002',
            country: 'India',
            countryCode: 'IN',
            isDefault: true,
          },
        ],
      },
    });
    assert.equal(cust.status, 201);

    const orderRes = await api<{ order: { id: string; currency: string; locale: string }; items: Array<{ id: string }> }>('POST', '/orders', {
      token: freshToken,
      body: {
        customerId: cust.body.data!.id,
        items: [{ variantId: prod.body.data!.variants[0].id, quantity: 2 }],
        confirmImmediately: true,
      },
    });
    assert.equal(orderRes.status, 201);
    const createdOrder = orderRes.body.data!.order;
    const createdOrderItemId = orderRes.body.data!.items[0].id;
    assert.equal(createdOrder.currency, 'INR');
    assert.equal(createdOrder.locale, 'en-IN');

    // Progress order to delivered
    const picks = await api<Array<{ id: string; orderId: string; items: Array<{ orderItemId: string; requiredQty: number }> }>>('GET', '/picking', { token: freshToken });
    const pick = picks.body.data!.find((p) => p.orderId === createdOrder.id)!;
    assert.equal(
      (await api('PATCH', `/picking/${pick.id}`, {
        token: freshToken,
        body: {
          items: pick.items.map((i) => ({ orderItemId: i.orderItemId, pickedQty: i.requiredQty, checked: true })),
          completePicking: true,
        },
      })).status,
      200
    );
    const packs = await api<Array<{ id: string; orderId: string; packingChecklist: Array<{ id: string }> }>>('GET', '/packing', { token: freshToken });
    const pack = packs.body.data!.find((p) => p.orderId === createdOrder.id)!;
    assert.equal(
      (await api('PATCH', `/packing/${pack.id}`, {
        token: freshToken,
        body: { checklist: pack.packingChecklist.map((c) => ({ id: c.id, checked: true })), confirmPacked: true },
      })).status,
      200
    );
    const dlvs = await api<Array<{ id: string; orderId: string }>>('GET', '/deliveries', { token: freshToken });
    const dlv = dlvs.body.data!.find((d) => d.orderId === createdOrder.id)!;
    await api('PATCH', `/deliveries/${dlv.id}`, { token: freshToken, body: { status: 'dispatched', carrier: 'Delhivery', trackingRef: 'DLV-123' } });
    await api('PATCH', `/deliveries/${dlv.id}`, { token: freshToken, body: { status: 'out_for_delivery' } });
    assert.equal(
      (await api('PATCH', `/deliveries/${dlv.id}`, { token: freshToken, body: { status: 'delivered', recipientName: 'Karthik Nair' } })).status,
      200
    );

    // Now change shop currency to USD BEFORE creating return/refund
    const switchCurrency = await api('PATCH', '/shops/current', {
      token: freshToken,
      body: { currency: 'USD', currencyManualOverride: true },
    });
    assert.equal(switchCurrency.status, 200);

    // Original order MUST remain INR
    const orderAfter = await api<{ order: { currency: string; locale: string } }>('GET', `/orders/${createdOrder.id}`, { token: freshToken });
    assert.equal(orderAfter.status, 200);
    assert.equal(orderAfter.body.data!.order.currency, 'INR');
    assert.equal(orderAfter.body.data!.order.locale, 'en-IN');

    // Return & refund created later MUST inherit original order currency (INR), NOT shop's new USD
    const ret = await api<{ id: string; currency: string; locale: string }>('POST', '/returns', {
      token: freshToken,
      body: {
        orderId: createdOrder.id,
        reason: 'Transit dent on lid',
        items: [{ orderItemId: createdOrderItemId, quantity: 1, condition: 'damaged' }],
      },
    });
    assert.equal(ret.status, 201);
    assert.equal(ret.body.data!.currency, 'INR');
    assert.equal(ret.body.data!.locale, 'en-IN');

    await api('POST', `/returns/${ret.body.data!.id}/review`, { token: freshToken, body: { decision: 'approve' } });
    const refund = await api<{ id: string; currency: string; locale: string }>('POST', '/refunds', {
      token: freshToken,
      body: { returnId: ret.body.data!.id, method: 'bank_transfer', reference: 'UPI-REF-9001' },
    });
    assert.equal(refund.status, 201);
    assert.equal(refund.body.data!.currency, 'INR');
    assert.equal(refund.body.data!.locale, 'en-IN');
  });

  it('migrates legacy records missing localization fields without overwriting saved user preferences', () => {
    const legacyPath = path.join(tmpDir, 'legacy_migration.json');
    const legacyState = createEmptyState() as unknown as Record<string, unknown>;
    legacyState.version = 2;
    legacyState.shops = [
      {
        id: 'shop_legacy_empty',
        name: 'Legacy Empty Shop',
        code: 'LEG1',
        address: '10 Main St',
        phone: '+91 9820112345',
        email: 'legacy@in.local',
        taxRatePercent: 18,
        maxSalesDiscountPercent: 10,
        maxOwnerDiscountPercent: 50,
        reservationExpiryHours: 24,
        lowStockDefaultThreshold: 5,
        isDemoSeed: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: 'shop_legacy_uk',
        name: 'Legacy UK Shop',
        code: 'LEG2',
        countryCode: 'GB',
        currency: 'GBP',
        locale: 'en-GB',
        address: '1 Oxford St',
        phone: '+44 2079460958',
        email: 'uk@legacy.local',
        taxRatePercent: 20,
        maxSalesDiscountPercent: 10,
        maxOwnerDiscountPercent: 50,
        reservationExpiryHours: 24,
        lowStockDefaultThreshold: 5,
        isDemoSeed: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];
    legacyState.orders = [
      {
        id: 'ord_legacy_1',
        shopId: 'shop_legacy_uk',
        orderNumber: 'ORD-LEG-1',
        customerId: 'cus_1',
        customerName: 'Alice',
        customerPhone: '+44 2079460958',
        deliveryAddress: { id: 'a1', label: 'Home', line1: '1 St', city: 'London', state: 'London', postalCode: 'W1D', country: 'United Kingdom', isDefault: true },
        status: 'delivered',
        subtotal: 100,
        discountType: 'none',
        discountValue: 0,
        discountAmount: 0,
        taxRatePercent: 20,
        taxAmount: 20,
        totalAmount: 120,
        notes: '',
        assignedSalesId: 'u1',
        assignedSalesName: 'Sales',
        statusHistory: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];
    fs.writeFileSync(legacyPath, JSON.stringify(legacyState, null, 2), 'utf-8');

    const prevPath = process.env.OMS_DB_PATH!;
    db.setPath(legacyPath);
    const loaded = db.load();

    const emptyShop = loaded.shops.find((s) => s.id === 'shop_legacy_empty')!;
    assert.equal(emptyShop.countryCode, 'IN');
    assert.equal(emptyShop.currency, 'INR');
    assert.equal(emptyShop.callingCode, '+91');
    assert.equal(emptyShop.locale, 'en-IN');

    const ukShop = loaded.shops.find((s) => s.id === 'shop_legacy_uk')!;
    assert.equal(ukShop.countryCode, 'GB');
    assert.equal(ukShop.currency, 'GBP');
    assert.equal(ukShop.locale, 'en-GB');

    const ord = loaded.orders.find((o) => o.id === 'ord_legacy_1')!;
    assert.equal(ord.currency, 'GBP');
    assert.equal(ord.locale, 'en-GB');

    // Restore primary test DB path
    db.setPath(prevPath);
  });
});
