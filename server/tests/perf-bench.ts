import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type express from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledgerline-perf-'));
process.env.OMS_DB_PATH = path.join(tmpDir, 'perf_oms.json');
process.env.ALLOW_DEMO_LOGIN = 'true';

import { createExpressApp } from '../../server.ts';
import { db, generateId, roundMoney } from '../db.ts';
import { buildDynamicSeedState } from '../seed-engine.ts';

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function seedScaleDataset(targetProducts: number, targetCustomers: number, targetOrders: number) {
  const state = buildDynamicSeedState({ environment: 'testing' });
  const shop = state.shops.find((s) => s.id === 'shop_urban_essentials')!;
  const owner = state.users.find((u) => u.shopId === shop.id && u.role === 'owner')!;
  const sales = state.users.find((u) => u.shopId === shop.id && u.role === 'sales')!;
  const now = new Date().toISOString();

  const existingProds = state.products.filter((p) => p.shopId === shop.id).length;
  for (let i = existingProds; i < targetProducts; i++) {
    const pid = generateId('prd');
    const vid = generateId('var');
    state.products.push({
      id: pid,
      shopId: shop.id,
      name: `Scale Product ${i + 1}`,
      description: 'Benchmark item',
      category: 'Electronics',
      subcategory: 'Mobile Accessories',
      brand: 'BenchBrand',
      isActive: true,
      createdBy: owner.id,
      createdAt: now,
      updatedAt: now,
    });
    state.skuVariants.push({
      id: vid,
      shopId: shop.id,
      productId: pid,
      sku: `PERF-SKU-${String(i + 1).padStart(5, '0')}`,
      size: 'Standard',
      color: 'Black',
      unit: 'pcs',
      sellingPrice: 25 + (i % 80),
      costPrice: 12 + (i % 30),
      physicalStock: 100,
      reservedStock: 0,
      reorderLevel: 10,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
  }

  const shopCustomers = state.customers.filter((c) => c.shopId === shop.id);
  for (let i = shopCustomers.length; i < targetCustomers; i++) {
    const cid = generateId('cus');
    const cust = {
      id: cid,
      shopId: shop.id,
      name: `Scale Customer ${i + 1}`,
      phone: `+1-555-${String(100 + Math.floor(i / 100)).padStart(3, '0')}-${String(i % 10000).padStart(4, '0')}`,
      email: `scale${i + 1}@bench.local`,
      notes: '',
      addresses: [
        {
          id: generateId('adr'),
          label: 'Primary',
          line1: `${10 + i} Market St`,
          city: 'Seattle',
          state: 'WA',
          postalCode: '98101',
          country: 'USA',
          isDefault: true,
        },
      ],
      createdBy: sales.id,
      createdAt: now,
      updatedAt: now,
    };
    state.customers.push(cust);
    shopCustomers.push(cust);
  }

  const shopVariants = state.skuVariants.filter((v) => v.shopId === shop.id && v.isActive);
  const existingOrders = state.orders.filter((o) => o.shopId === shop.id).length;
  for (let i = existingOrders; i < targetOrders; i++) {
    const oid = generateId('ord');
    const cust = shopCustomers[i % shopCustomers.length];
    const variant = shopVariants[i % shopVariants.length];
    const qty = 1 + (i % 3);
    const sub = roundMoney(variant.sellingPrice * qty);
    const tax = roundMoney(sub * (shop.taxRatePercent / 100));
    const tot = roundMoney(sub + tax);
    const ts = new Date(Date.now() - (i % 60) * 86400 * 1000).toISOString();
    state.orders.push({
      id: oid,
      shopId: shop.id,
      orderNumber: `ORD-PERF-${String(i + 1).padStart(5, '0')}`,
      customerId: cust.id,
      customerName: cust.name,
      customerPhone: cust.phone,
      deliveryAddress: cust.addresses[0],
      status: i % 3 === 0 ? 'delivered' : i % 3 === 1 ? 'confirmed' : 'dispatched',
      subtotal: sub,
      discountType: 'none',
      discountValue: 0,
      discountAmount: 0,
      taxRatePercent: shop.taxRatePercent,
      taxAmount: tax,
      totalAmount: tot,
      currency: shop.currency,
      locale: shop.locale,
      notes: '',
      assignedSalesId: sales.id,
      assignedSalesName: sales.name,
      statusHistory: [{ status: 'confirmed', note: 'Seeded', actorId: sales.id, actorName: sales.name, timestamp: ts }],
      createdAt: ts,
      updatedAt: ts,
    });
    state.orderItems.push({
      id: generateId('oit'),
      shopId: shop.id,
      orderId: oid,
      productId: variant.productId,
      variantId: variant.id,
      productName: 'Benchmark Item',
      sku: variant.sku,
      variantLabel: 'Standard · Black',
      unitPrice: variant.sellingPrice,
      quantity: qty,
      lineTotal: sub,
      pickedQuantity: qty,
      createdAt: ts,
    });
  }

  db.resetForTest(state);
  return {
    products: state.products.filter((p) => p.shopId === shop.id).length,
    customers: state.customers.filter((c) => c.shopId === shop.id).length,
    orders: state.orders.filter((o) => o.shopId === shop.id).length,
    dbSizeKb: Math.round(fs.statSync(process.env.OMS_DB_PATH!).size / 1024),
  };
}

async function runBench() {
  db.setPath(process.env.OMS_DB_PATH!);
  const app = createExpressApp();
  let server!: ReturnType<express.Express['listen']>;
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${addr.port}/api/v1`;

  const loginRes = await fetch(`${base}/auth/demo-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: 'owner' }),
  });
  const token = ((await loginRes.json()) as any).data.accessToken as string;

  const measure = async (label: string, route: string, iterations = 15) => {
    const times: number[] = [];
    for (let i = 0; i < iterations; i++) {
      const t0 = performance.now();
      const res = await fetch(`${base}${route}`, { headers: { Authorization: `Bearer ${token}` } });
      await res.text();
      if (res.status !== 200) throw new Error(`${label} returned ${res.status}`);
      times.push(performance.now() - t0);
    }
    return { label, p50Ms: percentile(times, 50), p95Ms: percentile(times, 95), maxMs: percentile(times, 100) };
  };

  try {
    const results: unknown[] = [];
    for (const tier of [100, 500, 1000]) {
      const counts = seedScaleDataset(tier, tier, tier);
      const metrics = [
        await measure('GET /dashboard?range=30d', '/dashboard?range=30d'),
        await measure('GET /products?page=1&limit=25', '/products?page=1&limit=25'),
        await measure('GET /products?search=PERF-SKU-000', '/products?search=PERF-SKU-000'),
        await measure('GET /customers', '/customers'),
        await measure('GET /orders?page=1&limit=50', '/orders?page=1&limit=50'),
        await measure('GET /reports/daily-sales?range=90d', '/reports/daily-sales?range=90d'),
      ];
      // Measure one real write transaction (order create + confirm)
      const custRes = await fetch(`${base}/customers`, { headers: { Authorization: `Bearer ${token}` } });
      const custId = ((await custRes.json()) as any).data[0].id;
      const prodRes = await fetch(`${base}/products?limit=1`, { headers: { Authorization: `Bearer ${token}` } });
      const varId = ((await prodRes.json()) as any).data.items[0].variants[0].id;
      const writeTimes: number[] = [];
      for (let i = 0; i < 5; i++) {
        const t0 = performance.now();
        const wr = await fetch(`${base}/orders`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ customerId: custId, items: [{ variantId: varId, quantity: 1 }], confirmImmediately: true }),
        });
        await wr.text();
        if (wr.status !== 201) throw new Error(`Write order returned ${wr.status}`);
        writeTimes.push(performance.now() - t0);
      }
      const mem = process.memoryUsage();
      results.push({
        tier,
        counts,
        metrics,
        writeOrderConfirm: { p50Ms: percentile(writeTimes, 50), p95Ms: percentile(writeTimes, 95), maxMs: percentile(writeTimes, 100) },
        memoryMb: { rss: Math.round(mem.rss / 1048576), heapUsed: Math.round(mem.heapUsed / 1048576) },
      });
    }
    console.log(JSON.stringify(results, null, 2));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runBench().catch((err) => {
  console.error(err);
  process.exit(1);
});
