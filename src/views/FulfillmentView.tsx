import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { ArrowLeft, Check, Truck, Upload } from 'lucide-react';
import type { Delivery, DeliveryStatus, PickPackTask } from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest, fileToDataUrl, formatDateTime, humanizeLabel } from '../lib/api.ts';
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

type FulfillmentTab = 'picking' | 'packing' | 'dispatch';

const DELIVERY_TRANSITIONS: Record<DeliveryStatus, DeliveryStatus[]> = {
  pending_dispatch: ['ready_for_dispatch', 'dispatched'],
  ready_for_dispatch: ['dispatched'],
  dispatched: ['out_for_delivery', 'delivered', 'delivery_failed'],
  out_for_delivery: ['delivered', 'delivery_failed'],
  delivery_failed: ['out_for_delivery', 'dispatched'],
  delivered: [],
};

const PICK_SAVE_DEBOUNCE_MS = 500;

export function FulfillmentView({ initialTab = 'picking' }: { initialTab?: FulfillmentTab }) {
  const { user, shop, syncVersion, toast } = useAuth();
  const canAct = user?.role === 'owner' || user?.role === 'dispatch';
  const dateFormat = shop?.dateFormat || 'DD/MM/YYYY';
  const timezone = shop?.timezone || 'Asia/Kolkata';

  const [tab, setTab] = useState<FulfillmentTab>(initialTab);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const [pickTasks, setPickTasks] = useState<PickPackTask[]>([]);
  const [packTasks, setPackTasks] = useState<PickPackTask[]>([]);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<Record<string, boolean>>({});

  // Unsaved picking quantities keyed `${taskId}:${orderItemId}` so tab switches never lose input.
  const [pickDrafts, setPickDrafts] = useState<Record<string, number>>({});
  const saveTimers = useRef<Record<string, number>>({});
  const latestDrafts = useRef<Record<string, number>>({});

  // Packing metadata drafts keyed by task id.
  const [packMeta, setPackMeta] = useState<Record<string, { packageCount: string; weightKg: string }>>({});

  const [activeDelivery, setActiveDelivery] = useState<Delivery | null>(null);
  const [dlvStatus, setDlvStatus] = useState<DeliveryStatus>('dispatched');
  const [carrier, setCarrier] = useState('');
  const [trackingRef, setTrackingRef] = useState('');
  const [recipientName, setRecipientName] = useState('');
  const [proofImageUrl, setProofImageUrl] = useState('');
  const [dlvNotes, setDlvNotes] = useState('');

  const setBusyKey = (key: string, value: boolean) =>
    setBusy((prev) => {
      const next = { ...prev };
      if (value) next[key] = true;
      else delete next[key];
      return next;
    });

  const load = useCallback(async () => {
    try {
      setError('');
      const [pickRes, packRes, dlvRes] = await Promise.all([
        apiRequest<PickPackTask[]>('/picking'),
        apiRequest<PickPackTask[]>('/packing'),
        apiRequest<Delivery[]>('/deliveries'),
      ]);
      setPickTasks(pickRes);
      setPackTasks(packRes);
      setDeliveries(dlvRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load fulfillment queues.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, syncVersion]);

  useEffect(() => {
    latestDrafts.current = pickDrafts;
  }, [pickDrafts]);

  useEffect(() => {
    const timers = saveTimers.current;
    return () => {
      for (const timer of Object.values(timers)) window.clearTimeout(timer);
    };
  }, []);

  const packable = packTasks.filter((t) => t.status === 'ready_to_pack');

  const lineQty = (task: PickPackTask, item: PickPackTask['items'][number]) =>
    pickDrafts[`${task.id}:${item.orderItemId}`] ?? item.pickedQty;

  const taskProgress = (task: PickPackTask) => {
    const totalReq = task.items.reduce((s, i) => s + i.requiredQty, 0);
    const totalPicked = task.items.reduce((s, i) => s + Math.min(i.requiredQty, lineQty(task, i)), 0);
    return { totalReq, totalPicked, pct: totalReq > 0 ? Math.round((totalPicked / totalReq) * 100) : 0 };
  };

  const clearTaskDrafts = (taskId: string) => {
    for (const [key, timer] of Object.entries(saveTimers.current)) {
      if (!key.startsWith(`${taskId}:`)) continue;
      window.clearTimeout(timer);
      delete saveTimers.current[key];
    }
    setPickDrafts((prev) => {
      const next = { ...prev };
      for (const key of Object.keys(next)) if (key.startsWith(`${taskId}:`)) delete next[key];
      return next;
    });
  };

  const persistPickLine = useCallback(
    async (taskId: string, orderItemId: string, pickedQty: number, requiredQty: number) => {
      const key = `${taskId}:${orderItemId}`;
      setBusyKey(`line:${key}`, true);
      try {
        const updated = await apiRequest<PickPackTask>(`/picking/${taskId}`, {
          method: 'PATCH',
          body: {
            items: [{ orderItemId, pickedQty, checked: pickedQty >= requiredQty }],
            completePicking: false,
          },
        });
        setPickTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
        setPickDrafts((prev) => {
          if (prev[key] !== pickedQty) return prev; // user typed again while saving
          const next = { ...prev };
          delete next[key];
          return next;
        });
      } catch (err) {
        setPickDrafts((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
        toast('error', 'Quantity not saved', err instanceof Error ? err.message : 'Error.');
      } finally {
        setBusyKey(`line:${key}`, false);
      }
    },
    [toast]
  );

  const schedulePickSave = (task: PickPackTask, item: PickPackTask['items'][number], pickedQty: number) => {
    const key = `${task.id}:${item.orderItemId}`;
    setPickDrafts((prev) => ({ ...prev, [key]: pickedQty }));
    if (saveTimers.current[key]) window.clearTimeout(saveTimers.current[key]);
    saveTimers.current[key] = window.setTimeout(() => {
      delete saveTimers.current[key];
      void persistPickLine(task.id, item.orderItemId, pickedQty, item.requiredQty);
    }, PICK_SAVE_DEBOUNCE_MS);
  };

  const flushPickSave = (task: PickPackTask, item: PickPackTask['items'][number]) => {
    const key = `${task.id}:${item.orderItemId}`;
    if (!saveTimers.current[key]) return;
    window.clearTimeout(saveTimers.current[key]);
    delete saveTimers.current[key];
    const qty = latestDrafts.current[key] ?? item.pickedQty;
    if (qty === item.pickedQty) return;
    void persistPickLine(task.id, item.orderItemId, qty, item.requiredQty);
  };

  const markItemPicked = (task: PickPackTask, item: PickPackTask['items'][number]) => {
    const key = `${task.id}:${item.orderItemId}`;
    if (saveTimers.current[key]) {
      window.clearTimeout(saveTimers.current[key]);
      delete saveTimers.current[key];
    }
    void persistPickLine(task.id, item.orderItemId, item.requiredQty, item.requiredQty);
  };

  const completePicking = async (task: PickPackTask) => {
    const missing = task.items.filter((i) => lineQty(task, i) < i.requiredQty);
    if (missing.length > 0) {
      const first = missing[0];
      toast(
        'error',
        'Picking incomplete',
        `${missing.length} item(s) still missing quantity. ${first.sku}: ${lineQty(task, first)} of ${first.requiredQty} picked.`
      );
      return;
    }
    const busyKey = `pickDone:${task.id}`;
    if (busy[busyKey]) return;
    setBusyKey(busyKey, true);
    try {
      await apiRequest(`/picking/${task.id}`, {
        method: 'PATCH',
        body: {
          items: task.items.map((i) => ({
            orderItemId: i.orderItemId,
            pickedQty: lineQty(task, i),
            checked: true,
          })),
          completePicking: true,
        },
      });
      clearTaskDrafts(task.id);
      toast('success', 'Picking completed', `${task.orderNumber} moved to the packing queue.`);
      await load();
    } catch (err) {
      toast('error', 'Could not complete picking', err instanceof Error ? err.message : 'Verify quantities.');
    } finally {
      setBusyKey(busyKey, false);
    }
  };

  const togglePackStep = async (task: PickPackTask, stepId: string, checked: boolean) => {
    const busyKey = `packStep:${task.id}:${stepId}`;
    if (busy[busyKey]) return;
    setBusyKey(busyKey, true);
    // Optimistic checklist update, reverted on failure.
    setPackTasks((prev) =>
      prev.map((t) =>
        t.id === task.id
          ? { ...t, packingChecklist: t.packingChecklist.map((s) => (s.id === stepId ? { ...s, checked } : s)) }
          : t
      )
    );
    try {
      const updated = await apiRequest<PickPackTask>(`/packing/${task.id}`, {
        method: 'PATCH',
        body: { checklist: [{ id: stepId, checked }], confirmPacked: false },
      });
      setPackTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err) {
      setPackTasks((prev) =>
        prev.map((t) =>
          t.id === task.id
            ? { ...t, packingChecklist: t.packingChecklist.map((s) => (s.id === stepId ? { ...s, checked: !checked } : s)) }
            : t
        )
      );
      toast('error', 'Checklist not saved', err instanceof Error ? err.message : 'Error.');
    } finally {
      setBusyKey(busyKey, false);
    }
  };

  const confirmPacked = async (task: PickPackTask) => {
    const busyKey = `packDone:${task.id}`;
    if (busy[busyKey]) return;
    if (!task.packingChecklist.every((s) => s.checked)) {
      toast('error', 'Checklist incomplete', 'Verify every packing step before confirming.');
      return;
    }
    setBusyKey(busyKey, true);
    const meta = packMeta[task.id];
    try {
      await apiRequest(`/packing/${task.id}`, {
        method: 'PATCH',
        body: {
          checklist: task.packingChecklist.map((s) => ({ id: s.id, checked: true })),
          packageCount: meta ? Math.max(1, Number(meta.packageCount) || task.packageCount) : task.packageCount,
          weightKg: meta && Number(meta.weightKg) > 0 ? Number(meta.weightKg) : task.weightKg,
          confirmPacked: true,
        },
      });
      toast('success', 'Order packed', `${task.orderNumber} is cleared for dispatch.`);
      await load();
    } catch (err) {
      toast('error', 'Could not confirm packing', err instanceof Error ? err.message : 'Complete the checklist first.');
    } finally {
      setBusyKey(busyKey, false);
    }
  };

  const openDeliveryEditor = (dlv: Delivery) => {
    setActiveDelivery(dlv);
    const nextOptions = DELIVERY_TRANSITIONS[dlv.status] || [];
    setDlvStatus(nextOptions[0] || dlv.status);
    const defaultCarrier = shop?.countryCode && shop.countryCode !== 'IN' ? 'DHL Express' : 'Delhivery';
    setCarrier(dlv.carrier || defaultCarrier);
    setTrackingRef(dlv.trackingRef || '');
    setRecipientName(dlv.recipientName || dlv.customerName);
    setProofImageUrl(dlv.proofImageUrl || '');
    setDlvNotes(dlv.notes || '');
  };

  const handleProofUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await fileToDataUrl(file);
      const res = await apiRequest<{ proofImageUrl: string }>('/deliveries/upload-proof', {
        method: 'POST',
        body: { dataUrl },
      });
      setProofImageUrl(res.proofImageUrl);
      toast('success', 'Proof attached', 'Delivery photo validated and stored.');
    } catch (err) {
      toast('error', 'Upload failed', err instanceof Error ? err.message : 'Invalid file.');
    }
  };

  const submitDeliveryUpdate = async () => {
    if (!activeDelivery) return;
    const busyKey = `delivery:${activeDelivery.id}`;
    if (busy[busyKey]) return;
    setBusyKey(busyKey, true);
    try {
      await apiRequest(`/deliveries/${activeDelivery.id}`, {
        method: 'PATCH',
        body: {
          status: dlvStatus,
          carrier: carrier.trim(),
          trackingRef: trackingRef.trim(),
          recipientName: recipientName.trim() || undefined,
          proofImageUrl: proofImageUrl || undefined,
          notes: dlvNotes.trim(),
        },
      });
      toast('success', 'Delivery updated', `${activeDelivery.orderNumber} → ${humanizeLabel(dlvStatus)}.`);
      setActiveDelivery(null);
      await load();
    } catch (err) {
      toast('error', 'Update rejected', err instanceof Error ? err.message : 'Error.');
    } finally {
      setBusyKey(busyKey, false);
    }
  };

  const tabs: Array<[FulfillmentTab, string, number]> = [
    ['picking', 'Picking', pickTasks.length],
    ['packing', 'Packing', packable.length],
    ['dispatch', 'Deliveries', deliveries.length],
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title={tab === 'dispatch' ? 'Deliveries' : 'Fulfillment'}
        subtitle={
          tab === 'dispatch'
            ? 'Assign carriers, update shipment status, and record delivery confirmations.'
            : 'Pick items, verify packing checklists, and stage orders for dispatch.'
        }
        actions={
          <div className="flex items-center gap-1 p-1 bg-surface-muted rounded-md overflow-x-auto max-w-full">
            {tabs.map(([key, label, count]) => (
              <button
                key={key}
                onClick={() => setTab(key)}
                className={`px-3 py-1.5 text-[12.5px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap tabular-nums shrink-0 ${
                  tab === key ? 'bg-surface text-ink shadow-xs' : 'text-ink-secondary hover:text-ink'
                }`}
              >
                {label} ({count})
              </button>
            ))}
          </div>
        }
      />

      {error && <ErrorBanner message={error} onRetry={load} />}

      {loading ? (
        <TableSkeleton rows={5} />
      ) : tab === 'picking' ? (
        pickTasks.length === 0 ? (
          <EmptyState
            title="Picking queue is clear"
            description="Confirmed orders automatically appear here once stock is reserved."
          />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
            {pickTasks.map((task) => {
              const { totalReq, totalPicked, pct } = taskProgress(task);
              const completeBusy = busy[`pickDone:${task.id}`];
              return (
                <div key={task.id} className="border border-line rounded-lg bg-surface p-4 sm:p-5 flex flex-col gap-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-mono text-[15px] font-semibold text-ink truncate">{task.orderNumber}</p>
                      <p className="text-[12.5px] text-ink-secondary tabular-nums">
                        {totalPicked} / {totalReq} units picked ({pct}%)
                      </p>
                    </div>
                    <StatusText status={task.status} />
                  </div>

                  <div
                    className="h-1.5 w-full bg-surface-muted rounded-full overflow-hidden"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={pct}
                    aria-label={`${task.orderNumber} picking progress`}
                  >
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${pct === 100 ? 'bg-emerald-600' : 'bg-accent'}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>

                  <ul className="divide-y divide-line border border-line rounded-md">
                    {task.items.map((item) => {
                      const qty = lineQty(task, item);
                      const lineBusy = busy[`line:${task.id}:${item.orderItemId}`];
                      return (
                        <li key={item.orderItemId} className="px-3 py-2.5 flex items-center gap-3 text-[13px]">
                          <div className="min-w-0 flex-1">
                            <p className="font-medium text-ink truncate">{item.productName}</p>
                            <p className="font-mono text-[11.5px] text-ink-secondary truncate">
                              {item.sku} · {item.variantLabel}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <input
                              type="number"
                              inputMode="numeric"
                              min={0}
                              max={item.requiredQty}
                              disabled={!canAct}
                              value={qty}
                              aria-label={`Picked quantity for ${item.sku}`}
                              onChange={(e) => {
                                const parsed = Math.floor(Number(e.target.value));
                                if (!Number.isFinite(parsed)) return;
                                schedulePickSave(task, item, Math.min(item.requiredQty, Math.max(0, parsed)));
                              }}
                              onBlur={() => flushPickSave(task, item)}
                              className={`${inputClass} w-16 font-mono text-right min-h-[34px]`}
                            />
                            <span className="font-mono text-[12px] text-ink-secondary whitespace-nowrap">
                              / {item.requiredQty}
                            </span>
                            {canAct && (
                              <button
                                type="button"
                                onClick={() => markItemPicked(task, item)}
                                disabled={lineBusy || qty >= item.requiredQty}
                                className={`p-1.5 rounded border cursor-pointer transition-colors disabled:cursor-not-allowed ${
                                  qty >= item.requiredQty
                                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400'
                                    : 'border-line text-ink-secondary hover:text-ink'
                                }`}
                                aria-label={`Mark ${item.sku} fully picked`}
                                title="Mark fully picked"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>

                  {canAct && (
                    <div className="flex items-center justify-between gap-3 pt-1">
                      <p className="text-[11.5px] text-ink-secondary">
                        {pct === 100 ? 'All items picked.' : 'All quantities must be picked before completing.'}
                      </p>
                      <button
                        onClick={() => void completePicking(task)}
                        disabled={Boolean(completeBusy) || pct < 100}
                        className={btnPrimary}
                        title={pct < 100 ? 'Pick every required quantity first' : undefined}
                      >
                        {completeBusy ? 'Completing...' : 'Complete picking'}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )
      ) : tab === 'packing' ? (
        packable.length === 0 ? (
          <EmptyState
            title="No orders waiting to pack"
            description="Completed pick tasks move here for packing verification."
          />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
            {packable.map((task) => {
              const meta = packMeta[task.id] || {
                packageCount: String(task.packageCount),
                weightKg: task.weightKg !== undefined ? String(task.weightKg) : '',
              };
              const allChecked = task.packingChecklist.every((s) => s.checked);
              const packBusy = busy[`packDone:${task.id}`];
              return (
                <div key={task.id} className="border border-line rounded-lg bg-surface p-4 sm:p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-mono text-[15px] font-semibold text-ink truncate">{task.orderNumber}</p>
                      <p className="text-[12.5px] text-ink-secondary">
                        {task.items.length} SKU(s) · {task.packageCount} pkg{task.packageCount > 1 ? 's' : ''}
                        {task.pickedByName ? ` · Picked by ${task.pickedByName}` : ''}
                      </p>
                    </div>
                    <StatusText status={task.status} />
                  </div>

                  <div>
                    <p className="text-[11.5px] font-medium text-ink-secondary uppercase tracking-wide mb-1.5">
                      Items to pack
                    </p>
                    <ul className="divide-y divide-line border border-line rounded-md">
                      {task.items.map((item) => (
                        <li key={item.orderItemId} className="px-3 py-2 flex items-center justify-between gap-3 text-[12.5px]">
                          <div className="min-w-0">
                            <p className="text-ink font-medium truncate">{item.productName}</p>
                            <p className="font-mono text-[11px] text-ink-secondary truncate">
                              {item.sku} · {item.variantLabel}
                            </p>
                          </div>
                          <span className="font-mono text-[12px] tabular-nums text-ink shrink-0">
                            {item.pickedQty} / {item.requiredQty}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div>
                    <p className="text-[11.5px] font-medium text-ink-secondary uppercase tracking-wide mb-1.5">
                      Packing checklist
                    </p>
                    <ul className="space-y-2">
                      {task.packingChecklist.map((step) => (
                        <li key={step.id}>
                          <label className="flex items-center gap-2.5 text-[13px] text-ink cursor-pointer">
                            <input
                              type="checkbox"
                              disabled={!canAct || busy[`packStep:${task.id}:${step.id}`]}
                              checked={step.checked}
                              onChange={(e) => void togglePackStep(task, step.id, e.target.checked)}
                              className="w-4 h-4 accent-indigo-700"
                            />
                            <span className={step.checked ? 'text-ink-secondary line-through' : ''}>{step.label}</span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {canAct && (
                    <>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className={labelClass}>Packages</label>
                          <input
                            type="number"
                            min={1}
                            value={meta.packageCount}
                            onChange={(e) =>
                              setPackMeta((prev) => ({ ...prev, [task.id]: { ...meta, packageCount: e.target.value } }))
                            }
                            className={`${inputClass} font-mono`}
                          />
                        </div>
                        <div>
                          <label className={labelClass}>Weight (kg)</label>
                          <input
                            type="number"
                            min={0}
                            step="0.1"
                            value={meta.weightKg}
                            onChange={(e) =>
                              setPackMeta((prev) => ({ ...prev, [task.id]: { ...meta, weightKg: e.target.value } }))
                            }
                            className={`${inputClass} font-mono`}
                          />
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-3 pt-2 border-t border-line">
                        <p className="text-[11.5px] text-ink-secondary">
                          {allChecked ? 'Checklist verified.' : 'Verify the checklist to confirm packing.'}
                        </p>
                        <button
                          onClick={() => void confirmPacked(task)}
                          disabled={!allChecked || Boolean(packBusy)}
                          className={btnPrimary}
                        >
                          {packBusy ? 'Packing...' : 'Confirm packed'}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )
      ) : activeDelivery ? (
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => setActiveDelivery(null)}
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-secondary hover:text-ink cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to deliveries
          </button>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
            <section className="lg:col-span-2 border border-line rounded-lg bg-surface p-5 space-y-4">
              <div>
                <h2 className="text-[16px] font-semibold text-ink">
                  Update delivery · <span className="font-mono">{activeDelivery.orderNumber}</span>
                </h2>
                <p className="text-[13px] text-ink-secondary mt-0.5">{activeDelivery.destination}</p>
              </div>
              <div>
                <label className={labelClass}>Delivery status</label>
                <select
                  value={dlvStatus}
                  onChange={(e) => setDlvStatus(e.target.value as DeliveryStatus)}
                  className={inputClass}
                >
                  <option value={activeDelivery.status}>{humanizeLabel(activeDelivery.status)} (current)</option>
                  {(DELIVERY_TRANSITIONS[activeDelivery.status] || []).map((status) => (
                    <option key={status} value={status}>
                      {humanizeLabel(status)}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11.5px] text-ink-secondary">
                  Only valid next steps are shown for the current delivery stage.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className={labelClass}>Carrier</label>
                  <input value={carrier} onChange={(e) => setCarrier(e.target.value)} className={inputClass} />
                </div>
                <div>
                  <label className={labelClass}>Tracking reference</label>
                  <input
                    value={trackingRef}
                    onChange={(e) => setTrackingRef(e.target.value)}
                    className={`${inputClass} font-mono`}
                  />
                </div>
              </div>
              <div>
                <label className={labelClass}>Recipient name</label>
                <input value={recipientName} onChange={(e) => setRecipientName(e.target.value)} className={inputClass} />
              </div>
              <div>
                <label className={labelClass}>Proof of delivery photo (PNG, JPEG, WebP · max 2 MB)</label>
                <div className="flex items-center gap-3">
                  <label className={`${btnSecondary} cursor-pointer`}>
                    <Upload className="w-4 h-4" />
                    Upload proof
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={handleProofUpload}
                    />
                  </label>
                  {proofImageUrl && (
                    <span className="text-[12.5px] text-emerald-700 dark:text-emerald-400">Proof attached</span>
                  )}
                </div>
              </div>
              <div>
                <label className={labelClass}>Delivery notes</label>
                <textarea rows={2} value={dlvNotes} onChange={(e) => setDlvNotes(e.target.value)} className={inputClass} />
              </div>
            </section>
            <aside className="border border-line rounded-lg bg-surface p-5 space-y-4">
              <h3 className="text-[15px] font-semibold text-ink">Shipment summary</h3>
              <div className="space-y-2 text-[13px]">
                <div className="flex justify-between gap-3">
                  <span className="text-ink-secondary">Customer</span>
                  <span className="text-ink font-medium text-right">{activeDelivery.customerName}</span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-ink-secondary">Current status</span>
                  <StatusText status={activeDelivery.status} />
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-ink-secondary">Last updated</span>
                  <span className="font-mono text-[12px] text-ink-secondary">
                    {formatDateTime(activeDelivery.updatedAt, dateFormat, timezone)}
                  </span>
                </div>
              </div>
              <div className="flex flex-col gap-2 pt-3 border-t border-line">
                <button
                  onClick={() => void submitDeliveryUpdate()}
                  disabled={busy[`delivery:${activeDelivery.id}`]}
                  className={`${btnPrimary} w-full justify-center`}
                >
                  {busy[`delivery:${activeDelivery.id}`] ? 'Saving...' : 'Save delivery update'}
                </button>
                <button onClick={() => setActiveDelivery(null)} className={`${btnSecondary} w-full justify-center`}>
                  Cancel
                </button>
              </div>
            </aside>
          </div>
        </div>
      ) : deliveries.length === 0 ? (
        <EmptyState
          title="No dispatch records yet"
          description="Packed orders appear here for carrier assignment and delivery proof."
        />
      ) : (
        <div className="border border-line rounded-lg bg-surface">
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line text-[12px] text-ink-secondary font-medium">
                  <th className="py-3 px-4">Order</th>
                  <th className="py-3 px-3">Recipient &amp; Destination</th>
                  <th className="py-3 px-3">Carrier / Tracking</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3">Updated</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-[13px]">
                {deliveries.map((d) => (
                  <tr key={d.id} className="hover:bg-surface-muted/50 transition-colors">
                    <td className="py-3 px-4 font-mono font-medium text-ink whitespace-nowrap">{d.orderNumber}</td>
                    <td className="py-3 px-3 min-w-[200px]">
                      <p className="font-medium text-ink">{d.customerName}</p>
                      <p className="text-[12px] text-ink-secondary truncate max-w-[260px]">{d.destination}</p>
                    </td>
                    <td className="py-3 px-3 text-ink-secondary whitespace-nowrap">
                      {d.carrier || '-'}
                      {d.trackingRef && <p className="font-mono text-[11.5px]">{d.trackingRef}</p>}
                    </td>
                    <td className="py-3 px-3">
                      <StatusText status={d.status} />
                    </td>
                    <td className="py-3 px-3 text-[12px] text-ink-secondary whitespace-nowrap">
                      {formatDateTime(d.updatedAt, dateFormat, timezone)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      {canAct && d.status !== 'delivered' ? (
                        <button
                          onClick={() => openDeliveryEditor(d)}
                          className={`${btnSecondary} py-1 px-2.5 min-h-[30px] text-[12px]`}
                        >
                          <Truck className="w-3.5 h-3.5" />
                          Update
                        </button>
                      ) : (
                        <span className="text-[12px] text-ink-secondary">
                          {d.proofImageUrl ? 'Proof saved' : d.recipientName || 'Done'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="lg:hidden divide-y divide-line">
            {deliveries.map((d) => (
              <div key={d.id} className="px-4 py-3 space-y-1.5">
                <div className="flex items-center justify-between gap-3">
                  <p className="font-mono text-[12.5px] font-medium text-ink truncate">{d.orderNumber}</p>
                  <StatusText status={d.status} className="text-[12px]" />
                </div>
                <p className="text-[12.5px] text-ink truncate">{d.customerName}</p>
                <p className="text-[12px] text-ink-secondary truncate">{d.destination}</p>
                <div className="flex items-center justify-between gap-3">
                  <p className="text-[11.5px] text-ink-secondary font-mono truncate">
                    {d.carrier || 'No carrier'}
                    {d.trackingRef ? ` · ${d.trackingRef}` : ''}
                  </p>
                  {canAct && d.status !== 'delivered' ? (
                    <button
                      onClick={() => openDeliveryEditor(d)}
                      className={`${btnSecondary} py-1 px-2.5 min-h-[30px] text-[12px] shrink-0`}
                    >
                      <Truck className="w-3.5 h-3.5" />
                      Update
                    </button>
                  ) : (
                    <span className="text-[12px] text-ink-secondary shrink-0">
                      {d.proofImageUrl ? 'Proof saved' : d.recipientName || 'Done'}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
