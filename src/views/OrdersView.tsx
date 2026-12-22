import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, Copy, Plus, Search, Trash2 } from 'lucide-react';
import type {
  CategoryNode,
  CustomerWithStats,
  Order,
  OrderDetailResponse,
  ProductWithVariants,
  RepeatOrderTemplate,
} from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import {
  apiRequest,
  formatDate,
  formatDateTime,
  formatMoney,
  humanizeLabel,
  makeIdempotencyKey,
} from '../lib/api.ts';
import { calculateOrderTax } from '../../shared/localization.ts';
import { DEFAULT_COUNTRY_CODE } from '../../shared/countries.ts';
import {
  btnDanger,
  btnPrimary,
  btnSecondary,
  Drawer,
  EmptyState,
  ErrorBanner,
  inputClass,
  labelClass,
  PageHeader,
  StatusText,
  TableSkeleton,
} from '../components/ui.tsx';

export function OrdersView({
  externalOrderId,
  clearExternalOrderId,
  externalCreateOpen,
  clearExternalCreateOpen,
}: {
  externalOrderId?: string | null;
  clearExternalOrderId?: () => void;
  externalCreateOpen?: boolean;
  clearExternalCreateOpen?: () => void;
}) {
  const { user, shop, syncVersion, toast } = useAuth();
  const canCreate = user?.role === 'owner' || user?.role === 'sales';
  const shopCurrency = shop?.currency || 'INR';
  const shopLocale = shop?.locale || 'en-IN';
  const dateFormat = shop?.dateFormat || 'DD/MM/YYYY';
  const timezone = shop?.timezone || 'Asia/Kolkata';

  const [orders, setOrders] = useState<Order[]>([]);
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'amount_desc' | 'amount_asc'>('newest');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [detail, setDetail] = useState<OrderDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [templates, setTemplates] = useState<RepeatOrderTemplate[]>([]);

  // Create order form data
  const [customers, setCustomers] = useState<CustomerWithStats[]>([]);
  const [products, setProducts] = useState<ProductWithVariants[]>([]);
  const [categoryTree, setCategoryTree] = useState<CategoryNode[]>([]);
  const [customerId, setCustomerId] = useState('');
  const [deliveryAddressId, setDeliveryAddressId] = useState('');
  const [selectedLines, setSelectedLines] = useState<Array<{ variantId: string; quantity: number }>>([]);
  const [pickCategory, setPickCategory] = useState('all');
  const [pickSubcategory, setPickSubcategory] = useState('all');
  const [pickProductId, setPickProductId] = useState('');
  const [pickVariantId, setPickVariantId] = useState('');
  const [discountType, setDiscountType] = useState<'none' | 'percentage' | 'fixed'>('none');
  const [discountValue, setDiscountValue] = useState('0');
  const [orderNotes, setOrderNotes] = useState('');
  const [confirmNow, setConfirmNow] = useState(true);
  const [idemKey, setIdemKey] = useState(makeIdempotencyKey);
  const [saving, setSaving] = useState(false);

  const loadOrders = useCallback(async () => {
    try {
      setError('');
      const params = new URLSearchParams();
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (search.trim()) params.set('search', search.trim());
      const res = await apiRequest<{ items: Order[] }>(`/orders?${params.toString()}`);
      setOrders(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load orders.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders, syncVersion]);

  const openOrderDetail = useCallback(
    async (id: string) => {
      setCreateOpen(false);
      setDetailLoading(true);
      try {
        const res = await apiRequest<OrderDetailResponse>(`/orders/${id}`);
        setDetail(res);
      } catch (err) {
        toast('error', 'Could not open order', err instanceof Error ? err.message : 'Error.');
      } finally {
        setDetailLoading(false);
      }
    },
    [toast]
  );

  // Sync open drawer when live SSE event fires
  useEffect(() => {
    if (detail?.order.id) {
      void openOrderDetail(detail.order.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncVersion]);

  useEffect(() => {
    if (externalOrderId) {
      void openOrderDetail(externalOrderId);
      clearExternalOrderId?.();
    }
  }, [externalOrderId, openOrderDetail, clearExternalOrderId]);

  const openCreateDrawer = useCallback(async () => {
    setDetail(null);
    setCreateOpen(true);
    setIdemKey(makeIdempotencyKey());
    try {
      const [custRes, prodRes, catRes] = await Promise.all([
        apiRequest<CustomerWithStats[]>('/customers'),
        apiRequest<{ items: ProductWithVariants[] }>('/products?limit=400'),
        apiRequest<CategoryNode[]>('/categories'),
      ]);
      setCustomers(custRes);
      setProducts(prodRes.items);
      setCategoryTree(catRes);
      if (!customerId && custRes[0]) {
        setCustomerId(custRes[0].id);
        const defAddr = custRes[0].addresses.find((a) => a.isDefault) || custRes[0].addresses[0];
        setDeliveryAddressId(defAddr?.id || '');
      }
      if (!pickProductId && prodRes.items[0]) {
        setPickProductId(prodRes.items[0].id);
        const firstActive = prodRes.items[0].variants.find((v) => v.isActive) || prodRes.items[0].variants[0];
        if (firstActive) setPickVariantId(firstActive.id);
      }
    } catch (err) {
      toast('error', 'Unable to load catalog', err instanceof Error ? err.message : 'Error.');
    }
  }, [customerId, pickProductId, toast]);

  useEffect(() => {
    if (externalCreateOpen && canCreate) {
      void openCreateDrawer();
      clearExternalCreateOpen?.();
    }
  }, [externalCreateOpen, canCreate, openCreateDrawer, clearExternalCreateOpen]);

  const openTemplates = async () => {
    setTemplatesOpen(true);
    try {
      const res = await apiRequest<RepeatOrderTemplate[]>('/orders/templates');
      setTemplates(res);
    } catch (err) {
      toast('error', 'Failed to load templates', err instanceof Error ? err.message : 'Error.');
    }
  };

  const applyTemplate = async (tpl: RepeatOrderTemplate) => {
    setTemplatesOpen(false);
    await openCreateDrawer();
    setCustomerId(tpl.customerId);
    const matchedCust = customers.find((c) => c.id === tpl.customerId);
    const defAddr = matchedCust?.addresses.find((a) => a.isDefault) || matchedCust?.addresses[0];
    if (defAddr) setDeliveryAddressId(defAddr.id);
    setSelectedLines(tpl.items.map((i) => ({ variantId: i.variantId, quantity: i.quantity })));
    setDiscountType(tpl.discountType);
    setDiscountValue(String(tpl.discountValue));
    setOrderNotes(tpl.notes);
    toast('info', 'Template applied', `Loaded "${tpl.name}". Review quantities before submitting.`);
  };

  const selectedCustomer = customers.find((c) => c.id === customerId) || null;
  const activePickCategory = categoryTree.find((c) => c.name === pickCategory);
  const filteredPickProducts = products.filter((p) => {
    if (pickCategory !== 'all' && p.category.toLowerCase() !== pickCategory.toLowerCase()) return false;
    if (pickSubcategory !== 'all' && (p.subcategory || '').toLowerCase() !== pickSubcategory.toLowerCase()) return false;
    return true;
  });
  const activePickProduct = filteredPickProducts.find((p) => p.id === pickProductId) || filteredPickProducts[0] || null;
  const activeProductVariants = (activePickProduct?.variants || []).filter((v) => v.isActive);

  useEffect(() => {
    if (selectedCustomer && !selectedCustomer.addresses.some((a) => a.id === deliveryAddressId)) {
      const defAddr = selectedCustomer.addresses.find((a) => a.isDefault) || selectedCustomer.addresses[0];
      setDeliveryAddressId(defAddr?.id || '');
    }
  }, [selectedCustomer, deliveryAddressId]);

  const allVariants = products.flatMap((p) =>
    p.variants
      .filter((v) => v.isActive)
      .map((v) => ({ ...v, productName: p.name }))
  );

  const addLine = () => {
    if (!pickVariantId) return;
    setSelectedLines((prev) => {
      const existing = prev.find((l) => l.variantId === pickVariantId);
      if (existing) {
        return prev.map((l) => (l.variantId === pickVariantId ? { ...l, quantity: l.quantity + 1 } : l));
      }
      return [...prev, { variantId: pickVariantId, quantity: 1 }];
    });
  };

  const previewSubtotal = selectedLines.reduce((sum, line) => {
    const v = allVariants.find((x) => x.id === line.variantId);
    return sum + (v ? v.sellingPrice * line.quantity : 0);
  }, 0);
  const discNum = Math.max(0, Number(discountValue) || 0);
  const previewDiscount =
    discountType === 'percentage'
      ? previewSubtotal * (discNum / 100)
      : discountType === 'fixed'
        ? Math.min(previewSubtotal, discNum)
        : 0;
  const selectedDeliveryAddr =
    selectedCustomer?.addresses.find((a) => a.id === deliveryAddressId) ||
    selectedCustomer?.addresses.find((a) => a.isDefault) ||
    selectedCustomer?.addresses[0];
  const previewTaxable = Math.max(0, previewSubtotal - previewDiscount);
  const previewTaxCalc = calculateOrderTax({
    taxableAmount: previewTaxable,
    shop: shop || {
      countryCode: DEFAULT_COUNTRY_CODE,
      taxRatePercent: 18,
      gstEnabled: true,
      gstRegistered: true,
    },
    deliveryCountryCode: selectedDeliveryAddr?.countryCode || selectedCustomer?.countryCode || shop?.countryCode,
    deliveryState: selectedDeliveryAddr?.state,
  });
  const previewTax = previewTaxCalc.taxAmount;
  const previewTotal = previewTaxable + previewTax;

  const handleSubmitOrder = async (e: FormEvent) => {
    e.preventDefault();
    if (!customerId || selectedLines.length === 0) {
      toast('error', 'Missing details', 'Select a customer and add at least one product SKU.');
      return;
    }
    setSaving(true);
    try {
      const created = await apiRequest<{ order: Order }>('/orders', {
        method: 'POST',
        headers: { 'Idempotency-Key': idemKey },
        body: {
          customerId,
          deliveryAddressId: deliveryAddressId || undefined,
          items: selectedLines,
          discountType,
          discountValue: discNum,
          notes: orderNotes.trim(),
          confirmImmediately: confirmNow,
          idempotencyKey: idemKey,
        },
      });
      toast(
        'success',
        `${created.order.orderNumber} ${confirmNow ? 'confirmed' : 'created'}`,
        confirmNow ? 'Stock reserved and sent to picking queue.' : 'Saved as pending confirmation.'
      );
      setCreateOpen(false);
      setSelectedLines([]);
      setDiscountType('none');
      setDiscountValue('0');
      setOrderNotes('');
      await loadOrders();
      await openOrderDetail(created.order.id);
    } catch (err) {
      toast('error', 'Order rejected', err instanceof Error ? err.message : 'Unable to create order.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmOrder = async (id: string) => {
    try {
      await apiRequest(`/orders/${id}/confirm`, { method: 'POST' });
      toast('success', 'Order confirmed', 'Stock reserved and queued for picking.');
      await loadOrders();
      await openOrderDetail(id);
    } catch (err) {
      toast('error', 'Confirmation failed', err instanceof Error ? err.message : 'Insufficient stock.');
    }
  };

  const handleCancelOrder = async (id: string) => {
    try {
      await apiRequest(`/orders/${id}/cancel`, {
        method: 'POST',
        body: { reason: 'Cancelled from order workspace' },
      });
      toast('info', 'Order cancelled', 'Any active stock reservations have been released.');
      await loadOrders();
      await openOrderDetail(id);
    } catch (err) {
      toast('error', 'Cannot cancel', err instanceof Error ? err.message : 'Error.');
    }
  };

  const sortedOrders = [...orders].sort((a, b) => {
    switch (sortBy) {
      case 'oldest':
        return a.createdAt.localeCompare(b.createdAt);
      case 'amount_desc':
        return b.totalAmount - a.totalAmount;
      case 'amount_asc':
        return a.totalAmount - b.totalAmount;
      default:
        return b.createdAt.localeCompare(a.createdAt);
    }
  });

  const statusTabs = [
    ['all', 'All'],
    ['pending_confirmation', 'Pending'],
    ['confirmed', 'Confirmed'],
    ['picking', 'Picking'],
    ['packed', 'Packed'],
    ['dispatched', 'Dispatched'],
    ['delivered', 'Delivered'],
    ['returned', 'Returned'],
    ['cancelled', 'Cancelled'],
  ];

  const templatesDrawer = (
    <Drawer
      open={templatesOpen}
      title="Repeat order templates"
      subtitle="Load saved replenishment baskets into a new order"
      onClose={() => setTemplatesOpen(false)}
      width="max-w-md"
    >
      {templates.length === 0 ? (
        <EmptyState title="No templates saved" description="Templates can be created through the API or saved from recurring orders." />
      ) : (
        <div className="divide-y divide-line border border-line rounded-lg">
          {templates.map((tpl) => (
            <div key={tpl.id} className="p-4 space-y-2">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[14px] font-semibold text-ink">{tpl.name}</p>
                  <p className="text-[12.5px] text-ink-secondary">{tpl.customerName}</p>
                </div>
                <button
                  onClick={() => applyTemplate(tpl)}
                  className={`${btnSecondary} py-1 px-3 min-h-[32px] text-[12px]`}
                >
                  Use template
                </button>
              </div>
              <ul className="text-[12.5px] font-mono text-ink-secondary space-y-0.5">
                {tpl.items.map((i) => (
                  <li key={i.variantId}>
                    {i.quantity} × {i.sku} - {i.productName}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </Drawer>
  );

  // Inline Create Order Workspace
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
            Back to orders
          </button>
          <PageHeader
            title="Create customer order"
            subtitle="Pricing, discounts, and tax are calculated automatically when saved."
            actions={
              <button type="button" onClick={openTemplates} className={btnSecondary}>
                <Copy className="w-4 h-4" />
                Templates
              </button>
            }
          />
        </div>

        <form id="create-order-form" onSubmit={handleSubmitOrder} className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
          {/* Left column: customer, catalog picker, lines, discount/notes */}
          <div className="lg:col-span-2 space-y-5">
            <section className="border border-line rounded-lg bg-surface p-5 space-y-4">
              <h2 className="text-[15px] font-semibold text-ink">Customer &amp; delivery</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className={labelClass}>Customer</label>
                  <select
                    required
                    value={customerId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setCustomerId(nextId);
                      const nextCust = customers.find((c) => c.id === nextId);
                      const defAddr = nextCust?.addresses.find((a) => a.isDefault) || nextCust?.addresses[0];
                      setDeliveryAddressId(defAddr?.id || '');
                    }}
                    className={inputClass}
                  >
                    <option value="">Select customer...</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} - {c.phone}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelClass}>Delivery address</label>
                  <select
                    required
                    disabled={!selectedCustomer || selectedCustomer.addresses.length === 0}
                    value={deliveryAddressId}
                    onChange={(e) => setDeliveryAddressId(e.target.value)}
                    className={`${inputClass} disabled:opacity-50`}
                  >
                    {!selectedCustomer ? (
                      <option value="">Select a customer first...</option>
                    ) : selectedCustomer.addresses.length === 0 ? (
                      <option value="">No saved addresses</option>
                    ) : (
                      selectedCustomer.addresses.map((addr) => (
                        <option key={addr.id} value={addr.id}>
                          {addr.label}: {addr.line1}, {addr.city}
                          {addr.isDefault ? ' (Default)' : ''}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              </div>
            </section>

            <section className="border border-line rounded-lg bg-surface p-5 space-y-4">
              <h2 className="text-[15px] font-semibold text-ink">Order items</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11.5px] text-ink-secondary mb-1">Category</label>
                  <select
                    value={pickCategory}
                    onChange={(e) => {
                      const nextCat = e.target.value;
                      setPickCategory(nextCat);
                      setPickSubcategory('all');
                      const nextProds = products.filter(
                        (p) => nextCat === 'all' || p.category.toLowerCase() === nextCat.toLowerCase()
                      );
                      setPickProductId(nextProds[0]?.id || '');
                      const firstVar = nextProds[0]?.variants.find((v) => v.isActive) || nextProds[0]?.variants[0];
                      setPickVariantId(firstVar?.id || '');
                    }}
                    className={inputClass}
                  >
                    <option value="all">All categories</option>
                    {categoryTree.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11.5px] text-ink-secondary mb-1">Subcategory</label>
                  <select
                    value={pickSubcategory}
                    disabled={pickCategory === 'all' || !activePickCategory?.subcategories.length}
                    onChange={(e) => {
                      const nextSub = e.target.value;
                      setPickSubcategory(nextSub);
                      const nextProds = products.filter((p) => {
                        if (pickCategory !== 'all' && p.category.toLowerCase() !== pickCategory.toLowerCase()) return false;
                        if (nextSub !== 'all' && (p.subcategory || '').toLowerCase() !== nextSub.toLowerCase()) return false;
                        return true;
                      });
                      setPickProductId(nextProds[0]?.id || '');
                      const firstVar = nextProds[0]?.variants.find((v) => v.isActive) || nextProds[0]?.variants[0];
                      setPickVariantId(firstVar?.id || '');
                    }}
                    className={`${inputClass} disabled:opacity-50`}
                  >
                    <option value="all">All subcategories</option>
                    {(activePickCategory?.subcategories || []).map((s) => (
                      <option key={s.id} value={s.name}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11.5px] text-ink-secondary mb-1">
                    Product ({filteredPickProducts.length})
                  </label>
                  <select
                    value={activePickProduct?.id || ''}
                    onChange={(e) => {
                      const nextProdId = e.target.value;
                      setPickProductId(nextProdId);
                      const nextProd = filteredPickProducts.find((p) => p.id === nextProdId);
                      const firstVar = nextProd?.variants.find((v) => v.isActive) || nextProd?.variants[0];
                      setPickVariantId(firstVar?.id || '');
                    }}
                    className={inputClass}
                  >
                    {filteredPickProducts.length === 0 ? (
                      <option value="">No products in this filter</option>
                    ) : (
                      filteredPickProducts.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} - {p.brand} ({p.totalAvailable} avail)
                        </option>
                      ))
                    )}
                  </select>
                </div>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <select
                  value={pickVariantId}
                  onChange={(e) => setPickVariantId(e.target.value)}
                  className={`${inputClass} flex-1 font-mono text-[12.5px]`}
                >
                  {activeProductVariants.length === 0 ? (
                    <option value="">No active variants</option>
                  ) : (
                    activeProductVariants.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.sku} · {v.size}/{v.color} · {formatMoney(v.sellingPrice, shopCurrency, shopLocale)}/{v.unit} ({v.availableStock} avail)
                      </option>
                    ))
                  )}
                </select>
                <button
                  type="button"
                  disabled={!pickVariantId}
                  onClick={addLine}
                  className={btnSecondary}
                >
                  <Plus className="w-4 h-4" />
                  Add item
                </button>
              </div>

              {selectedLines.length === 0 ? (
                <p className="text-[13px] text-ink-secondary py-3 border-t border-line">
                  No line items added yet. Choose a product and SKU variant above to build this order.
                </p>
              ) : (
                <div className="border border-line rounded-lg divide-y divide-line">
                  {selectedLines.map((line) => {
                    const v = allVariants.find((x) => x.id === line.variantId);
                    if (!v) return null;
                    const exceeds = line.quantity > v.availableStock;
                    return (
                      <div key={line.variantId} className="p-3.5 flex items-center justify-between gap-3 text-[13px]">
                        <div className="min-w-0">
                          <p className="font-medium text-ink truncate">{v.productName}</p>
                          <p className="font-mono text-[11.5px] text-ink-secondary">
                            {v.sku} · {formatMoney(v.sellingPrice, shopCurrency, shopLocale)} · {v.availableStock} avail
                          </p>
                          {exceeds && (
                            <p className="text-[11.5px] text-red-700 dark:text-red-400 mt-0.5">
                              Exceeds available stock ({v.availableStock})
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <input
                            type="number"
                            min={1}
                            value={line.quantity}
                            onChange={(e) =>
                              setSelectedLines((prev) =>
                                prev.map((l) =>
                                  l.variantId === line.variantId
                                    ? { ...l, quantity: Math.max(1, Number(e.target.value) || 1) }
                                    : l
                                )
                              )
                            }
                            className={`${inputClass} w-20 font-mono text-right`}
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedLines((prev) => prev.filter((l) => l.variantId !== line.variantId))
                            }
                            className="p-2 text-ink-secondary hover:text-red-600 cursor-pointer"
                            aria-label="Remove item"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="border border-line rounded-lg bg-surface p-5 space-y-4">
              <h2 className="text-[15px] font-semibold text-ink">Discounts &amp; notes</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className={labelClass}>
                    Discount type (max {user?.role === 'owner' ? shop?.maxOwnerDiscountPercent : shop?.maxSalesDiscountPercent}%)
                  </label>
                  <select
                    value={discountType}
                    onChange={(e) => setDiscountType(e.target.value as typeof discountType)}
                    className={inputClass}
                  >
                    <option value="none">No discount</option>
                    <option value="percentage">Percentage (%)</option>
                    <option value="fixed">Fixed amount</option>
                  </select>
                </div>
                <div>
                  <label className={labelClass}>Discount value</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    disabled={discountType === 'none'}
                    value={discountValue}
                    onChange={(e) => setDiscountValue(e.target.value)}
                    className={`${inputClass} font-mono`}
                  />
                </div>
              </div>

              <div>
                <label className={labelClass}>Order notes</label>
                <textarea
                  rows={2}
                  value={orderNotes}
                  onChange={(e) => setOrderNotes(e.target.value)}
                  placeholder="Packaging instructions, delivery window, etc."
                  className={inputClass}
                />
              </div>

              <label className="flex items-center gap-2.5 text-[13.5px] text-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmNow}
                  onChange={(e) => setConfirmNow(e.target.checked)}
                  className="w-4 h-4 accent-indigo-700"
                />
                Confirm immediately and reserve stock
              </label>
            </section>
          </div>

          {/* Right sticky summary card */}
          <aside className="border border-line rounded-lg bg-surface p-5 space-y-4 lg:sticky lg:top-6">
            <h2 className="text-[15px] font-semibold text-ink">Order summary</h2>
            <div className="space-y-2 text-[13px]">
              <div className="flex justify-between text-ink-secondary">
                <span>Items</span>
                <span className="font-mono tabular-nums">
                  {selectedLines.reduce((sum, l) => sum + l.quantity, 0)} unit(s)
                </span>
              </div>
              <div className="flex justify-between text-ink-secondary">
                <span>Estimated subtotal</span>
                <span className="font-mono tabular-nums">{formatMoney(previewSubtotal, shopCurrency, shopLocale)}</span>
              </div>
              {previewDiscount > 0 && (
                <div className="flex justify-between text-ink-secondary">
                  <span>Discount</span>
                  <span className="font-mono tabular-nums">−{formatMoney(previewDiscount, shopCurrency, shopLocale)}</span>
                </div>
              )}
              {previewTaxCalc.taxBreakdown.taxType === 'gst_intrastate' ? (
                <>
                  <div className="flex justify-between text-ink-secondary">
                    <span>CGST ({previewTaxCalc.taxBreakdown.cgstRatePercent}%)</span>
                    <span className="font-mono tabular-nums">
                      {formatMoney(previewTaxCalc.taxBreakdown.cgstAmount || 0, shopCurrency, shopLocale)}
                    </span>
                  </div>
                  <div className="flex justify-between text-ink-secondary">
                    <span>SGST ({previewTaxCalc.taxBreakdown.sgstRatePercent}%)</span>
                    <span className="font-mono tabular-nums">
                      {formatMoney(previewTaxCalc.taxBreakdown.sgstAmount || 0, shopCurrency, shopLocale)}
                    </span>
                  </div>
                </>
              ) : previewTaxCalc.taxBreakdown.taxType === 'gst_interstate' ? (
                <div className="flex justify-between text-ink-secondary">
                  <span>IGST ({previewTaxCalc.taxRatePercent}%)</span>
                  <span className="font-mono tabular-nums">{formatMoney(previewTax, shopCurrency, shopLocale)}</span>
                </div>
              ) : previewTaxCalc.taxBreakdown.taxType === 'export_zero' ? (
                <div className="flex justify-between text-ink-secondary">
                  <span>GST (Export zero-rated)</span>
                  <span className="font-mono tabular-nums">{formatMoney(0, shopCurrency, shopLocale)}</span>
                </div>
              ) : (
                <div className="flex justify-between text-ink-secondary">
                  <span>Tax ({previewTaxCalc.taxRatePercent}%)</span>
                  <span className="font-mono tabular-nums">{formatMoney(previewTax, shopCurrency, shopLocale)}</span>
                </div>
              )}
              <div className="flex justify-between pt-3 border-t border-line text-[15px] font-semibold text-ink">
                <span>Estimated total</span>
                <span className="font-mono tabular-nums">{formatMoney(previewTotal, shopCurrency, shopLocale)}</span>
              </div>
              <p className="text-[11.5px] font-mono text-ink-secondary pt-1">
                Idempotency key: {idemKey.slice(0, 18)}…
              </p>
            </div>
            <div className="flex flex-col gap-2 pt-2 border-t border-line">
              <button
                type="submit"
                disabled={saving || selectedLines.length === 0}
                className={`${btnPrimary} w-full justify-center`}
              >
                {saving ? 'Submitting...' : confirmNow ? 'Create & reserve stock' : 'Save order'}
              </button>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className={`${btnSecondary} w-full justify-center`}
              >
                Cancel
              </button>
            </div>
          </aside>
        </form>

        {templatesDrawer}
      </div>
    );
  }

  // Inline Order Detail View
  if (detail || detailLoading) {
    return (
      <div className="space-y-5">
        <button
          type="button"
          onClick={() => setDetail(null)}
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-secondary hover:text-ink cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to orders
        </button>

        {detailLoading && !detail ? (
          <TableSkeleton rows={5} />
        ) : detail ? (() => {
          const ordCur = detail.order.currency || shopCurrency;
          const ordLoc = detail.order.locale || shopLocale;
          const tb = detail.order.taxBreakdown;
          return (
            <>
              <PageHeader
                title={detail.order.orderNumber}
                subtitle={`${detail.order.customerName}${detail.order.invoiceNumber ? ` · ${detail.order.invoiceNumber}` : ''} · ${formatDateTime(detail.order.createdAt, dateFormat, timezone)}`}
                actions={
                  canCreate ? (
                    <>
                      {!['dispatched', 'out_for_delivery', 'delivered', 'returned', 'cancelled'].includes(
                        detail.order.status
                      ) && (
                        <button onClick={() => handleCancelOrder(detail.order.id)} className={btnDanger}>
                          Cancel order
                        </button>
                      )}
                      {['draft', 'pending_confirmation'].includes(detail.order.status) && (
                        <button onClick={() => handleConfirmOrder(detail.order.id)} className={btnPrimary}>
                          Confirm &amp; reserve stock
                        </button>
                      )}
                    </>
                  ) : undefined
                }
              />

              <section className="grid grid-cols-1 sm:grid-cols-3 border border-line rounded-lg bg-surface divide-y sm:divide-y-0 sm:divide-x divide-line">
                <div className="p-4">
                  <p className="text-[12px] text-ink-secondary">Current status</p>
                  <div className="mt-1">
                    <StatusText status={detail.order.status} className="text-[15px]" />
                  </div>
                </div>
                <div className="p-4">
                  <p className="text-[12px] text-ink-secondary">Sales rep</p>
                  <p className="mt-1 text-[15px] font-medium text-ink">{detail.order.assignedSalesName}</p>
                </div>
                <div className="p-4">
                  <p className="text-[12px] text-ink-secondary">Total payable</p>
                  <p className="mt-1 text-[20px] font-mono font-semibold tabular-nums text-ink">
                    {formatMoney(detail.order.totalAmount, ordCur, ordLoc)}
                  </p>
                </div>
              </section>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
                <div className="lg:col-span-2 space-y-5">
                  <section className="border border-line rounded-lg bg-surface p-5 space-y-3">
                    <h2 className="text-[15px] font-semibold text-ink">Line items</h2>
                    <div className="border border-line rounded-lg overflow-x-auto">
                      <table className="w-full text-left border-collapse text-[13px]">
                        <thead>
                          <tr className="border-b border-line text-[12px] text-ink-secondary font-medium">
                            <th className="py-2.5 px-3">Item</th>
                            <th className="py-2.5 px-3 text-right">Qty</th>
                            <th className="py-2.5 px-3 text-right">Picked</th>
                            <th className="py-2.5 px-3 text-right">Line total</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                          {detail.items.map((item) => (
                            <tr key={item.id}>
                              <td className="py-2.5 px-3">
                                <p className="font-medium text-ink">{item.productName}</p>
                                <p className="font-mono text-[11.5px] text-ink-secondary">
                                  {item.sku} · {item.variantLabel}
                                </p>
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums">{item.quantity}</td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums text-ink-secondary">
                                {item.pickedQuantity}/{item.quantity}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums text-ink">
                                {formatMoney(item.lineTotal, ordCur, ordLoc)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="pt-2 space-y-1.5 text-[13px] max-w-xs ml-auto">
                      <div className="flex justify-between text-ink-secondary">
                        <span>Subtotal</span>
                        <span className="font-mono tabular-nums">{formatMoney(detail.order.subtotal, ordCur, ordLoc)}</span>
                      </div>
                      {detail.order.discountAmount > 0 && (
                        <div className="flex justify-between text-ink-secondary">
                          <span>Discount</span>
                          <span className="font-mono tabular-nums">
                            −{formatMoney(detail.order.discountAmount, ordCur, ordLoc)}
                          </span>
                        </div>
                      )}
                      {tb?.taxType === 'gst_intrastate' ? (
                        <>
                          <div className="flex justify-between text-ink-secondary">
                            <span>CGST ({tb.cgstRatePercent}%)</span>
                            <span className="font-mono tabular-nums">{formatMoney(tb.cgstAmount || 0, ordCur, ordLoc)}</span>
                          </div>
                          <div className="flex justify-between text-ink-secondary">
                            <span>SGST ({tb.sgstRatePercent}%)</span>
                            <span className="font-mono tabular-nums">{formatMoney(tb.sgstAmount || 0, ordCur, ordLoc)}</span>
                          </div>
                        </>
                      ) : tb?.taxType === 'gst_interstate' ? (
                        <div className="flex justify-between text-ink-secondary">
                          <span>IGST ({tb.igstRatePercent ?? detail.order.taxRatePercent}%)</span>
                          <span className="font-mono tabular-nums">{formatMoney(tb.igstAmount ?? detail.order.taxAmount, ordCur, ordLoc)}</span>
                        </div>
                      ) : tb?.taxType === 'export_zero' ? (
                        <div className="flex justify-between text-ink-secondary">
                          <span>GST (Export zero-rated)</span>
                          <span className="font-mono tabular-nums">{formatMoney(0, ordCur, ordLoc)}</span>
                        </div>
                      ) : (
                        <div className="flex justify-between text-ink-secondary">
                          <span>Tax ({detail.order.taxRatePercent}%)</span>
                          <span className="font-mono tabular-nums">{formatMoney(detail.order.taxAmount, ordCur, ordLoc)}</span>
                        </div>
                      )}
                      {tb?.placeOfSupply && (
                        <div className="flex justify-between text-[11.5px] text-ink-secondary">
                          <span>Place of supply</span>
                          <span>{tb.placeOfSupply}</span>
                        </div>
                      )}
                      <div className="flex justify-between pt-2 border-t border-line font-semibold text-ink">
                        <span>Total</span>
                        <span className="font-mono tabular-nums">{formatMoney(detail.order.totalAmount, ordCur, ordLoc)}</span>
                      </div>
                    </div>
                  </section>

                  {detail.reservations.length > 0 && (
                    <section className="border border-line rounded-lg bg-surface p-5 space-y-3">
                      <h2 className="text-[15px] font-semibold text-ink">Stock reservations</h2>
                      <ul className="divide-y divide-line border border-line rounded-lg text-[13px]">
                        {detail.reservations.map((r) => (
                          <li key={r.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                            <span className="font-mono text-[12px] text-ink">
                              {r.sku} · {r.quantity} unit(s)
                            </span>
                            <StatusText status={r.status} className="text-[12px]" />
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                </div>

                <div className="space-y-5">
                  <section className="border border-line rounded-lg bg-surface p-5 space-y-4 text-[13px]">
                    <div>
                      <p className="text-[12px] font-medium text-ink-secondary mb-1">Delivery address</p>
                      <p className="font-medium text-ink">{detail.order.customerName}</p>
                      <p className="text-ink-secondary mt-0.5">
                        {[
                          detail.order.deliveryAddress.line1,
                          detail.order.deliveryAddress.area,
                          detail.order.deliveryAddress.city,
                          detail.order.deliveryAddress.state,
                        ]
                          .filter(Boolean)
                          .join(', ')}{' '}
                        {detail.order.deliveryAddress.postalCode}
                        {detail.order.deliveryAddress.country ? `, ${detail.order.deliveryAddress.country}` : ''}
                      </p>
                      <p className="font-mono text-[12px] text-ink-secondary mt-1">{detail.order.customerPhone}</p>
                    </div>
                    {detail.delivery && (
                      <div className="pt-4 border-t border-line">
                        <p className="text-[12px] font-medium text-ink-secondary mb-1">Dispatch &amp; tracking</p>
                        <StatusText status={detail.delivery.status} />
                        {detail.delivery.carrier && (
                          <p className="text-ink-secondary mt-1">
                            {detail.delivery.carrier}
                            {detail.delivery.trackingRef ? ` · ${detail.delivery.trackingRef}` : ''}
                          </p>
                        )}
                        {detail.delivery.recipientName && (
                          <p className="text-ink-secondary mt-0.5">Signed by {detail.delivery.recipientName}</p>
                        )}
                      </div>
                    )}
                    {detail.order.notes && (
                      <div className="pt-4 border-t border-line">
                        <p className="text-[12px] font-medium text-ink-secondary mb-1">Order notes</p>
                        <p className="text-ink-secondary">{detail.order.notes}</p>
                      </div>
                    )}
                  </section>

                  <section className="border border-line rounded-lg bg-surface p-5 space-y-3">
                    <h2 className="text-[15px] font-semibold text-ink">Order timeline</h2>
                    <ol className="space-y-3">
                      {[...detail.order.statusHistory].reverse().map((evt, idx) => (
                        <li key={idx} className="flex items-start justify-between gap-3 text-[13px] pb-3 border-b border-line last:border-b-0 last:pb-0">
                          <div className="min-w-0">
                            <p className="font-medium text-ink">{humanizeLabel(evt.status)}</p>
                            <p className="text-ink-secondary">{evt.note}</p>
                            <p className="text-[11.5px] text-ink-secondary mt-0.5">{evt.actorName}</p>
                          </div>
                          <span className="text-[11.5px] font-mono text-ink-secondary whitespace-nowrap">
                            {formatDateTime(evt.timestamp, dateFormat, timezone)}
                          </span>
                        </li>
                      ))}
                    </ol>
                  </section>
                </div>
              </div>
            </>
          );
        })() : null}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Orders"
        subtitle="Create customer orders, reserve stock, and track status from intake to delivery."
        actions={
          canCreate && (
            <>
              <button onClick={openTemplates} className={btnSecondary}>
                <Copy className="w-4 h-4" />
                Templates
              </button>
              <button onClick={openCreateDrawer} className={btnPrimary}>
                <Plus className="w-4 h-4" />
                Create order
              </button>
            </>
          )
        }
      />

      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-1 p-1 bg-surface-muted rounded-md overflow-x-auto">
          {statusTabs.map(([k, lbl]) => (
            <button
              key={k}
              onClick={() => setStatusFilter(k)}
              className={`px-3 py-1.5 text-[12.5px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                statusFilter === k ? 'bg-surface text-ink shadow-xs' : 'text-ink-secondary hover:text-ink'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-ink-secondary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search order number, customer, or phone..."
              className={`${inputClass} pl-9`}
            />
          </div>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            aria-label="Sort orders"
            className={`${inputClass} sm:w-52`}
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="amount_desc">Total: high to low</option>
            <option value="amount_asc">Total: low to high</option>
          </select>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={loadOrders} />}

      {loading ? (
        <TableSkeleton rows={7} />
      ) : orders.length === 0 ? (
        <EmptyState
          title="No orders found"
          description="Try selecting another status filter or create a new customer order."
          action={
            canCreate ? (
              <button onClick={openCreateDrawer} className={btnPrimary}>
                Create order
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="border border-line rounded-lg bg-surface">
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line text-[12px] text-ink-secondary font-medium">
                  <th className="py-3 px-4">Order</th>
                  <th className="py-3 px-3">Customer</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3">Sales rep</th>
                  <th className="py-3 px-3">Date</th>
                  <th className="py-3 px-4 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-[13.5px]">
                {sortedOrders.map((o) => (
                  <tr
                    key={o.id}
                    onClick={() => openOrderDetail(o.id)}
                    className="hover:bg-surface-muted/60 transition-colors cursor-pointer h-[46px]"
                  >
                    <td className="px-4 font-mono text-[13px] font-medium text-ink whitespace-nowrap">
                      {o.orderNumber}
                    </td>
                    <td className="px-3">
                      <p className="text-ink truncate max-w-[200px]">{o.customerName}</p>
                    </td>
                    <td className="px-3">
                      <StatusText status={o.status} />
                    </td>
                    <td className="px-3 text-ink-secondary whitespace-nowrap">{o.assignedSalesName}</td>
                    <td className="px-3 text-[12.5px] text-ink-secondary whitespace-nowrap">
                      {formatDate(o.createdAt, dateFormat, timezone)}
                    </td>
                    <td className="px-4 text-right font-mono tabular-nums text-ink whitespace-nowrap">
                      {formatMoney(o.totalAmount, o.currency || shopCurrency, o.locale || shopLocale)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="lg:hidden divide-y divide-line">
            {sortedOrders.map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => openOrderDetail(o.id)}
                className="w-full text-left px-4 py-3.5 space-y-1.5 hover:bg-surface-muted/60 transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-3">
                  <p className="font-mono text-[13px] font-medium text-ink truncate">{o.orderNumber}</p>
                  <StatusText status={o.status} className="text-[12px]" />
                </div>
                <p className="text-[13px] text-ink truncate">{o.customerName}</p>
                <div className="flex items-center justify-between gap-3 text-[12px] text-ink-secondary">
                  <span className="truncate">
                    {o.assignedSalesName} · {formatDate(o.createdAt, dateFormat, timezone)}
                  </span>
                  <span className="font-mono tabular-nums text-ink shrink-0">
                    {formatMoney(o.totalAmount, o.currency || shopCurrency, o.locale || shopLocale)}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {templatesDrawer}
    </div>
  );
}
