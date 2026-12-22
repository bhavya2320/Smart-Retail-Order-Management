import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { RefreshCw, Search, SlidersHorizontal, X } from 'lucide-react';
import type { StockMovement, StockReservation } from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest, formatDateTime, formatMoney, humanizeLabel } from '../lib/api.ts';
import {
  btnPrimary,
  btnSecondary,
  EmptyState,
  ErrorBanner,
  inputClass,
  labelClass,
  PageHeader,
  StatusText,
  TableSkeleton,
} from '../components/ui.tsx';

interface InventoryRow {
  id: string;
  productId: string;
  productName: string;
  category: string;
  sku: string;
  size: string;
  color: string;
  physicalStock: number;
  reservedStock: number;
  availableStock: number;
  reorderLevel: number;
  isLowStock: boolean;
  costPrice: number;
  inventoryValue: number;
}

interface InventoryTotals {
  totalSkus: number;
  totalPhysical: number;
  totalReserved: number;
  totalAvailable: number;
  lowStockCount: number;
  totalCostValue: number;
}

export function InventoryView() {
  const { user, shop, syncVersion, toast } = useAuth();
  const isOwner = user?.role === 'owner';
  const currency = shop?.currency || 'INR';
  const locale = shop?.locale || 'en-IN';
  const dateFormat = shop?.dateFormat || 'DD/MM/YYYY';
  const timezone = shop?.timezone || 'Asia/Kolkata';

  const [tab, setTab] = useState<'stock' | 'ledger' | 'reservations'>('stock');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [movementType, setMovementType] = useState('all');

  const [totals, setTotals] = useState<InventoryTotals | null>(null);
  const [rows, setRows] = useState<InventoryRow[]>([]);
  const [ledger, setLedger] = useState<StockMovement[]>([]);
  const [reservations, setReservations] = useState<StockReservation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [adjustTarget, setAdjustTarget] = useState<InventoryRow | null>(null);
  const [adjType, setAdjType] = useState<'stock_received' | 'manual_adjustment' | 'damaged_goods'>('stock_received');
  const [adjQty, setAdjQty] = useState('10');
  const [adjReason, setAdjReason] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      setError('');
      if (tab === 'stock') {
        const res = await apiRequest<{ totals: InventoryTotals; items: InventoryRow[] }>(
          `/inventory/summary?search=${encodeURIComponent(search)}&filter=${filter}`
        );
        setTotals(res.totals);
        setRows(res.items);
      } else if (tab === 'ledger') {
        const res = await apiRequest<StockMovement[]>(
          `/inventory/ledger?search=${encodeURIComponent(search)}&movementType=${movementType}&limit=150`
        );
        setLedger(res);
      } else {
        const res = await apiRequest<StockReservation[]>('/reservations');
        setReservations(res);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load inventory data.');
    } finally {
      setLoading(false);
    }
  }, [tab, search, filter, movementType]);

  useEffect(() => {
    void load();
  }, [load, syncVersion]);

  const handleAdjust = async (e: FormEvent) => {
    e.preventDefault();
    if (!adjustTarget) return;
    setSaving(true);
    try {
      await apiRequest('/inventory/adjust', {
        method: 'POST',
        body: {
          variantId: adjustTarget.id,
          movementType: adjType,
          quantityDelta: Number(adjQty),
          reason: adjReason.trim(),
        },
      });
      toast('success', 'Inventory updated', `Ledger entry recorded for ${adjustTarget.sku}.`);
      setAdjustTarget(null);
      setAdjQty('10');
      setAdjReason('');
      await load();
    } catch (err) {
      toast('error', 'Adjustment rejected', err instanceof Error ? err.message : 'Could not update stock.');
    } finally {
      setSaving(false);
    }
  };

  const handleRelease = async (id: string) => {
    try {
      await apiRequest(`/reservations/${id}/release`, { method: 'POST' });
      toast('success', 'Reservation released', 'Reserved units returned to available stock.');
      await load();
    } catch (err) {
      toast('error', 'Release failed', err instanceof Error ? err.message : 'Action rejected.');
    }
  };

  const handleSweep = async () => {
    try {
      const res = await apiRequest<{ releasedCount: number }>('/reservations/sweep-expired', { method: 'POST' });
      toast('info', 'Expiry sweep finished', `${res.releasedCount} expired reservation(s) released.`);
      await load();
    } catch (err) {
      toast('error', 'Sweep failed', err instanceof Error ? err.message : 'Error.');
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Inventory"
        subtitle="Track stock on hand, reserved quantities, and movement history."
        actions={
          <div className="flex items-center gap-1 p-1 bg-surface-muted rounded-md overflow-x-auto max-w-full">
            {(
              [
                ['stock', 'Stock Levels'],
                ['ledger', 'Movements'],
                ['reservations', 'Reservations'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                onClick={() => {
                  setTab(k);
                  setAdjustTarget(null);
                  setLoading(true);
                }}
                className={`px-3 py-1.5 text-[12.5px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  tab === k ? 'bg-surface text-ink shadow-xs' : 'text-ink-secondary hover:text-ink'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        }
      />

      {tab === 'stock' && totals && (
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 border border-line rounded-lg bg-surface divide-y sm:divide-y-0 sm:gap-px sm:bg-line overflow-hidden">
          <div className="p-4 bg-surface">
            <p className="text-[12px] text-ink-secondary">Active SKUs</p>
            <p className="mt-1 text-[20px] font-mono font-semibold tabular-nums">{totals.totalSkus}</p>
          </div>
          <div className="p-4 bg-surface">
            <p className="text-[12px] text-ink-secondary">Physical units</p>
            <p className="mt-1 text-[20px] font-mono font-semibold tabular-nums">{totals.totalPhysical}</p>
          </div>
          <div className="p-4 bg-surface">
            <p className="text-[12px] text-ink-secondary">Reserved units</p>
            <p className="mt-1 text-[20px] font-mono font-semibold tabular-nums">{totals.totalReserved}</p>
          </div>
          <div className="p-4 bg-surface">
            <p className="text-[12px] text-ink-secondary">Available to sell</p>
            <p className="mt-1 text-[20px] font-mono font-semibold tabular-nums">{totals.totalAvailable}</p>
          </div>
          <div className="p-4 bg-surface sm:col-span-2 lg:col-span-1">
            <p className="text-[12px] text-ink-secondary">Inventory cost value</p>
            <p className="mt-1 text-[20px] font-mono font-semibold tabular-nums">
              {formatMoney(totals.totalCostValue, currency, locale)}
            </p>
          </div>
        </section>
      )}

      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
        {tab !== 'reservations' ? (
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-ink-secondary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tab === 'stock' ? 'Search SKU or product...' : 'Search SKU, order #, or reason...'}
              className={`${inputClass} pl-9`}
            />
          </div>
        ) : (
          <p className="text-[13.5px] text-ink-secondary">
            Active stock holds placed by confirmed orders.
          </p>
        )}

        <div className="flex items-center gap-2">
          {tab === 'stock' && (
            <select value={filter} onChange={(e) => setFilter(e.target.value)} className={`${inputClass} w-auto`}>
              <option value="all">All SKUs</option>
              <option value="low_stock">Low stock</option>
              <option value="reserved">With reservations</option>
              <option value="out_of_stock">Out of stock</option>
            </select>
          )}
          {tab === 'ledger' && (
            <select
              value={movementType}
              onChange={(e) => setMovementType(e.target.value)}
              className={`${inputClass} w-auto`}
            >
              <option value="all">All movement types</option>
              <option value="initial_stock">Initial stock</option>
              <option value="stock_received">Stock received</option>
              <option value="manual_adjustment">Manual adjustment</option>
              <option value="stock_reservation">Stock reservation</option>
              <option value="reservation_release">Reservation release</option>
              <option value="order_fulfillment">Order fulfillment</option>
              <option value="return_restocking">Return restocking</option>
              <option value="damaged_goods">Damaged goods</option>
              <option value="cancellation_restoration">Cancellation restoration</option>
            </select>
          )}
          {tab === 'reservations' && isOwner && (
            <button onClick={handleSweep} className={btnSecondary}>
              <RefreshCw className="w-4 h-4" />
              Sweep expired
            </button>
          )}
        </div>
      </div>

      {tab === 'stock' && adjustTarget && isOwner && (
        <form onSubmit={handleAdjust} className="border border-accent/30 rounded-lg bg-surface p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[15px] font-semibold text-ink">Adjust stock level · {adjustTarget.sku}</h2>
              <p className="text-[12.5px] text-ink-secondary">
                {adjustTarget.productName} · Physical {adjustTarget.physicalStock} · Reserved {adjustTarget.reservedStock} · Available {adjustTarget.availableStock}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAdjustTarget(null)}
              className="p-1 text-ink-secondary hover:text-ink cursor-pointer"
              aria-label="Close adjustment form"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className={labelClass}>Movement type</label>
              <select
                value={adjType}
                onChange={(e) => setAdjType(e.target.value as typeof adjType)}
                className={inputClass}
              >
                <option value="stock_received">Stock received (+)</option>
                <option value="manual_adjustment">Manual adjustment (+ / −)</option>
                <option value="damaged_goods">Damaged goods write-off (−)</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>
                Quantity {adjType === 'manual_adjustment' ? '(use negative to subtract)' : ''}
              </label>
              <input
                required
                type="number"
                value={adjQty}
                onChange={(e) => setAdjQty(e.target.value)}
                className={`${inputClass} font-mono`}
              />
            </div>
            <div>
              <label className={labelClass}>Reason (required for audit ledger)</label>
              <input
                required
                minLength={3}
                value={adjReason}
                onChange={(e) => setAdjReason(e.target.value)}
                placeholder="Supplier PO-842 received at dock"
                className={inputClass}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <button type="button" onClick={() => setAdjustTarget(null)} className={btnSecondary}>
              Cancel
            </button>
            <button type="submit" disabled={saving} className={btnPrimary}>
              {saving ? 'Recording...' : 'Record movement'}
            </button>
          </div>
        </form>
      )}

      {error && <ErrorBanner message={error} onRetry={load} />}

      {loading ? (
        <TableSkeleton rows={7} />
      ) : tab === 'stock' ? (
        rows.length === 0 ? (
          <EmptyState title="No SKUs found" description="Try changing your search or availability filter." />
        ) : (
          <div className="border border-line rounded-lg bg-surface">
            <div className="hidden lg:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line text-[12px] text-ink-secondary font-medium">
                  <th className="py-3 px-4">SKU</th>
                  <th className="py-3 px-3">Product</th>
                  <th className="py-3 px-3 text-right">Physical</th>
                  <th className="py-3 px-3 text-right">Reserved</th>
                  <th className="py-3 px-3 text-right">Available</th>
                  <th className="py-3 px-3 text-right">Reorder</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-[13.5px]">
                {rows.map((r) => (
                  <tr key={r.id} className="hover:bg-surface-muted/50 transition-colors">
                    <td className="py-2.5 px-4 font-mono text-[12.5px] font-medium text-ink whitespace-nowrap">
                      {r.sku}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="text-ink">{r.productName}</span>
                      <span className="ml-2 text-[12px] text-ink-secondary">
                        {r.size} · {r.color}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-ink-secondary">
                      {r.physicalStock}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-ink-secondary">
                      {r.reservedStock}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono font-semibold tabular-nums ${
                        r.availableStock === 0
                          ? 'text-red-700 dark:text-red-400'
                          : r.isLowStock
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-ink'
                      }`}
                    >
                      {r.availableStock}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-ink-secondary">
                      {r.reorderLevel}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      {isOwner ? (
                        <button
                          onClick={() => {
                            setAdjustTarget(r);
                            setAdjType('stock_received');
                            setAdjQty('10');
                            setAdjReason('');
                          }}
                          className={`${btnSecondary} py-1 px-2.5 min-h-[30px] text-[12px]`}
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                          Adjust
                        </button>
                      ) : (
                        <span className="text-[12px] text-ink-secondary">View only</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            <div className="lg:hidden divide-y divide-line">
              {rows.map((r) => (
                <div key={r.id} className="px-4 py-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-3">
                    <p className="font-mono text-[12.5px] font-medium text-ink truncate">{r.sku}</p>
                    <span
                      className={`font-mono text-[12.5px] font-semibold tabular-nums shrink-0 ${
                        r.availableStock === 0
                          ? 'text-red-700 dark:text-red-400'
                          : r.isLowStock
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-ink'
                      }`}
                    >
                      {r.availableStock} available
                    </span>
                  </div>
                  <p className="text-[12px] text-ink-secondary truncate">
                    {r.productName} · {r.size} · {r.color}
                  </p>
                  <div className="flex items-center justify-between gap-3">
                    <p className="font-mono text-[12px] tabular-nums text-ink-secondary">
                      Phys {r.physicalStock} · Rsrv {r.reservedStock} · Reorder {r.reorderLevel}
                    </p>
                    {isOwner ? (
                      <button
                        onClick={() => {
                          setAdjustTarget(r);
                          setAdjType('stock_received');
                          setAdjQty('10');
                          setAdjReason('');
                        }}
                        className={`${btnSecondary} py-1 px-2.5 min-h-[30px] text-[12px]`}
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                        Adjust
                      </button>
                    ) : (
                      <span className="text-[12px] text-ink-secondary shrink-0">View only</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )
      ) : tab === 'ledger' ? (
        ledger.length === 0 ? (
          <EmptyState title="No movements recorded" description="Inventory adjustments and order reservations will appear here." />
        ) : (
          <div className="border border-line rounded-lg bg-surface">
            <div className="hidden lg:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line text-[12px] text-ink-secondary font-medium">
                  <th className="py-3 px-4">Time</th>
                  <th className="py-3 px-3">SKU</th>
                  <th className="py-3 px-3">Movement</th>
                  <th className="py-3 px-3 text-right">Delta</th>
                  <th className="py-3 px-3 text-right">Physical</th>
                  <th className="py-3 px-3 text-right">Reserved</th>
                  <th className="py-3 px-4">Reason &amp; actor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-[13px]">
                {ledger.map((m) => (
                  <tr key={m.id}>
                    <td className="py-2.5 px-4 text-[12px] text-ink-secondary whitespace-nowrap">
                      {formatDateTime(m.createdAt, dateFormat, timezone)}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[12px] text-ink whitespace-nowrap">{m.sku}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <StatusText status={m.movementType} />
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-ink">
                      {m.quantity > 0 ? `+${m.quantity}` : m.quantity}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-ink-secondary whitespace-nowrap">
                      {m.previousStock} → {m.newStock}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-ink-secondary whitespace-nowrap">
                      {m.previousReserved} → {m.newReserved}
                    </td>
                    <td className="py-2.5 px-4 text-ink-secondary min-w-[220px]">
                      <p className="text-ink truncate">{m.reason}</p>
                      <p className="text-[11.5px]">{m.createdByName}{m.orderNumber ? ` · ${m.orderNumber}` : ''}</p>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            <div className="lg:hidden divide-y divide-line">
              {ledger.map((m) => (
                <div key={m.id} className="px-4 py-3 space-y-1">
                  <div className="flex items-center justify-between gap-3">
                    <p className="font-mono text-[12px] font-medium text-ink truncate">{m.sku}</p>
                    <span className="font-mono text-[12.5px] font-medium tabular-nums text-ink shrink-0">
                      {m.quantity > 0 ? `+${m.quantity}` : m.quantity}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <StatusText status={m.movementType} className="text-[12px]" />
                    <span className="text-[11.5px] text-ink-secondary font-mono tabular-nums shrink-0">
                      {formatDateTime(m.createdAt, dateFormat, timezone)}
                    </span>
                  </div>
                  <p className="text-[12px] text-ink-secondary truncate">{m.reason}</p>
                  <p className="text-[11.5px] text-ink-secondary font-mono tabular-nums">
                    Stock {m.previousStock} → {m.newStock} · Rsrv {m.previousReserved} → {m.newReserved} · {m.createdByName}
                    {m.orderNumber ? ` · ${m.orderNumber}` : ''}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )
      ) : reservations.length === 0 ? (
        <EmptyState title="No reservations yet" description="Confirmed orders reserve stock here until dispatched or released." />
      ) : (
        <div className="border border-line rounded-lg bg-surface">
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line text-[12px] text-ink-secondary font-medium">
                  <th className="py-3 px-4">Order</th>
                  <th className="py-3 px-3">SKU</th>
                  <th className="py-3 px-3 text-right">Qty</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3">Expires</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-[13px]">
                {reservations.map((rsv) => (
                  <tr key={rsv.id}>
                    <td className="py-2.5 px-4 font-mono text-[12.5px] font-medium text-ink whitespace-nowrap">
                      {rsv.orderNumber}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[12.5px] text-ink-secondary">{rsv.sku}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-ink">{rsv.quantity}</td>
                    <td className="py-2.5 px-3">
                      <StatusText status={rsv.status} />
                    </td>
                    <td className="py-2.5 px-3 text-[12.5px] text-ink-secondary whitespace-nowrap">
                      {formatDateTime(rsv.expiresAt, dateFormat, timezone)}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      {isOwner && rsv.status === 'active' ? (
                        <button
                          onClick={() => handleRelease(rsv.id)}
                          className={`${btnSecondary} py-1 px-2.5 min-h-[30px] text-[12px]`}
                        >
                          Release hold
                        </button>
                      ) : (
                        <span className="text-[12px] text-ink-secondary">{humanizeLabel(rsv.status)}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="lg:hidden divide-y divide-line">
            {reservations.map((rsv) => (
              <div key={rsv.id} className="px-4 py-3 space-y-1.5">
                <div className="flex items-center justify-between gap-3">
                  <p className="font-mono text-[12.5px] font-medium text-ink truncate">{rsv.orderNumber}</p>
                  <StatusText status={rsv.status} className="text-[12px]" />
                </div>
                <p className="font-mono text-[12px] text-ink-secondary truncate">
                  {rsv.sku} · {rsv.quantity} unit(s)
                </p>
                <p className="text-[11.5px] text-ink-secondary font-mono tabular-nums">
                  Expires {formatDateTime(rsv.expiresAt, dateFormat, timezone)}
                </p>
                {isOwner && rsv.status === 'active' && (
                  <button
                    onClick={() => handleRelease(rsv.id)}
                    className={`${btnSecondary} py-1 px-2.5 min-h-[30px] text-[12px]`}
                  >
                    Release hold
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

    </div>
  );
}
