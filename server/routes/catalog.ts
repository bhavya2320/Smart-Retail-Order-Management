import { Router, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import { authenticate, requireRoles, type AuthenticatedRequest } from '../auth.ts';
import {
  appendAuditLog,
  appendNotification,
  db,
  generateId,
  HttpError,
  recordStockMovement,
  roundMoney,
} from '../db.ts';
import { broadcastShopEvent } from '../events.ts';
import { saveValidatedImageDataUrl } from '../uploads.ts';
import { DEFAULT_COUNTRY_CODE, getCountryByIso2, isSupportedCountryCode, resolveCountry } from '../../shared/countries.ts';
import {
  splitPhoneInput,
  validateAndFormatPhone,
  validateGstin,
  validateIndianPinCode,
} from '../../shared/localization.ts';
import type { CustomerWithStats, Product, ProductWithVariants, SkuVariant } from '../../shared/types.ts';

function isSafeImageUrl(url?: string): boolean {
  if (!url) return true;
  if (url.startsWith('/api/v1/uploads/') || url.startsWith('/src/assets/images/')) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export const productsRouter = Router();
productsRouter.use(authenticate);

const variantInputSchema = z.object({
  sku: z.string().trim().min(2).max(40),
  size: z.string().trim().max(40).default('Standard'),
  color: z.string().trim().max(40).default('Default'),
  unit: z.string().trim().max(20).default('pcs'),
  sellingPrice: z.number().min(0.01).max(1_000_000),
  costPrice: z.number().min(0).max(1_000_000).default(0),
  barcode: z.string().trim().max(60).optional(),
  physicalStock: z.number().int().min(0).max(1_000_000).default(0),
  reorderLevel: z.number().int().min(0).max(100_000).default(5),
});

const createProductSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(1000).default(''),
  category: z.string().trim().min(2).max(60),
  subcategory: z.string().trim().max(80).default('General'),
  brand: z.string().trim().min(1).max(80).default('House Brand'),
  hsnCode: z.string().trim().max(12).optional(),
  gstRatePercent: z.number().min(0).max(50).optional(),
  imageUrl: z.string().trim().max(300).optional(),
  attributes: z.record(z.string(), z.string()).optional(),
  variants: z.array(variantInputSchema).min(1).max(30),
});

const updateProductSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(1000).optional(),
  category: z.string().trim().min(2).max(60).optional(),
  subcategory: z.string().trim().min(1).max(80).optional(),
  brand: z.string().trim().min(1).max(80).optional(),
  hsnCode: z.string().trim().max(12).optional().nullable(),
  gstRatePercent: z.number().min(0).max(50).optional().nullable(),
  imageUrl: z.string().trim().max(300).optional().nullable(),
  attributes: z.record(z.string(), z.string()).optional(),
  isActive: z.boolean().optional(),
});

function buildProductView(product: Product, allVariants: SkuVariant[]): ProductWithVariants {
  const variants = allVariants
    .filter((v) => v.productId === product.id && v.shopId === product.shopId)
    .map((v) => ({ ...v, availableStock: Math.max(0, v.physicalStock - v.reservedStock) }));
  const totalPhysical = variants.reduce((s, v) => s + v.physicalStock, 0);
  const totalReserved = variants.reduce((s, v) => s + v.reservedStock, 0);
  const totalAvailable = variants.reduce((s, v) => s + v.availableStock, 0);
  const prices = variants.map((v) => v.sellingPrice);
  const hasLowStock = variants.some((v) => v.isActive && v.availableStock <= v.reorderLevel);
  return {
    ...product,
    variants,
    totalPhysical,
    totalReserved,
    totalAvailable,
    minPrice: prices.length ? Math.min(...prices) : 0,
    maxPrice: prices.length ? Math.max(...prices) : 0,
    hasLowStock,
  };
}

export const categoriesRouter = Router();
categoriesRouter.use(authenticate);

categoriesRouter.get('/', (req: AuthenticatedRequest, res: Response) => {
  const shopId = req.auth!.shopId;
  const tree = db.read((state) => {
    const shopProducts = state.products.filter((p) => p.shopId === shopId && p.isActive);
    const cats = state.categories.filter((c) => c.shopId === shopId);
    const subs = state.subcategories.filter((s) => s.shopId === shopId);
    return cats.map((c) => {
      const catProducts = shopProducts.filter((p) => p.category.toLowerCase() === c.name.toLowerCase());
      const subNodes = subs
        .filter((s) => s.categoryId === c.id)
        .map((s) => ({
          ...s,
          productCount: catProducts.filter((p) => (p.subcategory || '').toLowerCase() === s.name.toLowerCase()).length,
        }));
      return {
        ...c,
        productCount: catProducts.length,
        subcategories: subNodes,
      };
    });
  });
  res.json({ success: true, data: tree });
});

productsRouter.get('/', (req: AuthenticatedRequest, res: Response) => {
  const shopId = req.auth!.shopId;
  const search = String(req.query.search || '').trim().toLowerCase();
  const category = String(req.query.category || '').trim();
  const subcategory = String(req.query.subcategory || '').trim();
  const availability = String(req.query.availability || '').trim();
  const includeArchived = req.query.includeArchived === 'true';
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(500, Math.max(1, Number(req.query.limit || 25)));

  const result = db.read((state) => {
    const shopVariants = state.skuVariants.filter((v) => v.shopId === shopId);
    const variantsByProduct = new Map<string, typeof shopVariants>();
    for (const v of shopVariants) {
      const list = variantsByProduct.get(v.productId);
      if (list) list.push(v);
      else variantsByProduct.set(v.productId, [v]);
    }
    let items = state.products
      .filter((p) => p.shopId === shopId && (includeArchived || p.isActive))
      .map((p) => buildProductView(p, variantsByProduct.get(p.id) || []));

    if (category && category !== 'all') {
      items = items.filter((p) => p.category.toLowerCase() === category.toLowerCase());
    }
    if (subcategory && subcategory !== 'all') {
      items = items.filter((p) => (p.subcategory || '').toLowerCase() === subcategory.toLowerCase());
    }
    if (search) {
      items = items.filter(
        (p) =>
          p.name.toLowerCase().includes(search) ||
          p.brand.toLowerCase().includes(search) ||
          p.category.toLowerCase().includes(search) ||
          (p.subcategory || '').toLowerCase().includes(search) ||
          p.variants.some((v) => v.sku.toLowerCase().includes(search))
      );
    }
    if (availability === 'in_stock') {
      items = items.filter((p) => p.totalAvailable > 0);
    } else if (availability === 'low_stock') {
      items = items.filter((p) => p.hasLowStock);
    } else if (availability === 'out_of_stock') {
      items = items.filter((p) => p.totalAvailable === 0);
    }

    const total = items.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const sliced = items.slice((page - 1) * limit, page * limit);

    const categories = Array.from(
      new Set(state.products.filter((p) => p.shopId === shopId).map((p) => p.category))
    ).sort();
    const subcategories = Array.from(
      new Set(
        state.products
          .filter((p) => p.shopId === shopId && (!category || category === 'all' || p.category.toLowerCase() === category.toLowerCase()))
          .map((p) => p.subcategory)
          .filter(Boolean)
      )
    ).sort();

    return {
      items: sliced,
      categories,
      subcategories,
      pagination: { total, page, limit, totalPages },
    };
  });

  res.json({ success: true, data: result });
});

productsRouter.post('/upload-image', requireRoles('owner'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = z.object({ dataUrl: z.string().min(20) }).parse(req.body);
    const imageUrl = await saveValidatedImageDataUrl(parsed.dataUrl, req.auth!.shopId, 'product');
    res.status(201).json({ success: true, data: { imageUrl } });
  } catch (err) {
    next(err);
  }
});

productsRouter.get('/:id', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const shopId = req.auth!.shopId;
    const item = db.read((state) => {
      const product = state.products.find((p) => p.id === req.params.id && p.shopId === shopId);
      if (!product) return null;
      return buildProductView(product, state.skuVariants);
    });
    if (!item) throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
    res.json({ success: true, data: item });
  } catch (err) {
    next(err);
  }
});

productsRouter.post('/', requireRoles('owner'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = createProductSchema.parse(req.body);
    if (!isSafeImageUrl(parsed.imageUrl)) {
      throw new HttpError(400, 'INVALID_IMAGE_URL', 'Image URL must be an uploaded asset or http(s) URL.');
    }
    const authUser = req.auth!;
    const created = await db.transaction((state) => {
      const seenSkus = new Set<string>();
      for (const v of parsed.variants) {
        const skuUpper = v.sku.toUpperCase();
        if (seenSkus.has(skuUpper)) {
          throw new HttpError(400, 'DUPLICATE_SKU_PAYLOAD', `Duplicate SKU "${skuUpper}" inside request.`);
        }
        seenSkus.add(skuUpper);
        const clash = state.skuVariants.find((ev) => ev.shopId === authUser.shopId && ev.sku.toUpperCase() === skuUpper);
        if (clash) {
          throw new HttpError(409, 'SKU_EXISTS', `SKU "${skuUpper}" already exists in this shop.`);
        }
      }
      const now = new Date().toISOString();
      const product: Product = {
        id: generateId('prd'),
        shopId: authUser.shopId,
        name: parsed.name,
        description: parsed.description,
        category: parsed.category,
        subcategory: parsed.subcategory || 'General',
        brand: parsed.brand,
        hsnCode: parsed.hsnCode || undefined,
        gstRatePercent: parsed.gstRatePercent,
        imageUrl: parsed.imageUrl || undefined,
        attributes: parsed.attributes,
        isActive: true,
        createdBy: authUser.id,
        createdAt: now,
        updatedAt: now,
      };
      state.products.unshift(product);

      for (const v of parsed.variants) {
        const variant: SkuVariant = {
          id: generateId('var'),
          shopId: authUser.shopId,
          productId: product.id,
          sku: v.sku.toUpperCase(),
          size: v.size,
          color: v.color,
          unit: v.unit,
          sellingPrice: roundMoney(v.sellingPrice),
          costPrice: roundMoney(v.costPrice),
          barcode: v.barcode,
          physicalStock: v.physicalStock,
          reservedStock: 0,
          reorderLevel: v.reorderLevel,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        };
        state.skuVariants.push(variant);
        if (variant.physicalStock > 0) {
          recordStockMovement(state, {
            shopId: authUser.shopId,
            productId: product.id,
            variant,
            productName: product.name,
            movementType: 'initial_stock',
            quantity: variant.physicalStock,
            previousStock: 0,
            newStock: variant.physicalStock,
            previousReserved: 0,
            newReserved: 0,
            reason: 'Initial stock on product creation',
            actor: authUser,
          });
        }
      }

      appendAuditLog(state, {
        shopId: authUser.shopId,
        actor: authUser,
        action: 'PRODUCT_CREATED',
        entityType: 'product',
        entityId: product.id,
        summary: `Created product "${product.name}" with ${parsed.variants.length} SKU variant(s).`,
        requestId: req.requestId,
      });

      return buildProductView(product, state.skuVariants);
    });

    broadcastShopEvent({ type: 'product:updated', shopId: authUser.shopId, entityId: created.id });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
});

productsRouter.patch('/:id', requireRoles('owner'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = updateProductSchema.parse(req.body);
    if (parsed.imageUrl && !isSafeImageUrl(parsed.imageUrl)) {
      throw new HttpError(400, 'INVALID_IMAGE_URL', 'Image URL must be an uploaded asset or http(s) URL.');
    }
    const authUser = req.auth!;
    const updated = await db.transaction((state) => {
      const product = state.products.find((p) => p.id === req.params.id && p.shopId === authUser.shopId);
      if (!product) throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
      if (parsed.name !== undefined) product.name = parsed.name;
      if (parsed.description !== undefined) product.description = parsed.description;
      if (parsed.category !== undefined) product.category = parsed.category;
      if (parsed.subcategory !== undefined) product.subcategory = parsed.subcategory;
      if (parsed.brand !== undefined) product.brand = parsed.brand;
      if (parsed.hsnCode !== undefined) product.hsnCode = parsed.hsnCode || undefined;
      if (parsed.gstRatePercent !== undefined) product.gstRatePercent = parsed.gstRatePercent ?? undefined;
      if (parsed.attributes !== undefined) product.attributes = parsed.attributes;
      if (parsed.imageUrl !== undefined) product.imageUrl = parsed.imageUrl || undefined;
      if (parsed.isActive !== undefined) product.isActive = parsed.isActive;
      product.updatedAt = new Date().toISOString();

      appendAuditLog(state, {
        shopId: authUser.shopId,
        actor: authUser,
        action: parsed.isActive === false ? 'PRODUCT_ARCHIVED' : 'PRODUCT_UPDATED',
        entityType: 'product',
        entityId: product.id,
        summary: `Updated product "${product.name}".`,
        requestId: req.requestId,
      });
      return buildProductView(product, state.skuVariants);
    });

    broadcastShopEvent({ type: 'product:updated', shopId: authUser.shopId, entityId: updated.id });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

export const variantsRouter = Router();
variantsRouter.use(authenticate);

variantsRouter.post('/', requireRoles('owner'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = variantInputSchema.extend({ productId: z.string().min(1) }).parse(req.body);
    const authUser = req.auth!;
    const created = await db.transaction((state) => {
      const product = state.products.find((p) => p.id === parsed.productId && p.shopId === authUser.shopId);
      if (!product) throw new HttpError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
      const skuUpper = parsed.sku.toUpperCase();
      if (state.skuVariants.some((v) => v.shopId === authUser.shopId && v.sku.toUpperCase() === skuUpper)) {
        throw new HttpError(409, 'SKU_EXISTS', `SKU "${skuUpper}" already exists in this shop.`);
      }
      const now = new Date().toISOString();
      const variant: SkuVariant = {
        id: generateId('var'),
        shopId: authUser.shopId,
        productId: product.id,
        sku: skuUpper,
        size: parsed.size,
        color: parsed.color,
        unit: parsed.unit,
        sellingPrice: roundMoney(parsed.sellingPrice),
        costPrice: roundMoney(parsed.costPrice),
        barcode: parsed.barcode,
        physicalStock: parsed.physicalStock,
        reservedStock: 0,
        reorderLevel: parsed.reorderLevel,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };
      state.skuVariants.push(variant);
      if (variant.physicalStock > 0) {
        recordStockMovement(state, {
          shopId: authUser.shopId,
          productId: product.id,
          variant,
          productName: product.name,
          movementType: 'initial_stock',
          quantity: variant.physicalStock,
          previousStock: 0,
          newStock: variant.physicalStock,
          previousReserved: 0,
          newReserved: 0,
          reason: 'Initial stock for new SKU variant',
          actor: authUser,
        });
      }
      appendAuditLog(state, {
        shopId: authUser.shopId,
        actor: authUser,
        action: 'VARIANT_CREATED',
        entityType: 'variant',
        entityId: variant.id,
        summary: `Added SKU ${variant.sku} to "${product.name}".`,
        requestId: req.requestId,
      });
      return { ...variant, availableStock: variant.physicalStock };
    });

    broadcastShopEvent({ type: 'product:updated', shopId: authUser.shopId, entityId: created.id });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
});

variantsRouter.patch('/:id', requireRoles('owner'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = z
      .object({
        sku: z.string().trim().min(2).max(40).optional(),
        size: z.string().trim().max(40).optional(),
        color: z.string().trim().max(40).optional(),
        unit: z.string().trim().max(20).optional(),
        sellingPrice: z.number().min(0.01).max(1_000_000).optional(),
        costPrice: z.number().min(0).max(1_000_000).optional(),
        reorderLevel: z.number().int().min(0).max(100_000).optional(),
        isActive: z.boolean().optional(),
      })
      .parse(req.body);
    const authUser = req.auth!;
    const updated = await db.transaction((state) => {
      const variant = state.skuVariants.find((v) => v.id === req.params.id && v.shopId === authUser.shopId);
      if (!variant) throw new HttpError(404, 'VARIANT_NOT_FOUND', 'SKU variant not found.');
      if (parsed.sku) {
        const skuUpper = parsed.sku.toUpperCase();
        const clash = state.skuVariants.find(
          (v) => v.id !== variant.id && v.shopId === authUser.shopId && v.sku.toUpperCase() === skuUpper
        );
        if (clash) throw new HttpError(409, 'SKU_EXISTS', `SKU "${skuUpper}" already exists.`);
        variant.sku = skuUpper;
      }
      if (parsed.size !== undefined) variant.size = parsed.size;
      if (parsed.color !== undefined) variant.color = parsed.color;
      if (parsed.unit !== undefined) variant.unit = parsed.unit;
      if (parsed.sellingPrice !== undefined) variant.sellingPrice = roundMoney(parsed.sellingPrice);
      if (parsed.costPrice !== undefined) variant.costPrice = roundMoney(parsed.costPrice);
      if (parsed.reorderLevel !== undefined) variant.reorderLevel = parsed.reorderLevel;
      if (parsed.isActive !== undefined) variant.isActive = parsed.isActive;
      variant.updatedAt = new Date().toISOString();

      appendAuditLog(state, {
        shopId: authUser.shopId,
        actor: authUser,
        action: 'VARIANT_UPDATED',
        entityType: 'variant',
        entityId: variant.id,
        summary: `Updated SKU ${variant.sku} details.`,
        requestId: req.requestId,
      });
      return { ...variant, availableStock: Math.max(0, variant.physicalStock - variant.reservedStock) };
    });

    broadcastShopEvent({ type: 'inventory:updated', shopId: authUser.shopId, entityId: updated.id });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

export const inventoryRouter = Router();
inventoryRouter.use(authenticate);

inventoryRouter.get('/summary', (req: AuthenticatedRequest, res: Response) => {
  const shopId = req.auth!.shopId;
  const search = String(req.query.search || '').trim().toLowerCase();
  const filter = String(req.query.filter || 'all');

  const data = db.read((state) => {
    const productMap = new Map(state.products.filter((p) => p.shopId === shopId).map((p) => [p.id, p]));
    let rows = state.skuVariants
      .filter((v) => v.shopId === shopId)
      .map((v) => {
        const product = productMap.get(v.productId);
        const availableStock = Math.max(0, v.physicalStock - v.reservedStock);
        return {
          ...v,
          productName: product?.name || 'Unknown product',
          category: product?.category || '',
          productActive: product?.isActive ?? false,
          availableStock,
          isLowStock: v.isActive && availableStock <= v.reorderLevel,
          inventoryValue: roundMoney(v.physicalStock * v.costPrice),
        };
      });

    if (search) {
      rows = rows.filter(
        (r) =>
          r.sku.toLowerCase().includes(search) ||
          r.productName.toLowerCase().includes(search) ||
          r.color.toLowerCase().includes(search)
      );
    }
    if (filter === 'low_stock') rows = rows.filter((r) => r.isLowStock);
    if (filter === 'out_of_stock') rows = rows.filter((r) => r.availableStock === 0);
    if (filter === 'reserved') rows = rows.filter((r) => r.reservedStock > 0);

    const allShopVariants = state.skuVariants.filter((v) => v.shopId === shopId && v.isActive);
    const totalPhysical = allShopVariants.reduce((s, v) => s + v.physicalStock, 0);
    const totalReserved = allShopVariants.reduce((s, v) => s + v.reservedStock, 0);
    const totalAvailable = allShopVariants.reduce((s, v) => s + Math.max(0, v.physicalStock - v.reservedStock), 0);
    const lowStockCount = allShopVariants.filter((v) => v.physicalStock - v.reservedStock <= v.reorderLevel).length;
    const totalCostValue = roundMoney(allShopVariants.reduce((s, v) => s + v.physicalStock * v.costPrice, 0));

    return {
      totals: { totalSkus: allShopVariants.length, totalPhysical, totalReserved, totalAvailable, lowStockCount, totalCostValue },
      items: rows,
    };
  });

  res.json({ success: true, data });
});

inventoryRouter.get('/ledger', (req: AuthenticatedRequest, res: Response) => {
  const shopId = req.auth!.shopId;
  const search = String(req.query.search || '').trim().toLowerCase();
  const movementType = String(req.query.movementType || 'all');
  const limit = Math.min(200, Math.max(1, Number(req.query.limit || 100)));

  const items = db.read((state) => {
    let rows = state.stockMovements.filter((m) => m.shopId === shopId);
    if (movementType && movementType !== 'all') {
      rows = rows.filter((m) => m.movementType === movementType);
    }
    if (search) {
      rows = rows.filter(
        (m) =>
          m.sku.toLowerCase().includes(search) ||
          m.productName.toLowerCase().includes(search) ||
          (m.orderNumber || '').toLowerCase().includes(search) ||
          m.reason.toLowerCase().includes(search)
      );
    }
    return rows.slice(0, limit);
  });

  res.json({ success: true, data: items });
});

const adjustStockSchema = z.object({
  variantId: z.string().min(1),
  movementType: z.enum(['stock_received', 'manual_adjustment', 'damaged_goods']),
  quantityDelta: z
    .number()
    .int()
    .min(-1_000_000)
    .max(1_000_000)
    .refine((n) => n !== 0, 'Quantity change must be non-zero'),
  reason: z.string().trim().min(3).max(240),
});

inventoryRouter.post('/adjust', requireRoles('owner'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = adjustStockSchema.parse(req.body);
    const authUser = req.auth!;
    const result = await db.transaction((state) => {
      const variant = state.skuVariants.find((v) => v.id === parsed.variantId && v.shopId === authUser.shopId);
      if (!variant) throw new HttpError(404, 'VARIANT_NOT_FOUND', 'SKU variant not found.');
      const product = state.products.find((p) => p.id === variant.productId);
      const delta =
        parsed.movementType === 'stock_received'
          ? Math.abs(parsed.quantityDelta)
          : parsed.movementType === 'damaged_goods'
            ? -Math.abs(parsed.quantityDelta)
            : parsed.quantityDelta;

      const prevStock = variant.physicalStock;
      const newStock = prevStock + delta;
      if (newStock < 0) {
        throw new HttpError(409, 'NEGATIVE_STOCK', `Adjustment would result in negative stock (${newStock}) for ${variant.sku}.`);
      }
      if (newStock < variant.reservedStock) {
        throw new HttpError(
          409,
          'BELOW_RESERVED',
          `Cannot reduce physical stock (${newStock}) below currently reserved units (${variant.reservedStock}).`
        );
      }

      variant.physicalStock = newStock;
      variant.updatedAt = new Date().toISOString();

      const movement = recordStockMovement(state, {
        shopId: authUser.shopId,
        productId: variant.productId,
        variant,
        productName: product?.name || variant.sku,
        movementType: parsed.movementType,
        quantity: delta,
        previousStock: prevStock,
        newStock,
        previousReserved: variant.reservedStock,
        newReserved: variant.reservedStock,
        reason: parsed.reason,
        actor: authUser,
      });

      const available = newStock - variant.reservedStock;
      if (available <= variant.reorderLevel) {
        appendNotification(state, {
          shopId: authUser.shopId,
          type: 'inventory',
          title: 'Low stock alert',
          message: `${variant.sku} has ${available} available units (reorder level ${variant.reorderLevel}).`,
          entityType: 'variant',
          entityId: variant.id,
        });
      }

      appendAuditLog(state, {
        shopId: authUser.shopId,
        actor: authUser,
        action: 'INVENTORY_ADJUSTED',
        entityType: 'variant',
        entityId: variant.id,
        summary: `Adjusted ${variant.sku} (${delta > 0 ? `+${delta}` : delta}) - ${parsed.reason}`,
        requestId: req.requestId,
      });

      return { variant: { ...variant, availableStock: available }, movement };
    });

    broadcastShopEvent({ type: 'inventory:updated', shopId: authUser.shopId, entityId: result.variant.id });
    res.status(201).json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

export const customersRouter = Router();
customersRouter.use(authenticate);

const addressSchema = z.object({
  id: z.string().optional(),
  label: z.string().trim().min(1).max(40).default('Primary'),
  line1: z.string().trim().min(3).max(160),
  line2: z.string().trim().max(120).optional(),
  area: z.string().trim().max(120).optional(),
  landmark: z.string().trim().max(120).optional(),
  city: z.string().trim().min(2).max(80),
  district: z.string().trim().max(80).optional(),
  state: z.string().trim().min(1).max(80),
  postalCode: z.string().trim().min(2).max(20),
  country: z.string().trim().min(2).max(80).optional(),
  countryCode: z.string().trim().min(2).max(3).optional(),
  isDefault: z.boolean().default(true),
});

const customerSchema = z.object({
  name: z.string().trim().min(2).max(100),
  phone: z.string().trim().min(5).max(30).optional(),
  phoneCountryCode: z.string().trim().min(2).max(3).optional(),
  phoneNationalNumber: z.string().trim().max(25).optional(),
  countryCode: z.string().trim().min(2).max(3).optional(),
  gstin: z.string().trim().max(20).optional().or(z.literal('')),
  email: z.string().trim().email().max(120).optional().or(z.literal('')),
  notes: z.string().trim().max(500).default(''),
  addresses: z.array(addressSchema).min(1).max(6),
});

customersRouter.get('/', (req: AuthenticatedRequest, res: Response) => {
  const shopId = req.auth!.shopId;
  const search = String(req.query.search || '').trim().toLowerCase();
  const data = db.read((state) => {
    const shopOrders = state.orders.filter((o) => o.shopId === shopId && o.status !== 'cancelled');
    let rows: CustomerWithStats[] = state.customers
      .filter((c) => c.shopId === shopId)
      .map((c) => {
        const custOrders = shopOrders.filter((o) => o.customerId === c.id);
        const totalSpent = roundMoney(custOrders.reduce((s, o) => s + o.totalAmount, 0));
        const sorted = [...custOrders].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        return {
          ...c,
          orderCount: custOrders.length,
          totalSpent,
          lastOrderAt: sorted[0]?.createdAt,
        };
      });
    if (search) {
      rows = rows.filter(
        (c) =>
          c.name.toLowerCase().includes(search) ||
          c.phone.toLowerCase().includes(search) ||
          (c.email || '').toLowerCase().includes(search)
      );
    }
    return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  });
  res.json({ success: true, data });
});

customersRouter.get('/:id', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const shopId = req.auth!.shopId;
    const detail = db.read((state) => {
      const customer = state.customers.find((c) => c.id === req.params.id && c.shopId === shopId);
      if (!customer) return null;
      const orders = state.orders
        .filter((o) => o.shopId === shopId && o.customerId === customer.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const activeOrders = orders.filter((o) => o.status !== 'cancelled');
      const totalSpent = roundMoney(activeOrders.reduce((s, o) => s + o.totalAmount, 0));
      return { customer: { ...customer, orderCount: activeOrders.length, totalSpent }, orders };
    });
    if (!detail) throw new HttpError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');
    res.json({ success: true, data: detail });
  } catch (err) {
    next(err);
  }
});

function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) return digits.slice(1);
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  return digits;
}

function normalizeAndValidateAddresses(
  addresses: z.infer<typeof addressSchema>[],
  fallbackCountryCode: string
) {
  return addresses.map((a, idx) => {
    const resolved = a.countryCode
      ? resolveCountry(a.countryCode)
      : a.country
        ? resolveCountry(a.country)
        : resolveCountry(fallbackCountryCode);
    if (a.countryCode && !isSupportedCountryCode(a.countryCode)) {
      throw new HttpError(400, 'UNSUPPORTED_COUNTRY', `Country code "${a.countryCode}" is not supported.`);
    }
    if (resolved.iso2 === 'IN' && !validateIndianPinCode(a.postalCode)) {
      throw new HttpError(400, 'INVALID_PIN_CODE', 'Enter a valid 6-digit Indian PIN code (e.g. 400001).');
    }
    return {
      ...a,
      id: a.id || generateId('adr'),
      countryCode: resolved.iso2,
      country: resolved.name,
      isDefault: idx === 0 ? true : a.isDefault,
    };
  });
}

customersRouter.post('/', requireRoles('owner', 'sales'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = customerSchema.parse(req.body);
    const authUser = req.auth!;
    if (!parsed.phone && !parsed.phoneNationalNumber) {
      throw new HttpError(400, 'PHONE_REQUIRED', 'Phone number is required.');
    }
    const created = await db.transaction((state) => {
      const shop = state.shops.find((s) => s.id === authUser.shopId);
      const customerCountryCode = (
        parsed.countryCode ||
        parsed.addresses[0]?.countryCode ||
        shop?.countryCode ||
        DEFAULT_COUNTRY_CODE
      ).toUpperCase();
      if (!isSupportedCountryCode(customerCountryCode)) {
        throw new HttpError(400, 'UNSUPPORTED_COUNTRY', `Country code "${customerCountryCode}" is not supported.`);
      }
      const cleanGstin = (parsed.gstin || '').trim().toUpperCase();
      if (cleanGstin && customerCountryCode === 'IN' && !validateGstin(cleanGstin)) {
        throw new HttpError(400, 'INVALID_GSTIN', 'Enter a valid 15-character Indian GSTIN.');
      }

      const phoneCountryCode = (parsed.phoneCountryCode || customerCountryCode).toUpperCase();
      let finalPhone = parsed.phone || '';
      let finalCallingCode = getCountryByIso2(phoneCountryCode)?.callingCode || '+91';
      let finalNational = parsed.phoneNationalNumber || '';
      if (parsed.phoneNationalNumber) {
        const check = validateAndFormatPhone(parsed.phoneNationalNumber, phoneCountryCode);
        if (!check.valid) {
          throw new HttpError(400, 'INVALID_PHONE', check.error || 'Enter a valid phone number.');
        }
        finalPhone = check.e164;
        finalCallingCode = check.callingCode;
        finalNational = check.nationalNumber;
      } else if (parsed.phone) {
        const split = splitPhoneInput(parsed.phone, phoneCountryCode);
        finalCallingCode = split.callingCode;
        finalNational = split.nationalNumber;
      }

      const normalizedPhone = normalizePhone(finalPhone);
      const duplicate = state.customers.find(
        (c) => c.shopId === authUser.shopId && normalizePhone(c.phone) === normalizedPhone
      );
      if (duplicate) {
        throw new HttpError(409, 'PHONE_EXISTS', `A customer with phone "${finalPhone}" already exists in this shop.`);
      }
      const validatedAddresses = normalizeAndValidateAddresses(parsed.addresses, customerCountryCode);
      const now = new Date().toISOString();
      const customer = {
        id: generateId('cus'),
        shopId: authUser.shopId,
        name: parsed.name,
        phone: finalPhone,
        phoneCountryCode,
        phoneCallingCode: finalCallingCode,
        phoneNationalNumber: finalNational || undefined,
        countryCode: customerCountryCode,
        gstin: cleanGstin || undefined,
        email: parsed.email || undefined,
        notes: parsed.notes,
        addresses: validatedAddresses,
        createdBy: authUser.id,
        createdAt: now,
        updatedAt: now,
      };
      state.customers.unshift(customer);
      appendAuditLog(state, {
        shopId: authUser.shopId,
        actor: authUser,
        action: 'CUSTOMER_CREATED',
        entityType: 'customer',
        entityId: customer.id,
        summary: `Registered customer "${customer.name}".`,
        requestId: req.requestId,
      });
      return customer;
    });
    broadcastShopEvent({ type: 'customer:updated', shopId: authUser.shopId, entityId: created.id });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
});

customersRouter.patch('/:id', requireRoles('owner', 'sales'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = customerSchema.partial().parse(req.body);
    const authUser = req.auth!;
    const updated = await db.transaction((state) => {
      const customer = state.customers.find((c) => c.id === req.params.id && c.shopId === authUser.shopId);
      if (!customer) throw new HttpError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');
      const shop = state.shops.find((s) => s.id === authUser.shopId);

      // Preserve existing country unless explicitly provided (editing name must NOT reset country!)
      const nextCountryCode = parsed.countryCode
        ? parsed.countryCode.toUpperCase()
        : customer.countryCode || shop?.countryCode || DEFAULT_COUNTRY_CODE;
      if (parsed.countryCode && !isSupportedCountryCode(nextCountryCode)) {
        throw new HttpError(400, 'UNSUPPORTED_COUNTRY', `Country code "${nextCountryCode}" is not supported.`);
      }

      if (parsed.gstin !== undefined) {
        const cleanGstin = parsed.gstin.trim().toUpperCase();
        if (cleanGstin && nextCountryCode === 'IN' && !validateGstin(cleanGstin)) {
          throw new HttpError(400, 'INVALID_GSTIN', 'Enter a valid 15-character Indian GSTIN.');
        }
        customer.gstin = cleanGstin || undefined;
      }

      if (parsed.phoneNationalNumber !== undefined) {
        const pcc = parsed.phoneCountryCode?.toUpperCase() || customer.phoneCountryCode || nextCountryCode;
        const check = validateAndFormatPhone(parsed.phoneNationalNumber, pcc);
        if (!check.valid) {
          throw new HttpError(400, 'INVALID_PHONE', check.error || 'Enter a valid phone number.');
        }
        const normalizedPhone = normalizePhone(check.e164);
        const duplicate = state.customers.find(
          (c) =>
            c.id !== customer.id &&
            c.shopId === authUser.shopId &&
            normalizePhone(c.phone) === normalizedPhone
        );
        if (duplicate) {
          throw new HttpError(409, 'PHONE_EXISTS', `A customer with phone "${check.e164}" already exists in this shop.`);
        }
        customer.phone = check.e164;
        customer.phoneCountryCode = check.countryCode;
        customer.phoneCallingCode = check.callingCode;
        customer.phoneNationalNumber = check.nationalNumber;
      } else if (parsed.phone !== undefined) {
        const normalizedPhone = normalizePhone(parsed.phone);
        const duplicate = state.customers.find(
          (c) =>
            c.id !== customer.id &&
            c.shopId === authUser.shopId &&
            normalizePhone(c.phone) === normalizedPhone
        );
        if (duplicate) {
          throw new HttpError(409, 'PHONE_EXISTS', `A customer with phone "${parsed.phone}" already exists in this shop.`);
        }
        customer.phone = parsed.phone;
        const split = splitPhoneInput(parsed.phone, parsed.phoneCountryCode || customer.phoneCountryCode || nextCountryCode);
        customer.phoneCountryCode = split.countryCode;
        customer.phoneCallingCode = split.callingCode;
        customer.phoneNationalNumber = split.nationalNumber;
      }

      if (parsed.countryCode !== undefined) customer.countryCode = nextCountryCode;
      if (parsed.name !== undefined) customer.name = parsed.name;
      if (parsed.email !== undefined) customer.email = parsed.email || undefined;
      if (parsed.notes !== undefined) customer.notes = parsed.notes;
      if (parsed.addresses && parsed.addresses.length > 0) {
        customer.addresses = normalizeAndValidateAddresses(parsed.addresses, nextCountryCode);
      }
      customer.updatedAt = new Date().toISOString();
      appendAuditLog(state, {
        shopId: authUser.shopId,
        actor: authUser,
        action: 'CUSTOMER_UPDATED',
        entityType: 'customer',
        entityId: customer.id,
        summary: `Updated customer "${customer.name}".`,
        requestId: req.requestId,
      });
      return customer;
    });
    broadcastShopEvent({ type: 'customer:updated', shopId: authUser.shopId, entityId: updated.id });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});
