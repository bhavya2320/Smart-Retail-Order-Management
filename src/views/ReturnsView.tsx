import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, Plus, X } from 'lucide-react';
import type { Order, RefundRecord, ReturnableItemInfo, ReturnCondition, ReturnRecord } from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest, formatDate, formatMoney, humanizeLabel } from '../lib/api.ts';
import {
  btnDanger,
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

export function ReturnsView() {
  const { user, shop, syncVersion, toast } = useAuth();
  const isOwner = user?.role === 'owner';
  const canRequest = user?.role === 'owner' || user?.role === 'sales';
  const canReceive = user?.role === 'owner' || user?.role === 'dispatch';
  const shopCurrency = shop?.currency || 'INR';
  const shopLocale = shop?.locale || 'en-IN';
  const dateFormat = shop?.dateFormat || 'DD/MM/YYYY';
  const timezone = shop?.timezone || 'Asia/Kolkata';

  const [tab, setTab] = useState<'returns' | 'refunds'>('returns');
  const [returns, setReturns] = useState<ReturnRecord[]>([]);
  const [refunds, setRefunds] = useState<RefundRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Create return modal
  const [createOpen, setCreateOpen] = useState(false);
  const [deliveredOrders, setDeliveredOrders] = useState<Order[]>([]);
  const [orderId, setOrderId] = useState('');
  const [returnableItems, setReturnableItems] = useState<ReturnableItemInfo[]>([]);
  const [returnableLoading, setReturnableLoading] = useState(false);
  const [selectedItemId, setSelectedItemId] = useState('');
  const [retQty, setRetQty] = useState('1');
  const [retCondition, setRetCondition] = useState<ReturnCondition>('sellable');
  const [retReason, setRetReason] = useState('');
  const [saving, setSaving] = useState(false);

  // Refund modal
  const [refundTarget, setRefundTarget] = useState<ReturnRecord | null>(null);
  const [refundMethod, setRefundMethod] = useState<'original_payment' | 'bank_transfer' | 'cash' | 'store_credit'>('original_payment');
  const [refundRef, setRefundRef] = useState('');
  const [refundNote, setRefundNote] = useState('');

  const load = useCallback(async () => {
    try {
      setError('');
      const [retRes, refRes] = await Promise.all([
        apiRequest<ReturnRecord[]>('/returns'),
        apiRequest<RefundRecord[]>('/refunds'),
      ]);
      setReturns(retRes);
      setRefunds(refRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load returns.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, syncVersion]);

  const loadReturnableItems = async (nextOrderId: string) => {
    setReturnableLoading(true);
    try {
      const items = await apiRequest<ReturnableItemInfo[]>(`/orders/${nextOrderId}/returnable-items`);
      setReturnableItems(items);
      const firstEligible = items.find((i) => i.returnableQuantity > 0);
      setSelectedItemId(firstEligible?.orderItemId || '');
      setRetQty('1');
    } catch {
      setReturnableItems([]);
      setSelectedItemId('');
    } finally {
      setReturnableLoading(false);
    }
  };

  const openCreate = async () => {
    setRefundTarget(null);
    setCreateOpen(true);
    try {
      const res = await apiRequest<{ items: Order[] }>('/orders?status=delivered&limit=50');
      setDeliveredOrders(res.items);
      if (res.items[0]) {
        setOrderId(res.items[0].id);
        await loadReturnableItems(res.items[0].id);
      } else {
        setOrderId('');
        setReturnableItems([]);
        setSelectedItemId('');
      }
    } catch (err) {
      toast('error', 'Failed to load orders', err instanceof Error ? err.message : 'Error.');
    }
  };

  const handleOrderPick = async (nextOrderId: string) => {
    setOrderId(nextOrderId);
    if (!nextOrderId) {
      setReturnableItems([]);
      setSelectedItemId('');
      return;
    }
    await loadReturnableItems(nextOrderId);
  };

  const activeReturnItem = returnableItems.find((i) => i.orderItemId === selectedItemId) || null;
  const selectedDeliveredOrder = deliveredOrders.find((o) => o.id === orderId) || null;
  const orderCurrency = selectedDeliveredOrder?.currency || shopCurrency;
  const orderLocale = selectedDeliveredOrder?.locale || shopLocale;
  const maxReturnQty = activeReturnItem?.returnableQuantity || 0;
  const safeRetQty = Math.min(Math.max(1, Number(retQty) || 1), Math.max(1, maxReturnQty));
  const refundPreview = activeReturnItem && maxReturnQty > 0 ? activeReturnItem.unitPrice * safeRetQty : 0;

  const handleCreateReturn = async (e: FormEvent) => {
    e.preventDefault();
    if (!orderId || !selectedItemId) return;
    setSaving(true);
    try {
      await apiRequest('/returns', {
        method: 'POST',
        body: {
          orderId,
          reason: retReason.trim(),
          items: [{ orderItemId: selectedItemId, quantity: Number(retQty), condition: retCondition }],
        },
      });
      toast('success', 'Return requested', 'Submitted for owner approval.');
      setCreateOpen(false);
      setRetReason('');
      setRetQty('1');
      await load();
    } catch (err) {
      toast('error', 'Request rejected', err instanceof Error ? err.message : 'Error.');
    } finally {
      setSaving(false);
    }
  };

  const handleReview = async (id: string, decision: 'approve' | 'reject') => {
    try {
      await apiRequest(`/returns/${id}/review`, {
        method: 'POST',
        body: { decision, reviewNote: decision === 'approve' ? 'Approved after review' : 'Does not meet return policy' },
      });
      toast('success', decision === 'approve' ? 'Return approved' : 'Return rejected');
      await load();
    } catch (err) {
      toast('error', 'Review failed', err instanceof Error ? err.message : 'Error.');
    }
  };

  const handleReceive = async (ret: ReturnRecord) => {
    try {
      await apiRequest(`/returns/${ret.id}/receive`, {
        method: 'POST',
        body: {
          items: ret.items.map((i) => ({ orderItemId: i.orderItemId, condition: i.condition })),
        },
      });
      const sellable = ret.items.some((i) => i.condition === 'sellable' || i.condition === 'opened_resellable');
      toast(
        'success',
        'Return received',
        sellable ? 'Sellable units restored to inventory ledger.' : 'Damaged items quarantined (sellable stock unchanged).'
      );
      await load();
    } catch (err) {
      toast('error', 'Receive failed', err instanceof Error ? err.message : 'Error.');
    }
  };

  const handleIssueRefund = async (e: FormEvent) => {
    e.preventDefault();
    if (!refundTarget) return;
    setSaving(true);
    try {
      await apiRequest('/refunds', {
        method: 'POST',
        body: {
          returnId: refundTarget.id,
          method: refundMethod,
          reference: refundRef.trim(),
          note: refundNote.trim(),
        },
      });
      toast('success', 'Refund issued', `${formatMoney(refundTarget.approvedAmount, refundTarget.currency || shopCurrency, refundTarget.locale || shopLocale)} logged.`);
      setRefundTarget(null);
      setRefundRef('');
      setRefundNote('');
      await load();
    } catch (err) {
      toast('error', 'Refund blocked', err instanceof Error ? err.message : 'Duplicate or invalid refund.');
    } finally {
      setSaving(false);
    }
  };

  // Inline Request Return Workspace
  if (createOpen) {
    return (
      <div className="space-y-5">
        <div className="space-y-3">
          <button
            type="button"
            onClick={() => setCreateOpen(false)}
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-secondary hover:text-ink cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to returns
          </button>
          <PageHeader
            title="Submit return request"
            subtitle="Select a delivered order, eligible line item, and reported condition."
          />
        </div>

        <form id="create-return-form" onSubmit={handleCreateReturn} className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
          <section className="lg:col-span-2 border border-line rounded-lg bg-surface p-5 space-y-4">
            <div>
              <label className={labelClass}>Delivered order</label>
              <select value={orderId} onChange={(e) => handleOrderPick(e.target.value)} className={inputClass}>
                {deliveredOrders.length === 0 ? (
                  <option value="">No delivered orders eligible</option>
                ) : (
                  deliveredOrders.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.orderNumber} - {o.customerName} ({formatMoney(o.totalAmount, o.currency || shopCurrency, o.locale || shopLocale)})
                    </option>
                  ))
                )}
              </select>
            </div>
            {returnableLoading ? (
              <p className="text-[13px] text-ink-secondary">Checking eligible return quantities...</p>
            ) : returnableItems.length > 0 ? (
              <>
                <div>
                  <label className={labelClass}>Order line item</label>
                  <select
                    value={selectedItemId}
                    onChange={(e) => {
                      setSelectedItemId(e.target.value);
                      setRetQty('1');
                    }}
                    className={inputClass}
                  >
                    {returnableItems.every((i) => i.returnableQuantity === 0) && (
                      <option value="">All items already returned or pending</option>
                    )}
                    {returnableItems.map((item) => (
                      <option
                        key={item.orderItemId}
                        value={item.orderItemId}
                        disabled={item.returnableQuantity === 0}
                      >
                        {item.sku} - {item.productName} ({item.returnableQuantity} of {item.orderedQuantity} returnable)
                      </option>
                    ))}
                  </select>
                  {activeReturnItem && (
                    <p className="text-[12px] text-ink-secondary mt-1 font-mono tabular-nums">
                      Ordered: {activeReturnItem.orderedQuantity} · Already returned: {activeReturnItem.alreadyReturnedQuantity} · Returnable: {activeReturnItem.returnableQuantity}
                    </p>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className={labelClass}>
                      Return quantity {maxReturnQty > 0 ? `(max ${maxReturnQty})` : ''}
                    </label>
                    <input
                      required
                      type="number"
                      min={1}
                      max={Math.max(1, maxReturnQty)}
                      disabled={maxReturnQty === 0}
                      value={retQty}
                      onChange={(e) => {
                        const raw = Number(e.target.value);
                        if (!Number.isNaN(raw) && maxReturnQty > 0) {
                          setRetQty(String(Math.min(maxReturnQty, Math.max(1, raw))));
                        } else {
                          setRetQty(e.target.value);
                        }
                      }}
                      className={`${inputClass} font-mono tabular-nums`}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Reported condition</label>
                    <select
                      value={retCondition}
                      onChange={(e) => setRetCondition(e.target.value as ReturnCondition)}
                      className={inputClass}
                    >
                      <option value="sellable">Sellable (restock)</option>
                      <option value="opened_resellable">Opened - resellable</option>
                      <option value="damaged">Damaged (do not restock)</option>
                      <option value="defective">Defective (do not restock)</option>
                    </select>
                  </div>
                </div>
              </>
            ) : null}
            <div>
              <label className={labelClass}>Reason</label>
              <textarea required minLength={3} rows={3} value={retReason} onChange={(e) => setRetReason(e.target.value)} className={inputClass} />
            </div>
          </section>

          <aside className="border border-line rounded-lg bg-surface p-5 space-y-4 lg:sticky lg:top-6">
            <h2 className="text-[15px] font-semibold text-ink">Return summary</h2>
            <div className="space-y-2 text-[13px]">
              <div className="flex justify-between text-ink-secondary">
                <span>Order</span>
                <span className="font-mono text-ink">{selectedDeliveredOrder?.orderNumber || '-'}</span>
              </div>
              <div className="flex justify-between text-ink-secondary">
                <span>Condition</span>
                <span className="text-ink">{humanizeLabel(retCondition)}</span>
              </div>
              <div className="flex justify-between text-ink-secondary">
                <span>Restock eligible</span>
                <span className="text-ink">
                  {retCondition === 'sellable' || retCondition === 'opened_resellable' ? 'Yes' : 'No (quarantine)'}
                </span>
              </div>
              <div className="flex justify-between pt-3 border-t border-line text-[15px] font-semibold text-ink">
                <span>Estimated refund</span>
                <span className="font-mono tabular-nums">{formatMoney(refundPreview, orderCurrency, orderLocale)}</span>
              </div>
            </div>
            <div className="flex flex-col gap-2 pt-2 border-t border-line">
              <button
                type="submit"
                disabled={saving || !orderId || !activeReturnItem || maxReturnQty === 0}
                className={`${btnPrimary} w-full justify-center`}
              >
                {saving ? 'Submitting...' : 'Submit request'}
              </button>
              <button type="button" onClick={() => setCreateOpen(false)} className={`${btnSecondary} w-full justify-center`}>
                Cancel
              </button>
            </div>
          </aside>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Returns"
        subtitle="Review return requests, confirm received items, and issue refunds."
        actions={
          <>
            <div className="flex items-center gap-1 p-1 bg-surface-muted rounded-md">
              <button
                onClick={() => setTab('returns')}
                className={`px-3 py-1.5 text-[12.5px] font-medium rounded cursor-pointer transition-colors whitespace-nowrap ${
                  tab === 'returns' ? 'bg-surface text-ink shadow-xs' : 'text-ink-secondary hover:text-ink'
                }`}
              >
                Returns ({returns.length})
              </button>
              <button
                onClick={() => {
                  setTab('refunds');
                  setRefundTarget(null);
                }}
                className={`px-3 py-1.5 text-[12.5px] font-medium rounded cursor-pointer transition-colors whitespace-nowrap ${
                  tab === 'refunds' ? 'bg-surface text-ink shadow-xs' : 'text-ink-secondary hover:text-ink'
                }`}
              >
                Refunds ({refunds.length})
              </button>
            </div>
            {canRequest && (
              <button onClick={openCreate} className={btnPrimary}>
                <Plus className="w-4 h-4" />
                Request return
              </button>
            )}
          </>
        }
      />

      {/* Inline Issue Refund Card */}
      {tab === 'returns' && refundTarget && isOwner && (
        <form onSubmit={handleIssueRefund} className="border border-accent/30 rounded-lg bg-surface p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[15px] font-semibold text-ink">
                Issue refund · <span className="font-mono">{refundTarget.returnNumber}</span>
              </h2>
              <p className="text-[12.5px] text-ink-secondary">
                {refundTarget.customerName} · Approved amount:{' '}
                <span className="font-mono font-semibold text-ink">
                  {formatMoney(refundTarget.approvedAmount, refundTarget.currency || shopCurrency, refundTarget.locale || shopLocale)}
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setRefundTarget(null)}
              className="p-1 text-ink-secondary hover:text-ink cursor-pointer"
              aria-label="Close refund form"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className={labelClass}>Refund method</label>
              <select
                value={refundMethod}
                onChange={(e) => setRefundMethod(e.target.value as typeof refundMethod)}
                className={inputClass}
              >
                <option value="original_payment">Original payment method</option>
                <option value="bank_transfer">Bank transfer</option>
                <option value="store_credit">Store credit</option>
                <option value="cash">Cash</option>
              </select>
            </div>
            <div>
              <label className={labelClass}>Payment reference</label>
              <input required value={refundRef} onChange={(e) => setRefundRef(e.target.value)} className={`${inputClass} font-mono`} />
            </div>
            <div>
              <label className={labelClass}>Note</label>
              <input value={refundNote} onChange={(e) => setRefundNote(e.target.value)} placeholder="Optional note" className={inputClass} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <button type="button" onClick={() => setRefundTarget(null)} className={btnSecondary}>
              Cancel
            </button>
            <button type="submit" disabled={saving} className={btnPrimary}>
              {saving ? 'Processing...' : 'Confirm refund'}
            </button>
          </div>
        </form>
      )}

      {error && <ErrorBanner message={error} onRetry={load} />}

      {loading ? (
        <TableSkeleton rows={5} />
      ) : tab === 'returns' ? (
        returns.length === 0 ? (
          <EmptyState title="No returns logged" description="Eligible delivered orders can submit return requests here." />
        ) : (
          <div className="border border-line rounded-lg bg-surface">
            <div className="hidden lg:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line text-[12px] text-ink-secondary font-medium">
                  <th className="py-3 px-4">Return</th>
                  <th className="py-3 px-3">Order / Customer</th>
                  <th className="py-3 px-3">Items &amp; condition</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3 text-right">Amount</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-[13px]">
                {returns.map((ret) => (
                  <tr key={ret.id}>
                    <td className="py-3 px-4 font-mono font-medium text-ink whitespace-nowrap">
                      {ret.returnNumber}
                      <p className="text-[11.5px] font-sans font-normal text-ink-secondary">{formatDate(ret.createdAt, dateFormat, timezone)}</p>
                    </td>
                    <td className="py-3 px-3">
                      <p className="font-mono text-[12.5px] text-ink">{ret.orderNumber}</p>
                      <p className="text-[12px] text-ink-secondary">{ret.customerName}</p>
                    </td>
                    <td className="py-3 px-3 min-w-[200px]">
                      {ret.items.map((i) => (
                        <p key={i.orderItemId} className="text-ink-secondary">
                          <span className="font-mono text-[12px] text-ink">{i.quantity}× {i.sku}</span> · {humanizeLabel(i.condition)}
                          {i.restocked ? ' · Restocked' : ''}
                        </p>
                      ))}
                      <p className="text-[11.5px] text-ink-secondary truncate max-w-[260px] mt-0.5">{ret.reason}</p>
                    </td>
                    <td className="py-3 px-3">
                      <StatusText status={ret.status} />
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-ink whitespace-nowrap">
                      {formatMoney(ret.approvedAmount || ret.requestedAmount, ret.currency || shopCurrency, ret.locale || shopLocale)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5 justify-end">
                        {isOwner && ret.status === 'requested' && (
                          <>
                            <button
                              onClick={() => handleReview(ret.id, 'approve')}
                              className={`${btnPrimary} py-1 px-2.5 min-h-[30px] text-[12px]`}
                            >
                              Approve
                            </button>
                            <button
                              onClick={() => handleReview(ret.id, 'reject')}
                              className={`${btnDanger} py-1 px-2.5 min-h-[30px] text-[12px]`}
                            >
                              Reject
                            </button>
                          </>
                        )}
                        {canReceive && ret.status === 'approved' && (
                          <button
                            onClick={() => handleReceive(ret)}
                            className={`${btnSecondary} py-1 px-2.5 min-h-[30px] text-[12px]`}
                          >
                            Mark received
                          </button>
                        )}
                        {isOwner && (ret.status === 'approved' || ret.status === 'received') && (
                          <button
                            onClick={() => {
                              setRefundTarget(ret);
                              setRefundRef(`PAY-REF-${Math.floor(10000 + Math.random() * 89999)}`);
                            }}
                            className={`${btnPrimary} py-1 px-2.5 min-h-[30px] text-[12px]`}
                          >
                            Issue refund
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            <div className="lg:hidden divide-y divide-line">
              {returns.map((ret) => (
                <div key={ret.id} className="px-4 py-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-3">
                    <p className="font-mono text-[12.5px] font-medium text-ink truncate">{ret.returnNumber}</p>
                    <StatusText status={ret.status} className="text-[12px]" />
                  </div>
                  <p className="text-[12px] text-ink-secondary truncate">
                    {ret.orderNumber} · {ret.customerName}
                  </p>
                  <p className="text-[12px] text-ink-secondary">
                    {ret.items.map((i) => `${i.quantity}× ${i.sku} (${humanizeLabel(i.condition)})`).join(', ')}
                  </p>
                  <div className="flex items-center justify-between gap-3">
                    <p className="font-mono text-[12.5px] tabular-nums text-ink">
                      {formatMoney(ret.approvedAmount || ret.requestedAmount, ret.currency || shopCurrency, ret.locale || shopLocale)}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5 justify-end">
                      {isOwner && ret.status === 'requested' && (
                        <>
                          <button
                            onClick={() => handleReview(ret.id, 'approve')}
                            className={`${btnPrimary} py-1 px-2.5 min-h-[30px] text-[12px]`}
                          >
                            Approve
                          </button>
                          <button
                            onClick={() => handleReview(ret.id, 'reject')}
                            className={`${btnDanger} py-1 px-2.5 min-h-[30px] text-[12px]`}
                          >
                            Reject
                          </button>
                        </>
                      )}
                      {canReceive && ret.status === 'approved' && (
                        <button
                          onClick={() => handleReceive(ret)}
                          className={`${btnSecondary} py-1 px-2.5 min-h-[30px] text-[12px]`}
                        >
                          Mark received
                        </button>
                      )}
                      {isOwner && (ret.status === 'approved' || ret.status === 'received') && (
                        <button
                          onClick={() => {
                            setRefundTarget(ret);
                            setRefundRef(`PAY-REF-${Math.floor(10000 + Math.random() * 89999)}`);
                          }}
                          className={`${btnPrimary} py-1 px-2.5 min-h-[30px] text-[12px]`}
                        >
                          Issue refund
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )
      ) : refunds.length === 0 ? (
        <EmptyState title="No refunds issued" description="Completed refund transactions will appear in this ledger." />
      ) : (
        <div className="border border-line rounded-lg bg-surface">
          <div className="hidden lg:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-line text-[12px] text-ink-secondary font-medium">
                <th className="py-3 px-4">Refund</th>
                <th className="py-3 px-3">Return / Order</th>
                <th className="py-3 px-3">Customer</th>
                <th className="py-3 px-3">Method &amp; Ref</th>
                <th className="py-3 px-3">Processed by</th>
                <th className="py-3 px-4 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-[13px]">
              {refunds.map((f) => (
                <tr key={f.id}>
                  <td className="py-3 px-4 font-mono font-medium text-ink">{f.refundNumber}</td>
                  <td className="py-3 px-3 font-mono text-[12.5px] text-ink-secondary">
                    {f.returnNumber} · {f.orderNumber}
                  </td>
                  <td className="py-3 px-3 text-ink">{f.customerName}</td>
                  <td className="py-3 px-3 text-ink-secondary">
                    {humanizeLabel(f.method)}
                    <p className="font-mono text-[11.5px]">{f.reference}</p>
                  </td>
                  <td className="py-3 px-3 text-ink-secondary whitespace-nowrap">
                    {f.processedByName} · {formatDate(f.processedAt, dateFormat, timezone)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums text-ink">
                    {formatMoney(f.amount, f.currency || shopCurrency, f.locale || shopLocale)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          <div className="lg:hidden divide-y divide-line">
            {refunds.map((f) => (
              <div key={f.id} className="px-4 py-3 space-y-1">
                <div className="flex items-center justify-between gap-3">
                  <p className="font-mono text-[12.5px] font-medium text-ink truncate">{f.refundNumber}</p>
                  <p className="font-mono text-[12.5px] font-semibold tabular-nums text-ink shrink-0">
                    {formatMoney(f.amount, f.currency || shopCurrency, f.locale || shopLocale)}
                  </p>
                </div>
                <p className="text-[12px] text-ink-secondary truncate">
                  {f.customerName} · {f.returnNumber} · {f.orderNumber}
                </p>
                <p className="text-[11.5px] text-ink-secondary font-mono truncate">
                  {humanizeLabel(f.method)} · {f.reference} · {f.processedByName}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

    </div>
  );
}
