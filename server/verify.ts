import type { VerificationCheck, VerificationReport } from '../shared/types.ts';
import type { DatabaseState } from './db.ts';

export function verifyDatabaseIntegrity(state: DatabaseState, shopIdFilter?: string): VerificationReport {
  const shopIds = new Set(state.shops.map((s) => s.id));
  const productMap = new Map(state.products.map((p) => [p.id, p]));
  const variantMap = new Map(state.skuVariants.map((v) => [v.id, v]));
  const customerMap = new Map(state.customers.map((c) => [c.id, c]));
  const orderMap = new Map(state.orders.map((o) => [o.id, o]));
  const returnMap = new Map(state.returns.map((r) => [r.id, r]));

  const scoped = <T extends { shopId: string }>(arr: T[]): T[] =>
    shopIdFilter ? arr.filter((x) => x.shopId === shopIdFilter) : arr;

  const products = scoped(state.products);
  const variants = scoped(state.skuVariants);
  const customers = scoped(state.customers);
  const orders = scoped(state.orders);
  const orderItems = scoped(state.orderItems);
  const movements = scoped(state.stockMovements);
  const reservations = scoped(state.stockReservations);
  const deliveries = scoped(state.deliveries);
  const returns = scoped(state.returns);
  const refunds = scoped(state.refunds);
  const tasks = scoped(state.pickPackTasks);
  const notifications = scoped(state.notifications);
  const auditLogs = scoped(state.auditLogs);
  const templates = scoped(state.repeatOrderTemplates);
  const categories = scoped(state.categories);
  const subcategories = scoped(state.subcategories);
  const users = scoped(state.users);

  const checks: VerificationCheck[] = [];

  // 1. Every product belongs to an existing shop
  const orphanProducts = products.filter((p) => !shopIds.has(p.shopId));
  checks.push({
    name: 'Products belong to valid shops',
    passed: orphanProducts.length === 0,
    checkedCount: products.length,
    issueCount: orphanProducts.length,
    details: orphanProducts.length ? `${orphanProducts.length} orphan product(s)` : undefined,
  });

  // 2. Every SKU belongs to a valid product
  const orphanVariants = variants.filter((v) => {
    const p = productMap.get(v.productId);
    return !p || p.shopId !== v.shopId;
  });
  checks.push({
    name: 'SKU variants reference valid products in same shop',
    passed: orphanVariants.length === 0,
    checkedCount: variants.length,
    issueCount: orphanVariants.length,
  });

  // 3. Every order belongs to an existing customer
  const orphanOrders = orders.filter((o) => {
    const c = customerMap.get(o.customerId);
    return !c || c.shopId !== o.shopId;
  });
  checks.push({
    name: 'Orders reference valid customers in same shop',
    passed: orphanOrders.length === 0,
    checkedCount: orders.length,
    issueCount: orphanOrders.length,
  });

  // 4. Every order item references an existing SKU & order
  const orphanItems = orderItems.filter((i) => {
    const v = variantMap.get(i.variantId);
    const o = orderMap.get(i.orderId);
    return !v || !o || v.shopId !== i.shopId || o.shopId !== i.shopId;
  });
  checks.push({
    name: 'Order items reference valid SKUs and orders',
    passed: orphanItems.length === 0,
    checkedCount: orderItems.length,
    issueCount: orphanItems.length,
  });

  // 5. Every stock movement references a valid SKU
  const orphanMovements = movements.filter((m) => {
    const v = variantMap.get(m.variantId);
    return !v || v.shopId !== m.shopId;
  });
  checks.push({
    name: 'Stock movements reference valid SKUs',
    passed: orphanMovements.length === 0,
    checkedCount: movements.length,
    issueCount: orphanMovements.length,
  });

  // 6. Every reservation references an existing order
  const orphanReservations = reservations.filter((r) => {
    const o = orderMap.get(r.orderId);
    return !o || o.shopId !== r.shopId;
  });
  checks.push({
    name: 'Stock reservations reference valid orders',
    passed: orphanReservations.length === 0,
    checkedCount: reservations.length,
    issueCount: orphanReservations.length,
  });

  // 7. Every delivery references an existing order
  const orphanDeliveries = deliveries.filter((d) => {
    const o = orderMap.get(d.orderId);
    return !o || o.shopId !== d.shopId;
  });
  checks.push({
    name: 'Deliveries reference valid orders',
    passed: orphanDeliveries.length === 0,
    checkedCount: deliveries.length,
    issueCount: orphanDeliveries.length,
  });

  // 8. Every return references an eligible order
  const badReturns = returns.filter((r) => {
    const o = orderMap.get(r.orderId);
    return !o || o.shopId !== r.shopId || !['delivered', 'returned'].includes(o.status);
  });
  checks.push({
    name: 'Returns reference eligible delivered/returned orders',
    passed: badReturns.length === 0,
    checkedCount: returns.length,
    issueCount: badReturns.length,
  });

  // 9. Every refund references a valid return (and no duplicate refunds per return)
  const refundByReturn = new Set<string>();
  let badRefundCount = 0;
  for (const f of refunds) {
    const r = returnMap.get(f.returnId);
    if (!r || r.shopId !== f.shopId || refundByReturn.has(f.returnId)) {
      badRefundCount += 1;
    }
    refundByReturn.add(f.returnId);
  }
  checks.push({
    name: 'Refunds reference valid returns with no duplicates',
    passed: badRefundCount === 0,
    checkedCount: refunds.length,
    issueCount: badRefundCount,
  });

  // 10. No SKU has negative physical or reserved stock, or reserved > physical
  const invalidStock = variants.filter(
    (v) => v.physicalStock < 0 || v.reservedStock < 0 || v.reservedStock > v.physicalStock
  );
  checks.push({
    name: 'No negative stock or over-reserved SKUs',
    passed: invalidStock.length === 0,
    checkedCount: variants.length,
    issueCount: invalidStock.length,
    details: invalidStock.length ? invalidStock.map((v) => v.sku).slice(0, 5).join(', ') : undefined,
  });

  // 11. No duplicate order numbers within a shop
  const orderKeys = new Set<string>();
  let dupOrders = 0;
  for (const o of orders) {
    const k = `${o.shopId}:${o.orderNumber}`;
    if (orderKeys.has(k)) dupOrders += 1;
    orderKeys.add(k);
  }
  checks.push({
    name: 'No duplicate order numbers within each shop',
    passed: dupOrders === 0,
    checkedCount: orders.length,
    issueCount: dupOrders,
  });

  // 12. No duplicate SKU codes within a shop
  const skuKeys = new Set<string>();
  let dupSkus = 0;
  for (const v of variants) {
    const k = `${v.shopId}:${v.sku.toUpperCase()}`;
    if (skuKeys.has(k)) dupSkus += 1;
    skuKeys.add(k);
  }
  checks.push({
    name: 'No duplicate SKU codes within each shop',
    passed: dupSkus === 0,
    checkedCount: variants.length,
    issueCount: dupSkus,
  });

  // 13. Inventory quantities reconcile with latest stock ledger snapshot per variant
  const latestByVariant = new Map<string, (typeof movements)[number]>();
  for (const m of movements) {
    const existing = latestByVariant.get(m.variantId);
    if (!existing || m.createdAt > existing.createdAt) {
      latestByVariant.set(m.variantId, m);
    }
  }
  let reconcileIssues = 0;
  const mismatchSkus: string[] = [];
  for (const v of variants) {
    const latest = latestByVariant.get(v.id);
    if (!latest) continue;
    if (latest.newStock !== v.physicalStock || latest.newReserved !== v.reservedStock) {
      reconcileIssues += 1;
      if (mismatchSkus.length < 5) mismatchSkus.push(v.sku);
    }
  }
  checks.push({
    name: 'Inventory quantities reconcile with stock ledger',
    passed: reconcileIssues === 0,
    checkedCount: variants.length,
    issueCount: reconcileIssues,
    details: mismatchSkus.length ? `Mismatch: ${mismatchSkus.join(', ')}` : undefined,
  });

  const addresses = customers.reduce((s, c) => s + c.addresses.length, 0);
  const lowStockVariants = variants.filter((v) => v.isActive && v.physicalStock - v.reservedStock <= v.reorderLevel).length;
  const outOfStockVariants = variants.filter((v) => v.isActive && v.physicalStock - v.reservedStock === 0).length;

  return {
    ok: checks.every((c) => c.passed),
    environment: state.seedMeta?.environment || process.env.NODE_ENV || 'development',
    seedBatchId: state.seedMeta?.seedBatchId || null,
    checkedAt: new Date().toISOString(),
    counts: {
      shops: shopIdFilter ? 1 : state.shops.length,
      users: users.length,
      categories: categories.length,
      subcategories: subcategories.length,
      products: products.length,
      variants: variants.length,
      customers: customers.length,
      addresses,
      orders: orders.length,
      orderItems: orderItems.length,
      stockMovements: movements.length,
      stockReservations: reservations.length,
      pickPackTasks: tasks.length,
      deliveries: deliveries.length,
      returns: returns.length,
      refunds: refunds.length,
      notifications: notifications.length,
      auditLogs: auditLogs.length,
      repeatOrderTemplates: templates.length,
      lowStockVariants,
      outOfStockVariants,
    },
    checks,
  };
}

export function formatVerificationReport(report: VerificationReport): string {
  const lines: string[] = [
    '==================================================',
    'VyaparMitra Database Integrity Verification Report',
    '==================================================',
    `Status:       ${report.ok ? 'PASS' : 'FAIL'}`,
    `Environment:  ${report.environment}`,
    `Seed Batch:   ${report.seedBatchId || 'none'}`,
    `Checked At:   ${report.checkedAt}`,
    '',
    'Collection Counts:',
    `  Shops: ${report.counts.shops} | Users: ${report.counts.users}`,
    `  Categories: ${report.counts.categories} | Subcategories: ${report.counts.subcategories}`,
    `  Products: ${report.counts.products} | SKU Variants: ${report.counts.variants}`,
    `  Low-stock SKUs: ${report.counts.lowStockVariants} | Out-of-stock SKUs: ${report.counts.outOfStockVariants}`,
    `  Customers: ${report.counts.customers} | Addresses: ${report.counts.addresses}`,
    `  Orders: ${report.counts.orders} | Order Items: ${report.counts.orderItems}`,
    `  Stock Movements: ${report.counts.stockMovements} | Reservations: ${report.counts.stockReservations}`,
    `  Pick/Pack Tasks: ${report.counts.pickPackTasks} | Deliveries: ${report.counts.deliveries}`,
    `  Returns: ${report.counts.returns} | Refunds: ${report.counts.refunds}`,
    `  Notifications: ${report.counts.notifications} | Audit Logs: ${report.counts.auditLogs}`,
    `  Repeat Templates: ${report.counts.repeatOrderTemplates}`,
    '',
    'Integrity Checks:',
  ];
  for (const c of report.checks) {
    lines.push(
      `  [${c.passed ? 'PASS' : 'FAIL'}] ${c.name} (${c.checkedCount} checked, ${c.issueCount} issues)${c.details ? ` - ${c.details}` : ''}`
    );
  }
  return lines.join('\n');
}
