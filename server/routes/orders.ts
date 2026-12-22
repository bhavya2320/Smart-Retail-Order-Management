import { Router, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import { authenticate, requireRoles, type AuthenticatedRequest } from '../auth.ts';
import {
  appendAuditLog,
  appendNotification,
  db,
  generateId,
  hashPayload,
  HttpError,
  nextCode,
  recordStockMovement,
  roundMoney,
} from '../db.ts';
import { broadcastShopEvent } from '../events.ts';
import { calculateOrderTax, formatMoney } from '../../shared/localization.ts';
import type { Order, OrderDetailResponse, OrderItem, PickPackTask, StockReservation } from '../../shared/types.ts';

export const ordersRouter = Router();
ordersRouter.use(authenticate);

const createOrderSchema = z.object({
  customerId: z.string().min(1),
  deliveryAddressId: z.string().optional(),
  items: z
    .array(
      z.object({
        variantId: z.string().min(1),
        quantity: z.number().int().min(1).max(10000),
      })
    )
    .min(1)
    .max(100),
  discountType: z.enum(['none', 'percentage', 'fixed']).default('none'),
  discountValue: z.number().min(0).max(1_000_000).default(0),
  notes: z.string().trim().max(600).default(''),
  confirmImmediately: z.boolean().default(false),
  idempotencyKey: z.string().trim().min(4).max(120).optional(),
});

function reserveOrderAtomically(
  state: Parameters<Parameters<typeof db.transaction>[0]>[0],
  order: Order,
  actor: NonNullable<AuthenticatedRequest['auth']>,
  requestId?: string
): void {
  const shop = state.shops.find((s) => s.id === order.shopId);
  if (!shop) throw new HttpError(404, 'SHOP_NOT_FOUND', 'Shop not found.');
  const items = state.orderItems.filter((i) => i.orderId === order.id && i.shopId === order.shopId);
  if (items.length === 0) throw new HttpError(400, 'EMPTY_ORDER', 'Order has no line items.');

  // First pass: verify availability & refresh current catalog price
  let subtotal = 0;
  const checks: Array<{ item: OrderItem; variant: (typeof state.skuVariants)[number]; productName: string }> = [];
  for (const item of items) {
    const variant = state.skuVariants.find((v) => v.id === item.variantId && v.shopId === order.shopId && v.isActive);
    if (!variant) {
      throw new HttpError(409, 'VARIANT_UNAVAILABLE', `SKU ${item.sku} is no longer active or available.`);
    }
    const product = state.products.find((p) => p.id === variant.productId && p.shopId === order.shopId && p.isActive);
    if (!product) {
      throw new HttpError(409, 'PRODUCT_INACTIVE', `Product "${item.productName}" is archived and cannot be confirmed.`);
    }
    const available = variant.physicalStock - variant.reservedStock;
    if (available < item.quantity) {
      throw new HttpError(
        409,
        'INSUFFICIENT_STOCK',
        `Insufficient available stock for ${variant.sku}. Requested ${item.quantity}, available ${Math.max(0, available)}.`
      );
    }
    item.unitPrice = variant.sellingPrice;
    item.lineTotal = roundMoney(variant.sellingPrice * item.quantity);
    subtotal += item.lineTotal;
    checks.push({ item, variant, productName: product.name });
  }

  // Recompute authoritative totals on confirmation
  subtotal = roundMoney(subtotal);
  let discountAmount = 0;
  if (order.discountType === 'percentage') {
    discountAmount = roundMoney(subtotal * (order.discountValue / 100));
  } else if (order.discountType === 'fixed') {
    discountAmount = roundMoney(Math.min(subtotal, order.discountValue));
  }
  const taxable = Math.max(0, subtotal - discountAmount);
  const taxResult = calculateOrderTax({
    taxableAmount: taxable,
    shop,
    deliveryCountryCode: order.deliveryAddress?.countryCode,
    deliveryState: order.deliveryAddress?.state,
  });
  order.subtotal = subtotal;
  order.discountAmount = discountAmount;
  order.taxRatePercent = taxResult.taxRatePercent;
  order.taxAmount = taxResult.taxAmount;
  order.taxBreakdown = taxResult.taxBreakdown;
  if (!order.currency) order.currency = shop.currency;
  if (!order.locale) order.locale = shop.locale;
  order.totalAmount = roundMoney(taxable + order.taxAmount);

  // Second pass: reserve atomically
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + shop.reservationExpiryHours * 3600 * 1000).toISOString();

  for (const { item, variant, productName } of checks) {
    const prevReserved = variant.reservedStock;
    variant.reservedStock += item.quantity;
    variant.updatedAt = now;

    const reservation: StockReservation = {
      id: generateId('rsv'),
      shopId: order.shopId,
      orderId: order.id,
      orderNumber: order.orderNumber,
      productId: variant.productId,
      variantId: variant.id,
      sku: variant.sku,
      quantity: item.quantity,
      status: 'active',
      expiresAt,
      createdAt: now,
      updatedAt: now,
    };
    state.stockReservations.unshift(reservation);

    recordStockMovement(state, {
      shopId: order.shopId,
      productId: variant.productId,
      variant,
      productName,
      movementType: 'stock_reservation',
      quantity: item.quantity,
      previousStock: variant.physicalStock,
      newStock: variant.physicalStock,
      previousReserved: prevReserved,
      newReserved: variant.reservedStock,
      orderId: order.id,
      orderNumber: order.orderNumber,
      reason: `Reserved for confirmed order ${order.orderNumber}`,
      actor,
    });

    if (variant.physicalStock - variant.reservedStock <= variant.reorderLevel) {
      appendNotification(state, {
        shopId: order.shopId,
        type: 'inventory',
        title: 'Low stock alert',
        message: `${variant.sku} dropped to ${variant.physicalStock - variant.reservedStock} available units after reserving ${order.orderNumber}.`,
        entityType: 'variant',
        entityId: variant.id,
      });
    }
  }

  order.status = 'confirmed';
  order.updatedAt = now;
  order.statusHistory.push({
    status: 'confirmed',
    note: `Stock reserved atomically (expires in ${shop.reservationExpiryHours}h)`,
    actorId: actor.id,
    actorName: actor.name,
    timestamp: now,
  });

  // Create pick-and-pack task automatically
  const existingTask = state.pickPackTasks.find((t) => t.orderId === order.id && t.shopId === order.shopId);
  if (!existingTask) {
    const task: PickPackTask = {
      id: generateId('ppk'),
      shopId: order.shopId,
      orderId: order.id,
      orderNumber: order.orderNumber,
      status: 'pending_pick',
      items: items.map((item) => ({
        orderItemId: item.id,
        variantId: item.variantId,
        sku: item.sku,
        productName: item.productName,
        variantLabel: item.variantLabel,
        requiredQty: item.quantity,
        pickedQty: 0,
        checked: false,
      })),
      packingChecklist: [
        { id: 'chk_qty', label: 'Verify SKU and quantity against slip', checked: false },
        { id: 'chk_wrap', label: 'Protective cushioning inserted', checked: false },
        { id: 'chk_seal', label: 'Tamper seal applied & label legible', checked: false },
      ],
      packingNotes: order.notes,
      packageCount: 1,
      createdAt: now,
      updatedAt: now,
    };
    state.pickPackTasks.unshift(task);
  }

  appendNotification(state, {
    shopId: order.shopId,
    type: 'order',
    title: 'Order confirmed & reserved',
    message: `${order.orderNumber} is ready in the pick queue (${items.reduce((s, i) => s + i.quantity, 0)} units).`,
    entityType: 'order',
    entityId: order.id,
  });

  appendAuditLog(state, {
    shopId: order.shopId,
    actor,
    action: 'ORDER_CONFIRMED',
    entityType: 'order',
    entityId: order.id,
    summary: `Confirmed ${order.orderNumber} and reserved stock across ${items.length} line item(s).`,
    requestId,
  });
}

ordersRouter.get('/', (req: AuthenticatedRequest, res: Response) => {
  const authUser = req.auth!;
  const shopId = authUser.shopId;
  const search = String(req.query.search || '').trim().toLowerCase();
  const status = String(req.query.status || 'all');
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50)));

  const result = db.read((state) => {
    let rows = state.orders.filter((o) => o.shopId === shopId);
    // Role-based filtering: dispatch sees confirmed & onward orders
    if (authUser.role === 'dispatch') {
      rows = rows.filter((o) =>
        ['confirmed', 'picking', 'packed', 'dispatched', 'out_for_delivery', 'delivered', 'returned'].includes(o.status)
      );
    }
    if (status && status !== 'all') {
      rows = rows.filter((o) => o.status === status);
    }
    if (search) {
      rows = rows.filter(
        (o) =>
          o.orderNumber.toLowerCase().includes(search) ||
          o.customerName.toLowerCase().includes(search) ||
          o.customerPhone.toLowerCase().includes(search)
      );
    }
    rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const total = rows.length;
    const sliced = rows.slice((page - 1) * limit, page * limit);
    return {
      items: sliced,
      pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  });

  res.json({ success: true, data: result });
});

ordersRouter.get('/templates', (req: AuthenticatedRequest, res: Response) => {
  const shopId = req.auth!.shopId;
  const templates = db.read((state) => state.repeatOrderTemplates.filter((t) => t.shopId === shopId));
  res.json({ success: true, data: templates });
});

ordersRouter.post('/templates', requireRoles('owner', 'sales'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = z
      .object({
        name: z.string().trim().min(2).max(80),
        customerId: z.string().min(1),
        items: z.array(z.object({ variantId: z.string().min(1), quantity: z.number().int().min(1) })).min(1),
        discountType: z.enum(['none', 'percentage', 'fixed']).default('none'),
        discountValue: z.number().min(0).default(0),
        notes: z.string().trim().max(400).default(''),
      })
      .parse(req.body);
    const authUser = req.auth!;
    const created = await db.transaction((state) => {
      const customer = state.customers.find((c) => c.id === parsed.customerId && c.shopId === authUser.shopId);
      if (!customer) throw new HttpError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');
      const items = parsed.items.map((it) => {
        const variant = state.skuVariants.find((v) => v.id === it.variantId && v.shopId === authUser.shopId);
        if (!variant) throw new HttpError(404, 'VARIANT_NOT_FOUND', 'Variant not found.');
        const product = state.products.find((p) => p.id === variant.productId);
        return {
          variantId: variant.id,
          sku: variant.sku,
          productName: product?.name || variant.sku,
          quantity: it.quantity,
        };
      });
      const tpl = {
        id: generateId('tpl'),
        shopId: authUser.shopId,
        name: parsed.name,
        customerId: customer.id,
        customerName: customer.name,
        items,
        discountType: parsed.discountType,
        discountValue: parsed.discountValue,
        notes: parsed.notes,
        createdBy: authUser.id,
        createdAt: new Date().toISOString(),
      };
      state.repeatOrderTemplates.unshift(tpl);
      return tpl;
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
});

ordersRouter.get('/:id', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const shopId = req.auth!.shopId;
    const detail = db.read<OrderDetailResponse | null>((state) => {
      const order = state.orders.find((o) => o.id === req.params.id && o.shopId === shopId);
      if (!order) return null;
      const items = state.orderItems.filter((i) => i.orderId === order.id && i.shopId === shopId);
      const reservations = state.stockReservations.filter((r) => r.orderId === order.id && r.shopId === shopId);
      const pickPackTask = state.pickPackTasks.find((t) => t.orderId === order.id && t.shopId === shopId) || null;
      const delivery = state.deliveries.find((d) => d.orderId === order.id && d.shopId === shopId) || null;
      const returns = state.returns.filter((r) => r.orderId === order.id && r.shopId === shopId);
      const refunds = state.refunds.filter((f) => f.orderId === order.id && f.shopId === shopId);
      return { order, items, reservations, pickPackTask, delivery, returns, refunds };
    });
    if (!detail) throw new HttpError(404, 'ORDER_NOT_FOUND', 'Order not found.');
    res.json({ success: true, data: detail });
  } catch (err) {
    next(err);
  }
});

ordersRouter.get('/:id/returnable-items', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const shopId = req.auth!.shopId;
    const rows = db.read((state) => {
      const order = state.orders.find((o) => o.id === req.params.id && o.shopId === shopId);
      if (!order) return null;
      const items = state.orderItems.filter((i) => i.orderId === order.id && i.shopId === shopId);
      const existingReturns = state.returns.filter(
        (r) => r.orderId === order.id && r.shopId === shopId && r.status !== 'rejected'
      );
      return items.map((item) => {
        const alreadyReturnedQuantity = existingReturns
          .flatMap((r) => r.items)
          .filter((ri) => ri.orderItemId === item.id)
          .reduce((sum, ri) => sum + ri.quantity, 0);
        return {
          orderItemId: item.id,
          productId: item.productId,
          variantId: item.variantId,
          sku: item.sku,
          productName: item.productName,
          variantLabel: item.variantLabel,
          unitPrice: item.unitPrice,
          orderedQuantity: item.quantity,
          alreadyReturnedQuantity,
          returnableQuantity: Math.max(0, item.quantity - alreadyReturnedQuantity),
        };
      });
    });
    if (!rows) throw new HttpError(404, 'ORDER_NOT_FOUND', 'Order not found.');
    res.json({ success: true, data: rows });
  } catch (err) {
    next(err);
  }
});

ordersRouter.post('/', requireRoles('owner', 'sales'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = createOrderSchema.parse(req.body);
    const headerIdemKey = req.headers['idempotency-key'];
    const idempotencyKey =
      (typeof headerIdemKey === 'string' && headerIdemKey.trim()) || parsed.idempotencyKey || undefined;
    const authUser = req.auth!;
    const payloadHash = hashPayload({
      customerId: parsed.customerId,
      deliveryAddressId: parsed.deliveryAddressId || '',
      items: parsed.items,
      discountType: parsed.discountType,
      discountValue: parsed.discountValue,
      notes: parsed.notes,
      confirmImmediately: parsed.confirmImmediately,
    });

    const outcome = await db.transaction((state) => {
      // Idempotency protection against duplicate submissions
      if (idempotencyKey) {
        const existingIdem = state.idempotencyRecords.find(
          (rec) => rec.shopId === authUser.shopId && rec.endpoint === 'POST /orders' && rec.key === idempotencyKey
        );
        if (existingIdem) {
          if (existingIdem.requestHash !== payloadHash) {
            throw new HttpError(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key already used with a different order payload.');
          }
          return { replayed: true, statusCode: existingIdem.statusCode, body: existingIdem.responseBody };
        }
      }

      const shop = state.shops.find((s) => s.id === authUser.shopId);
      if (!shop) throw new HttpError(404, 'SHOP_NOT_FOUND', 'Shop not found.');
      const customer = state.customers.find((c) => c.id === parsed.customerId && c.shopId === authUser.shopId);
      if (!customer) throw new HttpError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');
      const address =
        customer.addresses.find((a) => a.id === parsed.deliveryAddressId) || customer.addresses[0];
      if (!address) throw new HttpError(400, 'ADDRESS_REQUIRED', 'Customer must have a delivery address.');

      // Merge duplicate variant lines if passed twice
      const qtyByVariant = new Map<string, number>();
      for (const line of parsed.items) {
        qtyByVariant.set(line.variantId, (qtyByVariant.get(line.variantId) || 0) + line.quantity);
      }

      const now = new Date().toISOString();
      const orderId = generateId('ord');
      const orderNumber = nextCode(state, 'order');

      const items: OrderItem[] = [];
      let subtotal = 0;

      for (const [variantId, qty] of qtyByVariant.entries()) {
        const variant = state.skuVariants.find((v) => v.id === variantId && v.shopId === authUser.shopId && v.isActive);
        if (!variant) throw new HttpError(404, 'VARIANT_NOT_FOUND', `Selected SKU variant is unavailable.`);
        const product = state.products.find((p) => p.id === variant.productId && p.shopId === authUser.shopId && p.isActive);
        if (!product) throw new HttpError(409, 'PRODUCT_INACTIVE', 'Selected product is archived.');
        const available = variant.physicalStock - variant.reservedStock;
        if (available < qty) {
          throw new HttpError(
            409,
            'INSUFFICIENT_STOCK',
            `Insufficient available stock for ${variant.sku}. Requested ${qty}, available ${Math.max(0, available)}.`
          );
        }
        const lineTotal = roundMoney(variant.sellingPrice * qty);
        subtotal += lineTotal;
        items.push({
          id: generateId('oit'),
          shopId: authUser.shopId,
          orderId,
          productId: product.id,
          variantId: variant.id,
          productName: product.name,
          sku: variant.sku,
          variantLabel: `${variant.size} · ${variant.color}`,
          unitPrice: variant.sellingPrice,
          quantity: qty,
          lineTotal,
          pickedQuantity: 0,
          createdAt: now,
        });
      }

      subtotal = roundMoney(subtotal);

      // Server-side discount permission enforcement
      let discountAmount = 0;
      const maxPct = authUser.role === 'owner' ? shop.maxOwnerDiscountPercent : shop.maxSalesDiscountPercent;
      if (parsed.discountType === 'percentage') {
        if (parsed.discountValue > maxPct) {
          throw new HttpError(
            403,
            'DISCOUNT_LIMIT_EXCEEDED',
            `Your role (${authUser.role}) may apply up to ${maxPct}% discount.`
          );
        }
        discountAmount = roundMoney(subtotal * (parsed.discountValue / 100));
      } else if (parsed.discountType === 'fixed') {
        if (parsed.discountValue > subtotal) {
          throw new HttpError(400, 'DISCOUNT_EXCEEDS_SUBTOTAL', 'Fixed discount cannot exceed order subtotal.');
        }
        const effectivePct = subtotal > 0 ? (parsed.discountValue / subtotal) * 100 : 0;
        if (effectivePct > maxPct + 0.01) {
          throw new HttpError(
            403,
            'DISCOUNT_LIMIT_EXCEEDED',
            `Fixed discount (${effectivePct.toFixed(1)}%) exceeds your role limit of ${maxPct}%.`
          );
        }
        discountAmount = roundMoney(parsed.discountValue);
      }

      const taxable = Math.max(0, subtotal - discountAmount);
      const taxResult = calculateOrderTax({
        taxableAmount: taxable,
        shop,
        deliveryCountryCode: address.countryCode,
        deliveryState: address.state,
      });
      const totalAmount = roundMoney(taxable + taxResult.taxAmount);
      const orderCurrency = shop.currency;
      const orderLocale = shop.locale;
      const invoiceSeq = shop.nextInvoiceNumber || 1;
      const invoiceNumber =
        shop.gstEnabled || shop.invoicePrefix
          ? `${shop.invoicePrefix || 'INV/'}${String(invoiceSeq).padStart(4, '0')}`
          : undefined;
      if (invoiceNumber) {
        shop.nextInvoiceNumber = invoiceSeq + 1;
      }

      const order: Order = {
        id: orderId,
        shopId: authUser.shopId,
        orderNumber,
        customerId: customer.id,
        customerName: customer.name,
        customerPhone: customer.phone,
        deliveryAddress: address,
        status: 'pending_confirmation',
        currency: orderCurrency,
        locale: orderLocale,
        subtotal,
        discountType: parsed.discountType,
        discountValue: parsed.discountValue,
        discountAmount,
        taxRatePercent: taxResult.taxRatePercent,
        taxAmount: taxResult.taxAmount,
        taxBreakdown: taxResult.taxBreakdown,
        invoiceNumber,
        totalAmount,
        notes: parsed.notes,
        idempotencyKey,
        assignedSalesId: authUser.id,
        assignedSalesName: authUser.name,
        statusHistory: [
          {
            status: 'pending_confirmation',
            note: 'Order created with server-verified pricing',
            actorId: authUser.id,
            actorName: authUser.name,
            timestamp: now,
          },
        ],
        createdAt: now,
        updatedAt: now,
      };

      state.orders.unshift(order);
      state.orderItems.push(...items);

      if (parsed.confirmImmediately) {
        reserveOrderAtomically(state, order, authUser, req.requestId);
      } else {
        appendAuditLog(state, {
          shopId: authUser.shopId,
          actor: authUser,
          action: 'ORDER_CREATED',
          entityType: 'order',
          entityId: order.id,
          summary: `Created order ${order.orderNumber} for ${customer.name} (${formatMoney(totalAmount, orderCurrency, orderLocale)}).`,
          requestId: req.requestId,
        });
      }

      const body = { success: true, data: { order, items } };
      if (idempotencyKey) {
        state.idempotencyRecords.push({
          id: generateId('idm'),
          shopId: authUser.shopId,
          key: idempotencyKey,
          endpoint: 'POST /orders',
          requestHash: payloadHash,
          statusCode: 201,
          responseBody: body,
          createdAt: now,
        });
        if (state.idempotencyRecords.length > 500) {
          state.idempotencyRecords = state.idempotencyRecords.slice(-500);
        }
      }
      return { replayed: false, statusCode: 201, body };
    });

    if (!outcome.replayed) {
      const orderId = (outcome.body as { data?: { order?: Order } }).data?.order?.id;
      broadcastShopEvent({ type: 'order:created', shopId: authUser.shopId, entityId: orderId });
      if (parsed.confirmImmediately) {
        broadcastShopEvent({ type: 'inventory:updated', shopId: authUser.shopId });
      }
    }
    res.setHeader('X-Idempotent-Replay', outcome.replayed ? 'true' : 'false');
    res.status(outcome.statusCode).json(outcome.body);
  } catch (err) {
    next(err);
  }
});

ordersRouter.post('/:id/confirm', requireRoles('owner', 'sales'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const authUser = req.auth!;
    const updated = await db.transaction((state) => {
      const order = state.orders.find((o) => o.id === req.params.id && o.shopId === authUser.shopId);
      if (!order) throw new HttpError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      if (!['draft', 'pending_confirmation'].includes(order.status)) {
        throw new HttpError(409, 'INVALID_TRANSITION', `Order ${order.orderNumber} is already ${order.status}.`);
      }
      reserveOrderAtomically(state, order, authUser, req.requestId);
      return order;
    });
    broadcastShopEvent({ type: 'order:updated', shopId: authUser.shopId, entityId: updated.id });
    broadcastShopEvent({ type: 'inventory:updated', shopId: authUser.shopId });
    broadcastShopEvent({ type: 'task:updated', shopId: authUser.shopId });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

ordersRouter.post('/:id/cancel', requireRoles('owner', 'sales'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = z.object({ reason: z.string().trim().min(2).max(240).default('Cancelled by staff') }).parse(req.body || {});
    const authUser = req.auth!;
    const updated = await db.transaction((state) => {
      const order = state.orders.find((o) => o.id === req.params.id && o.shopId === authUser.shopId);
      if (!order) throw new HttpError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      if (['dispatched', 'out_for_delivery', 'delivered', 'returned', 'cancelled'].includes(order.status)) {
        throw new HttpError(409, 'CANNOT_CANCEL', `Orders in status "${order.status}" cannot be cancelled.`);
      }
      const now = new Date().toISOString();
      const activeReservations = state.stockReservations.filter(
        (r) => r.orderId === order.id && r.shopId === order.shopId && r.status === 'active'
      );
      for (const rsv of activeReservations) {
        const variant = state.skuVariants.find((v) => v.id === rsv.variantId && v.shopId === order.shopId);
        if (variant) {
          const prevRes = variant.reservedStock;
          variant.reservedStock = Math.max(0, variant.reservedStock - rsv.quantity);
          variant.updatedAt = now;
          const product = state.products.find((p) => p.id === variant.productId);
          recordStockMovement(state, {
            shopId: order.shopId,
            productId: variant.productId,
            variant,
            productName: product?.name || variant.sku,
            movementType: 'cancellation_restoration',
            quantity: rsv.quantity,
            previousStock: variant.physicalStock,
            newStock: variant.physicalStock,
            previousReserved: prevRes,
            newReserved: variant.reservedStock,
            orderId: order.id,
            orderNumber: order.orderNumber,
            reason: `Released reservation on cancel: ${parsed.reason}`,
            actor: authUser,
          });
        }
        rsv.status = 'released';
        rsv.releasedAt = now;
        rsv.updatedAt = now;
      }

      order.status = 'cancelled';
      order.updatedAt = now;
      order.statusHistory.push({
        status: 'cancelled',
        note: parsed.reason,
        actorId: authUser.id,
        actorName: authUser.name,
        timestamp: now,
      });

      appendAuditLog(state, {
        shopId: order.shopId,
        actor: authUser,
        action: 'ORDER_CANCELLED',
        entityType: 'order',
        entityId: order.id,
        summary: `Cancelled ${order.orderNumber} (${activeReservations.length} reservation(s) released).`,
        requestId: req.requestId,
      });
      return order;
    });

    broadcastShopEvent({ type: 'order:updated', shopId: authUser.shopId, entityId: updated.id });
    broadcastShopEvent({ type: 'inventory:updated', shopId: authUser.shopId });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

export const reservationsRouter = Router();
reservationsRouter.use(authenticate);

reservationsRouter.get('/', (req: AuthenticatedRequest, res: Response) => {
  const shopId = req.auth!.shopId;
  const status = String(req.query.status || 'all');
  const rows = db.read((state) => {
    let items = state.stockReservations.filter((r) => r.shopId === shopId);
    if (status && status !== 'all') {
      items = items.filter((r) => r.status === status);
    }
    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  });
  res.json({ success: true, data: rows });
});

reservationsRouter.post('/:id/release', requireRoles('owner'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const authUser = req.auth!;
    const released = await db.transaction((state) => {
      const rsv = state.stockReservations.find((r) => r.id === req.params.id && r.shopId === authUser.shopId);
      if (!rsv) throw new HttpError(404, 'RESERVATION_NOT_FOUND', 'Reservation not found.');
      if (rsv.status !== 'active') throw new HttpError(409, 'NOT_ACTIVE', `Reservation is already ${rsv.status}.`);
      const variant = state.skuVariants.find((v) => v.id === rsv.variantId && v.shopId === authUser.shopId);
      const now = new Date().toISOString();
      if (variant) {
        const prevRes = variant.reservedStock;
        variant.reservedStock = Math.max(0, variant.reservedStock - rsv.quantity);
        variant.updatedAt = now;
        const product = state.products.find((p) => p.id === variant.productId);
        recordStockMovement(state, {
          shopId: authUser.shopId,
          productId: variant.productId,
          variant,
          productName: product?.name || variant.sku,
          movementType: 'reservation_release',
          quantity: rsv.quantity,
          previousStock: variant.physicalStock,
          newStock: variant.physicalStock,
          previousReserved: prevRes,
          newReserved: variant.reservedStock,
          orderId: rsv.orderId,
          orderNumber: rsv.orderNumber,
          reason: `Manual reservation release for ${rsv.orderNumber}`,
          actor: authUser,
        });
      }
      rsv.status = 'released';
      rsv.releasedAt = now;
      rsv.updatedAt = now;
      return rsv;
    });
    broadcastShopEvent({ type: 'inventory:updated', shopId: authUser.shopId });
    res.json({ success: true, data: released });
  } catch (err) {
    next(err);
  }
});

reservationsRouter.post('/sweep-expired', requireRoles('owner'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const authUser = req.auth!;
    const count = await db.transaction((state) => {
      const nowMs = Date.now();
      const now = new Date(nowMs).toISOString();
      let releasedCount = 0;
      for (const rsv of state.stockReservations) {
        if (rsv.shopId !== authUser.shopId || rsv.status !== 'active') continue;
        if (new Date(rsv.expiresAt).getTime() <= nowMs) {
          const variant = state.skuVariants.find((v) => v.id === rsv.variantId && v.shopId === authUser.shopId);
          if (variant) {
            const prevRes = variant.reservedStock;
            variant.reservedStock = Math.max(0, variant.reservedStock - rsv.quantity);
            variant.updatedAt = now;
            const product = state.products.find((p) => p.id === variant.productId);
            recordStockMovement(state, {
              shopId: authUser.shopId,
              productId: variant.productId,
              variant,
              productName: product?.name || variant.sku,
              movementType: 'reservation_release',
              quantity: rsv.quantity,
              previousStock: variant.physicalStock,
              newStock: variant.physicalStock,
              previousReserved: prevRes,
              newReserved: variant.reservedStock,
              orderId: rsv.orderId,
              orderNumber: rsv.orderNumber,
              reason: `Expired reservation auto-released for ${rsv.orderNumber}`,
              actor: authUser,
            });
          }
          rsv.status = 'expired';
          rsv.releasedAt = now;
          rsv.updatedAt = now;
          releasedCount += 1;
        }
      }
      return releasedCount;
    });
    if (count > 0) broadcastShopEvent({ type: 'inventory:updated', shopId: authUser.shopId });
    res.json({ success: true, data: { releasedCount: count } });
  } catch (err) {
    next(err);
  }
});
