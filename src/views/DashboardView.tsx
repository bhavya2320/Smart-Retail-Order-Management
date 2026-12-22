import { useCallback, useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Plus } from 'lucide-react';
import type { DashboardResponse } from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import {
  apiRequest,
  formatCompactMoney,
  formatDate,
  formatDateTime,
  formatMoney,
  formatNumber,
  humanizeLabel,
} from '../lib/api.ts';
import { btnPrimary, btnSecondary, ErrorBanner, PageHeader, StatusText, TableSkeleton } from '../components/ui.tsx';
import type { NavKey } from '../components/AppShell.tsx';

export function DashboardView({
  onNavigate,
  onOpenOrder,
  onQuickCreateOrder,
}: {
  onNavigate: (key: NavKey) => void;
  onOpenOrder: (orderId: string) => void;
  onQuickCreateOrder: () => void;
}) {
  const { user, shop, syncVersion, theme } = useAuth();
  const [range, setRange] = useState<'7d' | '30d' | '90d' | 'all'>('30d');
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setError('');
      const res = await apiRequest<DashboardResponse>(`/dashboard?range=${range}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard metrics.');
    } finally {
      setLoading(false);
    }
  }, [range]);

  useEffect(() => {
    void load();
  }, [load, syncVersion]);

  const currency = shop?.currency || 'INR';
  const locale = shop?.locale || 'en-IN';
  const dateFormat = shop?.dateFormat || 'DD/MM/YYYY';
  const timezone = shop?.timezone || 'Asia/Kolkata';
  const strokeColor = theme === 'dark' ? '#818CF8' : '#3730A3';
  const gridColor = theme === 'dark' ? '#292E37' : '#E9EBEF';
  const tickColor = theme === 'dark' ? '#A0A6B1' : '#626A76';

  const kpiCards = data
    ? [
        {
          label: 'Today / Weekly',
          value: formatMoney(data.kpis.todaySales, currency, locale),
          sub: `${formatMoney(data.kpis.weeklySales, currency, locale)} · 7d`,
        },
        {
          label: 'Monthly revenue',
          value: formatMoney(data.kpis.monthlySales, currency, locale),
          sub: `Avg order ${formatMoney(data.kpis.averageOrderValue, currency, locale)}`,
        },
        {
          label: 'Orders',
          value: formatNumber(data.kpis.totalOrders, locale),
          sub: `${formatNumber(data.kpis.pendingOrders, locale)} awaiting action`,
        },
        {
          label: 'In fulfillment',
          value: formatNumber(data.kpis.packingOrders + data.kpis.dispatchedOrders, locale),
          sub: `${formatNumber(data.kpis.packingOrders, locale)} packing · ${formatNumber(data.kpis.dispatchedOrders, locale)} in transit`,
        },
        {
          label: 'Delivered',
          value: formatNumber(data.kpis.deliveredOrders, locale),
          sub: `${data.kpis.fulfillmentRate}% completion`,
        },
        {
          label: 'Low stock',
          value: formatNumber(data.kpis.lowStockCount, locale),
          sub: `${formatNumber(data.kpis.returnsCount, locale)} returns · ${formatMoney(data.kpis.refundTotal, currency, locale)}`,
        },
      ]
    : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Overview"
        subtitle={shop?.name ? `${shop.name} sales, orders, and inventory summary.` : 'Sales, orders, and inventory summary.'}
        actions={
          <>
            <div className="flex items-center gap-1 p-1 bg-surface-muted rounded-md">
              {(
                [
                  ['7d', '7d'],
                  ['30d', '30d'],
                  ['90d', '90d'],
                  ['all', 'All'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setRange(key)}
                  className={`px-2.5 py-1 text-[12.5px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    range === key ? 'bg-surface text-ink shadow-xs' : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {(user?.role === 'owner' || user?.role === 'sales') && (
              <button onClick={onQuickCreateOrder} className={btnPrimary}>
                <Plus className="w-4 h-4" />
                New order
              </button>
            )}
          </>
        }
      />

      {error && <ErrorBanner message={error} onRetry={load} />}

      {loading && !data ? (
        <TableSkeleton rows={6} />
      ) : data ? (
        <>
          {/* Compact single-elevation KPI strip: 2 columns on small screens when there are more than 2 cards */}
          <section
            className={`grid auto-rows-fr gap-px bg-line border border-line rounded-lg overflow-hidden ${
              kpiCards.length > 2 ? 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-6' : 'grid-cols-1 sm:grid-cols-2'
            }`}
          >
            {kpiCards.map((card) => (
              <div
                key={card.label}
                className="bg-surface px-3 py-2.5 sm:px-3.5 min-w-0 flex flex-col justify-between gap-1"
              >
                <p className="text-[11.5px] text-ink-secondary leading-tight">{card.label}</p>
                <p className="text-[15.5px] sm:text-[17.5px] font-semibold font-mono tabular-nums text-ink leading-tight whitespace-nowrap">
                  {card.value}
                </p>
                <p className="text-[10.5px] sm:text-[11px] text-ink-secondary tabular-nums leading-snug">
                  {card.sub}
                </p>
              </div>
            ))}
          </section>

          {/* Chart & Order Status Distribution */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            <div className="lg:col-span-8 border border-line rounded-lg bg-surface p-5 flex flex-col">
              <div className="flex items-center justify-between gap-4 mb-4">
                <div>
                  <h2 className="text-[15px] font-semibold text-ink">Sales volume</h2>
                  <p className="text-[12.5px] text-ink-secondary">
                    Non-cancelled orders in the selected period
                  </p>
                </div>
                <span className="font-mono text-[13px] tabular-nums text-ink-secondary">
                  {formatMoney(data.kpis.periodSales, currency, locale)}
                </span>
              </div>
              <div className="h-[260px] w-full">
                {data.salesChart.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-[13px] text-ink-secondary">
                    No sales recorded in this period yet.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={data.salesChart} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id="salesAreaGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor={strokeColor} stopOpacity={0.18} />
                          <stop offset="95%" stopColor={strokeColor} stopOpacity={0.0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke={gridColor} strokeDasharray="3 3" vertical={false} />
                      <XAxis
                        dataKey="date"
                        tick={{ fontSize: 11, fill: tickColor }}
                        tickFormatter={(d) => String(d).slice(5)}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        tick={{ fontSize: 11, fill: tickColor }}
                        tickFormatter={(v) => formatCompactMoney(Number(v), currency, locale)}
                        axisLine={false}
                        tickLine={false}
                        width={68}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: theme === 'dark' ? '#181B21' : '#FFFFFF',
                          borderColor: gridColor,
                          borderRadius: 6,
                          fontSize: 12.5,
                          color: theme === 'dark' ? '#F5F6F8' : '#17191D',
                        }}
                        formatter={(val) => [formatMoney(Number(val), currency, locale), 'Sales']}
                      />
                      <Area
                        type="monotone"
                        dataKey="sales"
                        stroke={strokeColor}
                        strokeWidth={2}
                        fill="url(#salesAreaGrad)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            <div className="lg:col-span-4 border border-line rounded-lg bg-surface p-5 flex flex-col">
              <div className="mb-4">
                <h2 className="text-[15px] font-semibold text-ink">Order distribution</h2>
                <p className="text-[12.5px] text-ink-secondary">Orders grouped by live workflow stage</p>
              </div>
              <div className="space-y-3 flex-1">
                {data.statusDistribution.length === 0 ? (
                  <p className="text-[13px] text-ink-secondary">No orders in selected range.</p>
                ) : (
                  data.statusDistribution.map((row) => {
                    const pct =
                      data.kpis.totalOrders > 0 ? Math.round((row.count / data.kpis.totalOrders) * 100) : 0;
                    return (
                      <div key={row.status} className="space-y-1">
                        <div className="flex items-center justify-between text-[13px]">
                          <span className="text-ink">{row.label}</span>
                          <span className="font-mono text-[12px] tabular-nums text-ink-secondary">
                            {row.count} · {pct}%
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-surface-muted rounded-full overflow-hidden">
                          <div
                            className="h-full bg-accent rounded-full transition-all duration-300"
                            style={{ width: `${Math.max(4, pct)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </section>

          {/* Recent Orders & Low Stock / Stock Ledger */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 border border-line rounded-lg bg-surface overflow-hidden">
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-line">
                <h2 className="text-[15px] font-semibold text-ink">Recent orders</h2>
                <button
                  onClick={() => onNavigate('orders')}
                  className="inline-flex items-center gap-1 text-[12.5px] font-medium text-accent hover:text-accent-hover cursor-pointer"
                >
                  View all <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="hidden lg:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-line text-[12px] text-ink-secondary font-medium">
                      <th className="py-2.5 px-5">Order</th>
                      <th className="py-2.5 px-3">Customer</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-5 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line text-[13.5px]">
                    {data.recentOrders.map((order) => (
                      <tr
                        key={order.id}
                        onClick={() => onOpenOrder(order.id)}
                        className="hover:bg-surface-muted/60 transition-colors cursor-pointer h-[44px]"
                      >
                        <td className="px-5 font-mono text-[13px] font-medium text-ink whitespace-nowrap">
                          {order.orderNumber}
                        </td>
                        <td className="px-3 text-ink truncate max-w-[160px]">{order.customerName}</td>
                        <td className="px-3">
                          <StatusText status={order.status} />
                        </td>
                        <td className="px-3 text-[12.5px] text-ink-secondary whitespace-nowrap">
                          {formatDate(order.createdAt, dateFormat, timezone)}
                        </td>
                        <td className="px-5 text-right font-mono tabular-nums text-ink whitespace-nowrap">
                          {formatMoney(order.totalAmount, order.currency || currency, order.locale || locale)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="lg:hidden divide-y divide-line">
                {data.recentOrders.map((order) => (
                  <button
                    key={order.id}
                    type="button"
                    onClick={() => onOpenOrder(order.id)}
                    className="w-full text-left px-4 py-3 space-y-1 hover:bg-surface-muted/60 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <p className="font-mono text-[12.5px] font-medium text-ink truncate">{order.orderNumber}</p>
                      <StatusText status={order.status} className="text-[12px]" />
                    </div>
                    <div className="flex items-center justify-between gap-3 text-[12px] text-ink-secondary">
                      <span className="truncate">
                        {order.customerName} · {formatDate(order.createdAt, dateFormat, timezone)}
                      </span>
                      <span className="font-mono tabular-nums text-ink shrink-0">
                        {formatMoney(order.totalAmount, order.currency || currency, order.locale || locale)}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="lg:col-span-5 space-y-6">
              <div className="border border-line rounded-lg bg-surface overflow-hidden">
                <div className="flex items-center justify-between px-5 py-3.5 border-b border-line">
                  <h2 className="text-[15px] font-semibold text-ink">Low-stock alerts</h2>
                  <button
                    onClick={() => onNavigate('inventory')}
                    className={`${btnSecondary} py-1 px-2.5 min-h-[30px] text-[12px]`}
                  >
                    Manage stock
                  </button>
                </div>
                {data.lowStockAlerts.length === 0 ? (
                  <p className="px-5 py-6 text-[13px] text-ink-secondary">
                    All active SKUs are above their reorder levels.
                  </p>
                ) : (
                  <ul className="divide-y divide-line">
                    {data.lowStockAlerts.slice(0, 5).map((item) => (
                      <li key={item.variantId} className="px-5 py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-[13.5px] font-medium text-ink truncate">{item.productName}</p>
                          <p className="text-[12px] font-mono text-ink-secondary">
                            {item.sku} · Reorder at {item.reorderLevel}
                          </p>
                        </div>
                        <span className="font-mono text-[13px] font-semibold tabular-nums text-red-700 dark:text-red-400 whitespace-nowrap">
                          {item.availableStock} avail
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="border border-line rounded-lg bg-surface overflow-hidden">
                <div className="flex items-center justify-between px-5 py-3.5 border-b border-line">
                  <h2 className="text-[15px] font-semibold text-ink">Recent stock changes</h2>
                  <button
                    onClick={() => onNavigate('inventory')}
                    className="text-[12.5px] font-medium text-accent hover:text-accent-hover cursor-pointer"
                  >
                    Open ledger
                  </button>
                </div>
                <ul className="divide-y divide-line">
                  {data.recentMovements.slice(0, 5).map((m) => (
                    <li key={m.id} className="px-5 py-2.5 flex items-center justify-between gap-3 text-[13px]">
                      <div className="min-w-0">
                        <p className="text-ink truncate">
                          <span className="font-mono text-[12px]">{m.sku}</span> · {humanizeLabel(m.movementType)}
                        </p>
                        <p className="text-[11.5px] text-ink-secondary truncate">
                          {formatDateTime(m.createdAt, dateFormat, timezone)} · {m.createdByName}
                        </p>
                      </div>
                      <span className="font-mono text-[12.5px] tabular-nums text-ink shrink-0">
                        {m.quantity > 0 ? `+${m.quantity}` : m.quantity}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
