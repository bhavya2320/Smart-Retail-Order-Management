import { Router, type NextFunction, type Response } from 'express';
import { authenticate, requireRoles, type AuthenticatedRequest } from '../auth.ts';
import { db, escapeCsvCell, HttpError, roundMoney } from '../db.ts';
import type { DashboardResponse } from '../../shared/types.ts';

function getRangeStart(range: string): number {
  const now = Date.now();
  if (range === '7d') return now - 7 * 86400 * 1000;
  if (range === '90d') return now - 90 * 86400 * 1000;
  if (range === 'all') return 0;
  return now - 30 * 86400 * 1000;
}

const VALID_RANGES = new Set(['7d', '30d', '90d', 'all']);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseReportWindow(query: Record<string, unknown>): { startMs: number; endMs: number } {
  const fromStr = typeof query.from === 'string' && query.from.trim() ? query.from.trim() : undefined;
  const toStr = typeof query.to === 'string' && query.to.trim() ? query.to.trim() : undefined;
  if (fromStr || toStr) {
    if (fromStr && (!ISO_DATE_RE.test(fromStr) || Number.isNaN(Date.parse(`${fromStr}T00:00:00.000Z`)))) {
      throw new HttpError(400, 'INVALID_DATE_RANGE', 'Invalid "from" date. Use YYYY-MM-DD format.');
    }
    if (toStr && (!ISO_DATE_RE.test(toStr) || Number.isNaN(Date.parse(`${toStr}T23:59:59.999Z`)))) {
      throw new HttpError(400, 'INVALID_DATE_RANGE', 'Invalid "to" date. Use YYYY-MM-DD format.');
    }
    const startMs = fromStr ? Date.parse(`${fromStr}T00:00:00.000Z`) : 0;
    const endMs = toStr ? Date.parse(`${toStr}T23:59:59.999Z`) : Date.now() + 86400 * 1000;
    if (startMs > endMs) {
      throw new HttpError(400, 'INVALID_DATE_RANGE', '"from" date must be earlier than or equal to "to" date.');
    }
    return { startMs, endMs };
  }
  const range = typeof query.range === 'string' && query.range.trim() ? query.range.trim() : '30d';
  if (!VALID_RANGES.has(range)) {
    throw new HttpError(400, 'INVALID_DATE_RANGE', 'Range must be one of: 7d, 30d, 90d, all.');
  }
  return { startMs: getRangeStart(range), endMs: Date.now() + 86400 * 1000 };
}

export const dashboardRouter = Router();
dashboardRouter.use(authenticate);

dashboardRouter.get('/', (req: AuthenticatedRequest, res: Response) => {
  const shopId = req.auth!.shopId;
  const range = String(req.query.range || '30d');
  const startMs = getRangeStart(range);
  const todayStr = new Date().toISOString().slice(0, 10);

  const data = db.read<DashboardResponse>((state) => {
    const allOrders = state.orders.filter((o) => o.shopId === shopId);
    const filteredOrders = allOrders.filter((o) => new Date(o.createdAt).getTime() >= startMs);
    const nonCancelled = filteredOrders.filter((o) => o.status !== 'cancelled');

    const todaySales = roundMoney(
      allOrders
        .filter((o) => o.status !== 'cancelled' && o.createdAt.slice(0, 10) === todayStr)
        .reduce((s, o) => s + o.totalAmount, 0)
    );
    const weekAgoMs = Date.now() - 7 * 86400 * 1000;
    const monthAgoMs = Date.now() - 30 * 86400 * 1000;
    const weeklySales = roundMoney(
      allOrders
        .filter((o) => o.status !== 'cancelled' && new Date(o.createdAt).getTime() >= weekAgoMs)
        .reduce((s, o) => s + o.totalAmount, 0)
    );
    const monthlySales = roundMoney(
      allOrders
        .filter((o) => o.status !== 'cancelled' && new Date(o.createdAt).getTime() >= monthAgoMs)
        .reduce((s, o) => s + o.totalAmount, 0)
    );
    const periodSales = roundMoney(nonCancelled.reduce((s, o) => s + o.totalAmount, 0));
    const averageOrderValue = nonCancelled.length > 0 ? roundMoney(periodSales / nonCancelled.length) : 0;
    const refundTotal = roundMoney(
      state.refunds
        .filter((f) => f.shopId === shopId && new Date(f.processedAt).getTime() >= startMs)
        .reduce((s, f) => s + f.amount, 0)
    );

    const pendingOrders = allOrders.filter((o) => ['draft', 'pending_confirmation', 'confirmed'].includes(o.status)).length;
    const packingOrders = allOrders.filter((o) => ['picking', 'packed'].includes(o.status)).length;
    const dispatchedOrders = allOrders.filter((o) => ['dispatched', 'out_for_delivery'].includes(o.status)).length;
    const deliveredOrders = allOrders.filter((o) => o.status === 'delivered').length;
    const returnsCount = state.returns.filter((r) => r.shopId === shopId && r.status !== 'rejected').length;

    const productMap = new Map(state.products.filter((p) => p.shopId === shopId).map((p) => [p.id, p]));
    const lowStockAlerts = state.skuVariants
      .filter((v) => v.shopId === shopId && v.isActive && v.physicalStock - v.reservedStock <= v.reorderLevel)
      .map((v) => ({
        variantId: v.id,
        productId: v.productId,
        productName: productMap.get(v.productId)?.name || v.sku,
        sku: v.sku,
        availableStock: Math.max(0, v.physicalStock - v.reservedStock),
        physicalStock: v.physicalStock,
        reservedStock: v.reservedStock,
        reorderLevel: v.reorderLevel,
      }))
      .sort((a, b) => a.availableStock - b.availableStock);

    const eligibleForFulfillment = allOrders.filter((o) => !['draft', 'pending_confirmation', 'cancelled'].includes(o.status)).length;
    const fulfilledTotal = allOrders.filter((o) => ['delivered', 'returned'].includes(o.status)).length;
    const fulfillmentRate = eligibleForFulfillment > 0 ? Math.round((fulfilledTotal / eligibleForFulfillment) * 100) : 0;

    // Sales chart grouped by date from real database records
    const byDate = new Map<string, { sales: number; orders: number }>();
    for (const order of nonCancelled) {
      const dateKey = order.createdAt.slice(0, 10);
      const curr = byDate.get(dateKey) || { sales: 0, orders: 0 };
      curr.sales = roundMoney(curr.sales + order.totalAmount);
      curr.orders += 1;
      byDate.set(dateKey, curr);
    }
    const salesChart = Array.from(byDate.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, vals]) => ({ date, sales: vals.sales, orders: vals.orders }));

    const labels: Record<string, string> = {
      draft: 'Draft',
      pending_confirmation: 'Pending',
      confirmed: 'Confirmed',
      picking: 'Picking',
      packed: 'Packed',
      dispatched: 'Dispatched',
      out_for_delivery: 'Out for delivery',
      delivered: 'Delivered',
      returned: 'Returned',
      cancelled: 'Cancelled',
    };
    const countByStatus = new Map<string, number>();
    for (const o of filteredOrders) {
      countByStatus.set(o.status, (countByStatus.get(o.status) || 0) + 1);
    }
    const statusDistribution = Object.keys(labels)
      .map((key) => ({ status: key, label: labels[key], count: countByStatus.get(key) || 0 }))
      .filter((s) => s.count > 0);

    const recentOrders = [...allOrders].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 8);
    const recentMovements = state.stockMovements.filter((m) => m.shopId === shopId).slice(0, 8);

    const shop = state.shops.find((s) => s.id === shopId);
    return {
      range,
      currency: shop?.currency || 'INR',
      kpis: {
        todaySales,
        weeklySales,
        monthlySales,
        periodSales,
        averageOrderValue,
        totalOrders: filteredOrders.length,
        pendingOrders,
        packingOrders,
        dispatchedOrders,
        deliveredOrders,
        returnsCount,
        refundTotal,
        lowStockCount: lowStockAlerts.length,
        totalCustomers: state.customers.filter((c) => c.shopId === shopId).length,
        fulfillmentRate,
      },
      salesChart,
      statusDistribution,
      recentOrders,
      recentMovements,
      lowStockAlerts,
    };
  });

  res.json({ success: true, data });
});

export const reportsRouter = Router();
reportsRouter.use(authenticate, requireRoles('owner', 'sales'));

reportsRouter.get('/:kind', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const shopId = req.auth!.shopId;
    const kind = req.params.kind;
    const format = String(req.query.format || 'json');
    const { startMs, endMs } = parseReportWindow(req.query as Record<string, unknown>);
    const inWindow = (iso: string) => {
      const ms = new Date(iso).getTime();
      return ms >= startMs && ms <= endMs;
    };

    const report = db.read((state) => {
      const orders = state.orders.filter(
        (o) => o.shopId === shopId && o.status !== 'cancelled' && inWindow(o.createdAt)
      );
      if (kind === 'daily-sales') {
        const grouped = new Map<string, { date: string; orders: number; grossSales: number; discounts: number; tax: number; netTotal: number }>();
        for (const o of orders) {
          const date = o.createdAt.slice(0, 10);
          const row = grouped.get(date) || { date, orders: 0, grossSales: 0, discounts: 0, tax: 0, netTotal: 0 };
          row.orders += 1;
          row.grossSales = roundMoney(row.grossSales + o.subtotal);
          row.discounts = roundMoney(row.discounts + o.discountAmount);
          row.tax = roundMoney(row.tax + o.taxAmount);
          row.netTotal = roundMoney(row.netTotal + o.totalAmount);
          grouped.set(date, row);
        }
        return {
          title: 'Daily Sales Report',
          columns: ['date', 'orders', 'grossSales', 'discounts', 'tax', 'netTotal'],
          rows: Array.from(grouped.values()).sort((a, b) => b.date.localeCompare(a.date)),
        };
      }
      if (kind === 'fulfillment') {
        const rows = state.orders
          .filter((o) => o.shopId === shopId && inWindow(o.createdAt))
          .map((o) => {
            const dlv = state.deliveries.find((d) => d.orderId === o.id);
            const task = state.pickPackTasks.find((t) => t.orderId === o.id);
            return {
              orderNumber: o.orderNumber,
              customerName: o.customerName,
              status: o.status,
              pickedBy: task?.pickedByName || '-',
              packedBy: task?.packedByName || '-',
              carrier: dlv?.carrier || '-',
              deliveredAt: dlv?.deliveredAt ? dlv.deliveredAt.slice(0, 10) : '-',
              totalAmount: o.totalAmount,
            };
          });
        return {
          title: 'Fulfillment Performance Report',
          columns: ['orderNumber', 'customerName', 'status', 'pickedBy', 'packedBy', 'carrier', 'deliveredAt', 'totalAmount'],
          rows,
        };
      }
      if (kind === 'products') {
        const orderIds = new Set(orders.map((o) => o.id));
        const grouped = new Map<string, { sku: string; productName: string; unitsSold: number; revenue: number; ordersCount: number }>();
        for (const item of state.orderItems) {
          if (item.shopId !== shopId || !orderIds.has(item.orderId)) continue;
          const row = grouped.get(item.sku) || { sku: item.sku, productName: item.productName, unitsSold: 0, revenue: 0, ordersCount: 0 };
          row.unitsSold += item.quantity;
          row.revenue = roundMoney(row.revenue + item.lineTotal);
          row.ordersCount += 1;
          grouped.set(item.sku, row);
        }
        return {
          title: 'Product Performance Report',
          columns: ['sku', 'productName', 'unitsSold', 'revenue', 'ordersCount'],
          rows: Array.from(grouped.values()).sort((a, b) => b.revenue - a.revenue),
        };
      }
      throw new HttpError(404, 'REPORT_NOT_FOUND', `Unknown report type "${kind}".`);
    });

    if (format === 'csv') {
      const header = report.columns.map(escapeCsvCell).join(',');
      const lines = report.rows.map((r) =>
        report.columns.map((c) => escapeCsvCell((r as Record<string, unknown>)[c])).join(',')
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="smart-retail-${kind}.csv"`);
      res.send([header, ...lines].join('\n'));
      return;
    }

    const shopCurrency = db.read((state) => state.shops.find((s) => s.id === shopId)?.currency || 'INR');
    res.json({ success: true, data: { ...report, currency: shopCurrency } });
  } catch (err) {
    next(err);
  }
});

export const notificationsRouter = Router();
notificationsRouter.use(authenticate);

notificationsRouter.get('/', (req: AuthenticatedRequest, res: Response) => {
  const { shopId, id: userId } = req.auth!;
  const data = db.read((state) =>
    state.notifications
      .filter((n) => n.shopId === shopId)
      .slice(0, 60)
      .map((n) => ({ ...n, isRead: n.readBy.includes(userId) }))
  );
  res.json({ success: true, data });
});

notificationsRouter.post('/:id/read', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const { shopId, id: userId } = req.auth!;
    await db.transaction((state) => {
      const item = state.notifications.find((n) => n.id === req.params.id && n.shopId === shopId);
      if (!item) throw new HttpError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found.');
      if (!item.readBy.includes(userId)) item.readBy.push(userId);
    });
    res.json({ success: true, data: { read: true } });
  } catch (err) {
    next(err);
  }
});

notificationsRouter.post('/read-all', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const { shopId, id: userId } = req.auth!;
    await db.transaction((state) => {
      for (const item of state.notifications) {
        if (item.shopId === shopId && !item.readBy.includes(userId)) {
          item.readBy.push(userId);
        }
      }
    });
    res.json({ success: true, data: { updated: true } });
  } catch (err) {
    next(err);
  }
});

export const auditLogsRouter = Router();
auditLogsRouter.use(authenticate, requireRoles('owner'));

auditLogsRouter.get('/', (req: AuthenticatedRequest, res: Response) => {
  const shopId = req.auth!.shopId;
  const search = String(req.query.search || '').trim().toLowerCase();
  const limit = Math.min(200, Math.max(1, Number(req.query.limit || 100)));
  const rows = db.read((state) => {
    let items = state.auditLogs.filter((l) => l.shopId === shopId);
    if (search) {
      items = items.filter(
        (l) =>
          l.action.toLowerCase().includes(search) ||
          l.summary.toLowerCase().includes(search) ||
          l.actorName.toLowerCase().includes(search)
      );
    }
    return items.slice(0, limit);
  });
  res.json({ success: true, data: rows });
});
