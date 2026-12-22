import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Archive, ArrowLeft, ChevronLeft, ChevronRight, Plus, Search, Upload } from 'lucide-react';
import type { CategoryNode, ProductWithVariants } from '../../shared/types.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { apiRequest, fileToDataUrl, formatMoney } from '../lib/api.ts';
import {
  btnPrimary,
  btnSecondary,
  EmptyState,
  ErrorBanner,
  inputClass,
  labelClass,
  PageHeader,
  ProductThumb,
  TableSkeleton,
} from '../components/ui.tsx';

interface NewVariantDraft {
  sku: string;
  size: string;
  color: string;
  unit: string;
  sellingPrice: string;
  costPrice: string;
  physicalStock: string;
  reorderLevel: string;
}

const emptyVariant = (): NewVariantDraft => ({
  sku: '',
  size: 'Standard',
  color: '',
  unit: 'pcs',
  sellingPrice: '',
  costPrice: '',
  physicalStock: '0',
  reorderLevel: '5',
});

export function ProductsView() {
  const { user, shop, syncVersion, toast } = useAuth();
  const isOwner = user?.role === 'owner';
  const currency = shop?.currency || 'INR';
  const locale = shop?.locale || 'en-IN';

  const [products, setProducts] = useState<ProductWithVariants[]>([]);
  const [categoryTree, setCategoryTree] = useState<CategoryNode[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [subcategory, setSubcategory] = useState('all');
  const [availability, setAvailability] = useState('all');
  const [showArchived, setShowArchived] = useState(false);
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ total: 0, page: 1, limit: 25, totalPages: 1 });

  const [selected, setSelected] = useState<ProductWithVariants | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [addVariantOpen, setAddVariantOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  // Create product form state
  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [prodCategory, setProdCategory] = useState('Electronics');
  const [prodSubcategory, setProdSubcategory] = useState('Mobile Accessories');
  const [description, setDescription] = useState('');
  const [hsnCode, setHsnCode] = useState('');
  const [gstRatePercent, setGstRatePercent] = useState('18');
  const [imageUrl, setImageUrl] = useState('');
  const [variants, setVariants] = useState<NewVariantDraft[]>([emptyVariant()]);

  // Add variant form state
  const [newVar, setNewVar] = useState<NewVariantDraft>(emptyVariant());

  const activeCategoryNode = categoryTree.find((c) => c.name === category);
  const createCategoryNode = categoryTree.find((c) => c.name === prodCategory);

  const loadCategories = useCallback(async () => {
    try {
      const tree = await apiRequest<CategoryNode[]>('/categories');
      setCategoryTree(tree);
      if (tree[0]) {
        setProdCategory((prev) => {
          const validCat = tree.find((c) => c.name === prev) || tree[0];
          setProdSubcategory((prevSub) =>
            validCat.subcategories.some((s) => s.name === prevSub)
              ? prevSub
              : validCat.subcategories[0]?.name || 'General'
          );
          return validCat.name;
        });
      }
    } catch {
      // fallback keeps catalog usable
    }
  }, []);

  const load = useCallback(async () => {
    try {
      setError('');
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (category !== 'all') params.set('category', category);
      if (subcategory !== 'all') params.set('subcategory', subcategory);
      if (availability !== 'all') params.set('availability', availability);
      if (showArchived) params.set('includeArchived', 'true');
      params.set('page', String(page));
      params.set('limit', '25');
      const res = await apiRequest<{
        items: ProductWithVariants[];
        pagination: { total: number; page: number; limit: number; totalPages: number };
      }>(`/products?${params.toString()}`);
      setProducts(res.items);
      if (res.pagination) setPagination(res.pagination);
      setSelected((prev) => (prev ? res.items.find((i) => i.id === prev.id) || prev : null));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load products.');
    } finally {
      setLoading(false);
    }
  }, [search, category, subcategory, availability, showArchived, page]);

  useEffect(() => {
    void loadCategories();
  }, [loadCategories, syncVersion]);

  useEffect(() => {
    void load();
  }, [load, syncVersion]);

  const handleImageFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await fileToDataUrl(file);
      const uploaded = await apiRequest<{ imageUrl: string }>('/products/upload-image', {
        method: 'POST',
        body: { dataUrl },
      });
      setImageUrl(uploaded.imageUrl);
      toast('success', 'Image uploaded', 'Validated product image attached.');
    } catch (err) {
      toast('error', 'Upload rejected', err instanceof Error ? err.message : 'Invalid image file.');
    }
  };

  const handleCreateProduct = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/products', {
        method: 'POST',
        body: {
          name: name.trim(),
          brand: brand.trim() || 'House Brand',
          category: prodCategory.trim(),
          subcategory: prodSubcategory.trim() || 'General',
          description: description.trim(),
          hsnCode: hsnCode.trim() || undefined,
          gstRatePercent: gstRatePercent !== '' ? Number(gstRatePercent) : undefined,
          imageUrl: imageUrl || undefined,
          variants: variants.map((v) => ({
            sku: v.sku.trim(),
            size: v.size.trim() || 'Standard',
            color: v.color.trim() || 'Default',
            unit: v.unit.trim() || 'pcs',
            sellingPrice: Number(v.sellingPrice),
            costPrice: Number(v.costPrice || 0),
            physicalStock: Number(v.physicalStock || 0),
            reorderLevel: Number(v.reorderLevel || 5),
          })),
        },
      });
      toast('success', 'Product created', `"${name.trim()}" added to the catalog.`);
      setCreateOpen(false);
      setName('');
      setBrand('');
      setDescription('');
      setHsnCode('');
      setGstRatePercent('18');
      setImageUrl('');
      setVariants([emptyVariant()]);
      await load();
    } catch (err) {
      toast('error', 'Could not create product', err instanceof Error ? err.message : 'Validation failed.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddVariant = async (e: FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setSaving(true);
    try {
      await apiRequest('/variants', {
        method: 'POST',
        body: {
          productId: selected.id,
          sku: newVar.sku.trim(),
          size: newVar.size.trim() || 'Standard',
          color: newVar.color.trim() || 'Default',
          unit: newVar.unit.trim() || 'pcs',
          sellingPrice: Number(newVar.sellingPrice),
          costPrice: Number(newVar.costPrice || 0),
          physicalStock: Number(newVar.physicalStock || 0),
          reorderLevel: Number(newVar.reorderLevel || 5),
        },
      });
      toast('success', 'SKU variant added', `Added ${newVar.sku.toUpperCase()} to ${selected.name}.`);
      setAddVariantOpen(false);
      setNewVar(emptyVariant());
      await load();
    } catch (err) {
      toast('error', 'Failed to add variant', err instanceof Error ? err.message : 'Error adding SKU.');
    } finally {
      setSaving(false);
    }
  };

  const toggleArchive = async (product: ProductWithVariants) => {
    try {
      await apiRequest(`/products/${product.id}`, {
        method: 'PATCH',
        body: { isActive: !product.isActive },
      });
      toast('success', product.isActive ? 'Product archived' : 'Product restored', product.name);
      await load();
    } catch (err) {
      toast('error', 'Action failed', err instanceof Error ? err.message : 'Could not update status.');
    }
  };

  // Inline Create Product Workspace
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
            Back to products
          </button>
          <PageHeader
            title="Add new product"
            subtitle="Define product details and one or more SKU variants."
          />
        </div>

        <form id="create-product-form" onSubmit={handleCreateProduct} className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
          <div className="lg:col-span-2 space-y-5">
            <section className="border border-line rounded-lg bg-surface p-5 space-y-4">
              <h2 className="text-[15px] font-semibold text-ink">Product information</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className={labelClass}>Product name</label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Merino Studio Blanket"
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className={labelClass}>Category</label>
                  {categoryTree.length > 0 ? (
                    <select
                      required
                      value={prodCategory}
                      onChange={(e) => {
                        const nextCatName = e.target.value;
                        setProdCategory(nextCatName);
                        const nextNode = categoryTree.find((c) => c.name === nextCatName);
                        setProdSubcategory(nextNode?.subcategories[0]?.name || 'General');
                      }}
                      className={inputClass}
                    >
                      {categoryTree.map((c) => (
                        <option key={c.id} value={c.name}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      required
                      value={prodCategory}
                      onChange={(e) => setProdCategory(e.target.value)}
                      placeholder="Home and Living"
                      className={inputClass}
                    />
                  )}
                </div>
                <div>
                  <label className={labelClass}>Subcategory</label>
                  {createCategoryNode && createCategoryNode.subcategories.length > 0 ? (
                    <select
                      required
                      value={prodSubcategory}
                      onChange={(e) => setProdSubcategory(e.target.value)}
                      className={inputClass}
                    >
                      {createCategoryNode.subcategories.map((s) => (
                        <option key={s.id} value={s.name}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      required
                      value={prodSubcategory}
                      onChange={(e) => setProdSubcategory(e.target.value)}
                      placeholder="Kitchenware"
                      className={inputClass}
                    />
                  )}
                </div>
                <div className="sm:col-span-2">
                  <label className={labelClass}>Brand</label>
                  <input
                    value={brand}
                    onChange={(e) => setBrand(e.target.value)}
                    placeholder="Deccan Craft"
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className={labelClass}>HSN / SAC code (optional)</label>
                  <input
                    value={hsnCode}
                    onChange={(e) => setHsnCode(e.target.value)}
                    placeholder="e.g., 6912"
                    className={`${inputClass} font-mono`}
                  />
                </div>
                <div>
                  <label className={labelClass}>GST rate (%)</label>
                  <select
                    value={gstRatePercent}
                    onChange={(e) => setGstRatePercent(e.target.value)}
                    className={inputClass}
                  >
                    {(shop?.gstRates || [0, 5, 12, 18, 28]).map((rate) => (
                      <option key={rate} value={String(rate)}>
                        {rate}%
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className={labelClass}>Description</label>
                  <textarea
                    rows={3}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Concise catalog description..."
                    className={inputClass}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className={labelClass}>Product image (PNG, JPEG, WebP · max 2 MB)</label>
                  <div className="flex items-center gap-3">
                    <label className={`${btnSecondary} cursor-pointer`}>
                      <Upload className="w-4 h-4" />
                      Upload image
                      <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={handleImageFile} />
                    </label>
                    {imageUrl && (
                      <span className="text-[12.5px] text-emerald-700 dark:text-emerald-400">Image attached</span>
                    )}
                  </div>
                </div>
              </div>
            </section>

            <section className="border border-line rounded-lg bg-surface p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-[15px] font-semibold text-ink">SKU variants ({variants.length})</h2>
                <button
                  type="button"
                  onClick={() => setVariants((prev) => [...prev, emptyVariant()])}
                  className="text-[12.5px] font-medium text-accent hover:text-accent-hover cursor-pointer"
                >
                  + Add another variant
                </button>
              </div>
              {variants.map((v, idx) => (
                <div key={idx} className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-line first:border-t-0 first:pt-0">
                  <div className="col-span-2">
                    <label className={labelClass}>SKU code</label>
                    <input
                      required
                      value={v.sku}
                      onChange={(e) =>
                        setVariants((prev) => prev.map((x, i) => (i === idx ? { ...x, sku: e.target.value } : x)))
                      }
                      placeholder="IND-BLK-01"
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Size</label>
                    <input
                      value={v.size}
                      onChange={(e) =>
                        setVariants((prev) => prev.map((x, i) => (i === idx ? { ...x, size: e.target.value } : x)))
                      }
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Color</label>
                    <input
                      value={v.color}
                      onChange={(e) =>
                        setVariants((prev) => prev.map((x, i) => (i === idx ? { ...x, color: e.target.value } : x)))
                      }
                      placeholder="Slate"
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Selling price</label>
                    <input
                      required
                      type="number"
                      step="0.01"
                      min="0.01"
                      value={v.sellingPrice}
                      onChange={(e) =>
                        setVariants((prev) => prev.map((x, i) => (i === idx ? { ...x, sellingPrice: e.target.value } : x)))
                      }
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Cost price</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={v.costPrice}
                      onChange={(e) =>
                        setVariants((prev) => prev.map((x, i) => (i === idx ? { ...x, costPrice: e.target.value } : x)))
                      }
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Opening stock</label>
                    <input
                      type="number"
                      min="0"
                      value={v.physicalStock}
                      onChange={(e) =>
                        setVariants((prev) => prev.map((x, i) => (i === idx ? { ...x, physicalStock: e.target.value } : x)))
                      }
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Reorder level</label>
                    <input
                      type="number"
                      min="0"
                      value={v.reorderLevel}
                      onChange={(e) =>
                        setVariants((prev) => prev.map((x, i) => (i === idx ? { ...x, reorderLevel: e.target.value } : x)))
                      }
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                </div>
              ))}
            </section>
          </div>

          <aside className="border border-line rounded-lg bg-surface p-5 space-y-4 lg:sticky lg:top-6">
            <h2 className="text-[15px] font-semibold text-ink">Publish summary</h2>
            <div className="space-y-2 text-[13px]">
              <div className="flex justify-between text-ink-secondary">
                <span>Category</span>
                <span className="text-ink truncate max-w-[160px]">{prodCategory}</span>
              </div>
              <div className="flex justify-between text-ink-secondary">
                <span>Subcategory</span>
                <span className="text-ink truncate max-w-[160px]">{prodSubcategory}</span>
              </div>
              <div className="flex justify-between text-ink-secondary">
                <span>Variants</span>
                <span className="font-mono tabular-nums text-ink">{variants.length}</span>
              </div>
              <div className="flex justify-between text-ink-secondary">
                <span>Opening stock</span>
                <span className="font-mono tabular-nums text-ink">
                  {variants.reduce((sum, v) => sum + (Number(v.physicalStock) || 0), 0)} units
                </span>
              </div>
              <div className="flex justify-between text-ink-secondary">
                <span>GST rate</span>
                <span className="font-mono tabular-nums text-ink">{gstRatePercent}%</span>
              </div>
            </div>
            <div className="flex flex-col gap-2 pt-3 border-t border-line">
              <button type="submit" disabled={saving} className={`${btnPrimary} w-full justify-center`}>
                {saving ? 'Saving...' : 'Save product'}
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

  // Inline Product Detail View
  if (selected) {
    return (
      <div className="space-y-5">
        <button
          type="button"
          onClick={() => {
            setSelected(null);
            setAddVariantOpen(false);
          }}
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-secondary hover:text-ink cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to products
        </button>

        <PageHeader
          title={selected.name}
          subtitle={`${selected.brand} · ${selected.category}${selected.subcategory ? ` · ${selected.subcategory}` : ''}${!selected.isActive ? ' · Archived' : ''}`}
          actions={
            isOwner ? (
              <>
                <button onClick={() => toggleArchive(selected)} className={btnSecondary}>
                  <Archive className="w-4 h-4" />
                  {selected.isActive ? 'Archive' : 'Restore'}
                </button>
                <button onClick={() => setAddVariantOpen((v) => !v)} className={btnPrimary}>
                  <Plus className="w-4 h-4" />
                  Add SKU variant
                </button>
              </>
            ) : undefined
          }
        />

        <section className="border border-line rounded-lg bg-surface p-5 flex flex-col sm:flex-row gap-5 items-start">
          <ProductThumb imageUrl={selected.imageUrl} name={selected.name} category={selected.category} size="lg" />
          <div className="min-w-0 flex-1 space-y-3">
            <p className="text-[13.5px] text-ink-secondary leading-relaxed">
              {selected.description || 'No description provided.'}
            </p>
            <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-[13px] text-ink-secondary font-mono tabular-nums">
              <span>Physical: <strong className="text-ink">{selected.totalPhysical}</strong></span>
              <span>Reserved: <strong className="text-ink">{selected.totalReserved}</strong></span>
              <span>Available: <strong className="text-ink">{selected.totalAvailable}</strong></span>
              {selected.hsnCode && <span>HSN: <strong className="text-ink">{selected.hsnCode}</strong></span>}
              {selected.gstRatePercent !== undefined && <span>GST: <strong className="text-ink">{selected.gstRatePercent}%</strong></span>}
            </div>
            {selected.attributes && Object.keys(selected.attributes).length > 0 && (
              <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-2 pt-3 border-t border-line text-[12.5px]">
                {Object.entries(selected.attributes).map(([key, value]) => (
                  <div key={key} className="min-w-0">
                    <dt className="text-ink-secondary capitalize">{key}</dt>
                    <dd className="text-ink font-medium truncate">{value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        </section>

        {/* Inline Expandable Add Variant Form Card */}
        {addVariantOpen && isOwner && (
          <form onSubmit={handleAddVariant} className="border border-accent/30 rounded-lg bg-surface p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-semibold text-ink">Add SKU variant</h2>
                <p className="text-[12.5px] text-ink-secondary">Unique SKU code for {selected.name}.</p>
              </div>
              <button
                type="button"
                onClick={() => setAddVariantOpen(false)}
                className="text-[12.5px] text-ink-secondary hover:text-ink cursor-pointer"
              >
                Cancel
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="sm:col-span-2">
                <label className={labelClass}>SKU code (unique within shop)</label>
                <input
                  required
                  value={newVar.sku}
                  onChange={(e) => setNewVar((v) => ({ ...v, sku: e.target.value }))}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className={labelClass}>Size</label>
                <input
                  value={newVar.size}
                  onChange={(e) => setNewVar((v) => ({ ...v, size: e.target.value }))}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Color</label>
                <input
                  required
                  value={newVar.color}
                  onChange={(e) => setNewVar((v) => ({ ...v, color: e.target.value }))}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Selling price</label>
                <input
                  required
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={newVar.sellingPrice}
                  onChange={(e) => setNewVar((v) => ({ ...v, sellingPrice: e.target.value }))}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className={labelClass}>Cost price</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={newVar.costPrice}
                  onChange={(e) => setNewVar((v) => ({ ...v, costPrice: e.target.value }))}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className={labelClass}>Opening stock</label>
                <input
                  type="number"
                  min="0"
                  value={newVar.physicalStock}
                  onChange={(e) => setNewVar((v) => ({ ...v, physicalStock: e.target.value }))}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div>
                <label className={labelClass}>Reorder level</label>
                <input
                  type="number"
                  min="0"
                  value={newVar.reorderLevel}
                  onChange={(e) => setNewVar((v) => ({ ...v, reorderLevel: e.target.value }))}
                  className={`${inputClass} font-mono`}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-line">
              <button type="button" onClick={() => setAddVariantOpen(false)} className={btnSecondary}>
                Cancel
              </button>
              <button type="submit" disabled={saving} className={btnPrimary}>
                {saving ? 'Adding...' : 'Add variant'}
              </button>
            </div>
          </form>
        )}

        <section className="border border-line rounded-lg bg-surface">
          <div className="px-5 py-3.5 border-b border-line flex items-center justify-between">
            <h2 className="text-[15px] font-semibold text-ink">SKU variants ({selected.variants.length})</h2>
          </div>
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line text-[12px] text-ink-secondary font-medium">
                  <th className="py-2.5 px-4">SKU</th>
                  <th className="py-2.5 px-3">Option</th>
                  <th className="py-2.5 px-3 text-right">Price</th>
                  <th className="py-2.5 px-3 text-right">Physical / Reserved</th>
                  <th className="py-2.5 px-4 text-right">Available</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-[13px]">
                {selected.variants.map((v) => (
                  <tr key={v.id}>
                    <td className="py-2.5 px-4 font-mono text-[12px] text-ink whitespace-nowrap">{v.sku}</td>
                    <td className="py-2.5 px-3 text-ink-secondary whitespace-nowrap">
                      {v.size} · {v.color}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-ink whitespace-nowrap">
                      {formatMoney(v.sellingPrice, currency, locale)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-ink-secondary whitespace-nowrap">
                      {v.physicalStock} ({v.reservedStock} rsv)
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-mono font-semibold tabular-nums ${
                        v.availableStock <= v.reorderLevel
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-ink'
                      }`}
                    >
                      {v.availableStock}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="lg:hidden divide-y divide-line">
            {selected.variants.map((v) => (
              <div key={v.id} className="px-4 py-3 space-y-1">
                <div className="flex items-center justify-between gap-3">
                  <p className="font-mono text-[12.5px] font-medium text-ink truncate">{v.sku}</p>
                  <p className="font-mono tabular-nums text-[13px] text-ink shrink-0">
                    {formatMoney(v.sellingPrice, currency, locale)}
                  </p>
                </div>
                <p className="text-[12px] text-ink-secondary">
                  {v.size} · {v.color} · Physical {v.physicalStock} ({v.reservedStock} rsv)
                </p>
                <p
                  className={`font-mono text-[12px] tabular-nums ${
                    v.availableStock <= v.reorderLevel ? 'text-amber-700 dark:text-amber-400' : 'text-ink-secondary'
                  }`}
                >
                  {v.availableStock} available
                </p>
              </div>
            ))}
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Products"
        subtitle="Browse products, manage SKU variants, and check stock availability."
        actions={
          isOwner && (
            <button onClick={() => setCreateOpen(true)} className={btnPrimary}>
              <Plus className="w-4 h-4" />
              Add product
            </button>
          )
        }
      />

      {/* Search and filter bar */}
      <div className="flex flex-col lg:flex-row gap-3 lg:items-center lg:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-ink-secondary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search by product name, brand, or SKU..."
            className={`${inputClass} pl-9`}
          />
        </div>
        <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2">
          <select
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              setSubcategory('all');
              setPage(1);
            }}
            className={`${inputClass} w-full sm:w-auto`}
          >
            <option value="all">All categories</option>
            {categoryTree.map((c) => (
              <option key={c.id} value={c.name}>
                {c.name}
                {typeof c.productCount === 'number' ? ` (${c.productCount})` : ''}
              </option>
            ))}
          </select>
          <select
            value={subcategory}
            disabled={category === 'all' || !activeCategoryNode?.subcategories.length}
            onChange={(e) => {
              setSubcategory(e.target.value);
              setPage(1);
            }}
            className={`${inputClass} w-full sm:w-auto disabled:opacity-50`}
          >
            <option value="all">
              {category === 'all' ? 'All subcategories' : `All in ${category}`}
            </option>
            {(activeCategoryNode?.subcategories || []).map((s) => (
              <option key={s.id} value={s.name}>
                {s.name}
                {typeof s.productCount === 'number' ? ` (${s.productCount})` : ''}
              </option>
            ))}
          </select>
          <select
            value={availability}
            onChange={(e) => {
              setAvailability(e.target.value);
              setPage(1);
            }}
            className={`${inputClass} w-full sm:w-auto`}
          >
            <option value="all">Any availability</option>
            <option value="in_stock">In stock</option>
            <option value="low_stock">Low stock</option>
            <option value="out_of_stock">Out of stock</option>
          </select>
          <button
            onClick={() => {
              setShowArchived((s) => !s);
              setPage(1);
            }}
            className={`${btnSecondary} w-full sm:w-auto ${showArchived ? 'bg-accent-soft text-accent border-accent/30' : ''}`}
          >
            {showArchived ? 'Showing archived' : 'Hide archived'}
          </button>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}

      {loading ? (
        <TableSkeleton rows={7} />
      ) : products.length === 0 ? (
        <EmptyState
          title="No products match your filters"
          description="Try clearing search criteria or add your first product with SKU variants."
          action={
            isOwner ? (
              <button onClick={() => setCreateOpen(true)} className={btnPrimary}>
                Add product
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
                <th className="py-3 px-4">Product</th>
                <th className="py-3 px-3">Category</th>
                <th className="py-3 px-3">SKUs</th>
                <th className="py-3 px-3 text-right">Price range</th>
                <th className="py-3 px-3 text-right">Physical</th>
                <th className="py-3 px-3 text-right">Reserved</th>
                <th className="py-3 px-4 text-right">Available</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-[13.5px]">
              {products.map((p) => (
                <tr
                  key={p.id}
                  onClick={() => setSelected(p)}
                  className="hover:bg-surface-muted/60 transition-colors cursor-pointer"
                >
                  <td className="py-3 px-4">
                    <div className="flex items-center gap-3 min-w-[220px]">
                      <ProductThumb imageUrl={p.imageUrl} name={p.name} category={p.category} />
                      <div className="min-w-0">
                        <p className="font-medium text-ink truncate">
                          {p.name}
                          {!p.isActive && (
                            <span className="ml-2 text-[11.5px] text-ink-secondary font-normal">Archived</span>
                          )}
                        </p>
                        <p className="text-[12px] text-ink-secondary truncate">{p.brand}</p>
                      </div>
                    </div>
                  </td>
                  <td className="py-3 px-3 whitespace-nowrap">
                    <p className="text-ink text-[13px]">{p.category}</p>
                    <p className="text-ink-secondary text-[11.5px]">{p.subcategory || 'General'}</p>
                  </td>
                  <td className="py-3 px-3 font-mono text-[12.5px] text-ink-secondary tabular-nums whitespace-nowrap">
                    {p.variants.length} variant{p.variants.length === 1 ? '' : 's'}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-ink whitespace-nowrap">
                    {p.minPrice === p.maxPrice
                      ? formatMoney(p.minPrice, currency, locale)
                      : `${formatMoney(p.minPrice, currency, locale)} – ${formatMoney(p.maxPrice, currency, locale)}`}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-ink-secondary">
                    {p.totalPhysical}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-ink-secondary">
                    {p.totalReserved}
                  </td>
                  <td
                    className={`py-3 px-4 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                      p.totalAvailable === 0
                        ? 'text-red-700 dark:text-red-400'
                        : p.hasLowStock
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-ink'
                    }`}
                  >
                    {p.totalAvailable}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          <div className="lg:hidden divide-y divide-line">
            {products.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setSelected(p)}
                className="w-full text-left px-4 py-3.5 flex items-start gap-3 hover:bg-surface-muted/60 transition-colors cursor-pointer"
              >
                <ProductThumb imageUrl={p.imageUrl} name={p.name} category={p.category} />
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-ink text-[13.5px] truncate">
                    {p.name}
                    {!p.isActive && (
                      <span className="ml-2 text-[11.5px] text-ink-secondary font-normal">Archived</span>
                    )}
                  </p>
                  <p className="text-[12px] text-ink-secondary truncate">
                    {p.brand} · {p.category}
                    {p.subcategory ? ` / ${p.subcategory}` : ''}
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] font-mono tabular-nums text-ink-secondary">
                    <span>
                      {p.variants.length} SKU{p.variants.length === 1 ? '' : 's'}
                    </span>
                    <span>
                      {p.minPrice === p.maxPrice
                        ? formatMoney(p.minPrice, currency, locale)
                        : `${formatMoney(p.minPrice, currency, locale)} – ${formatMoney(p.maxPrice, currency, locale)}`}
                    </span>
                    <span>
                      Available{' '}
                      <strong
                        className={
                          p.totalAvailable === 0
                            ? 'text-red-700 dark:text-red-400'
                            : p.hasLowStock
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-ink'
                        }
                      >
                        {p.totalAvailable}
                      </strong>
                    </span>
                  </div>
                </div>
              </button>
            ))}
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-4 py-3 border-t border-line text-[12.5px] text-ink-secondary">
            <span className="font-mono tabular-nums">
              Showing {pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.limit + 1}–
              {Math.min(pagination.page * pagination.limit, pagination.total)} of {pagination.total} products
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={pagination.page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className={`${btnSecondary} py-1 px-2.5 min-h-[30px] text-[12px] disabled:opacity-40`}
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Prev
              </button>
              <span className="font-mono tabular-nums px-1 text-ink">
                Page {pagination.page} / {pagination.totalPages}
              </span>
              <button
                type="button"
                disabled={pagination.page >= pagination.totalPages}
                onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                className={`${btnSecondary} py-1 px-2.5 min-h-[30px] text-[12px] disabled:opacity-40`}
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
