import { Router, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import { authenticate, requireRoles, type AuthenticatedRequest } from '../auth.ts';
import {
  appendAuditLog,
  appendNotification,
  db,
  generateId,
  HttpError,
  nextCode,
  recordStockMovement,
  roundMoney,
} from '../db.ts';
import { broadcastShopEvent } from '../events.ts';
import { saveValidatedImageDataUrl } from '../uploads.ts';
import { formatMoney } from '../../shared/localization.ts';
import type { Delivery, RefundRecord, ReturnRecord } from '../../shared/types.ts';

export const pickingRouter = Router();
pickingRouter.use(authenticate);

pickingRouter.get('/', (req: AuthenticatedRequest, res: Response) => {
  const shopId = req.auth!.shopId;
  const tasks = db.read((state) => {
    const cancelledIds = new Set(
      state.orders.filter((o) => o.shopId === shopId && o.status === 'cancelled').map((o) => o.id)
    );
    return state.pickPackTasks
      .filter((t) => t.shopId === shopId && !cancelledIds.has(t.orderId) && ['pending_pick', 'picking'].includes(t.status))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  });
  res.json({ success: true, data: tasks });
});

const updatePickSchema = z.object({
  items: z.array(
    z.object({
      orderItemId: z.string().min(1),
      pickedQty: z.number().int().min(0),
      checked: z.boolean().optional(),
    })
  ),
  completePicking: z.boolean().default(false),
});

pickingRouter.patch('/:taskId', requireRoles('owner', 'dispatch'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = updatePickSchema.parse(req.body);
    const authUser = req.auth!;
    const updated = await db.transaction((state) => {
      const task = state.pickPackTasks.find((t) => t.id === req.params.taskId && t.shopId === authUser.shopId);
      if (!task) throw new HttpError(404, 'TASK_NOT_FOUND', 'Pick task not found.');
      if (task.status === 'packed') throw new HttpError(409, 'ALREADY_PACKED', 'Task is already packed.');
      if (task.status === 'ready_to_pack') {
        throw new HttpError(409, 'ALREADY_PICKED', 'Picking is already completed for this order.');
      }
      const order = state.orders.find((o) => o.id === task.orderId && o.shopId === authUser.shopId);
      if (!order) throw new HttpError(404, 'ORDER_NOT_FOUND', 'Linked order not found.');
      if (order.status === 'cancelled') {
        throw new HttpError(409, 'ORDER_CANCELLED', 'Cancelled orders cannot be picked.');
      }

      const now = new Date().toISOString();
      for (const patch of parsed.items) {
        const line = task.items.find((i) => i.orderItemId === patch.orderItemId);
        if (!line) {
          throw new HttpError(400, 'PICK_LINE_NOT_FOUND', 'The submitted order item does not belong to this pick task.');
        }
        if (patch.pickedQty < 0 || patch.pickedQty > line.requiredQty) {
          throw new HttpError(
            400,
            'INVALID_PICK_QUANTITY',
            `Picked quantity for ${line.sku} must be between 0 and ${line.requiredQty}.`
          );
        }
        line.pickedQty = patch.pickedQty;
        line.checked =
          patch.checked !== undefined ? patch.checked && line.pickedQty >= line.requiredQty : line.pickedQty >= line.requiredQty;

        const orderItem = state.orderItems.find((oi) => oi.id === line.orderItemId && oi.shopId === authUser.shopId);
        if (orderItem) orderItem.pickedQuantity = line.pickedQty;
      }

      const allPicked = task.items.every((i) => i.pickedQty >= i.requiredQty);
      if (parsed.completePicking && !allPicked) {
        throw new HttpError(409, 'INCOMPLETE_PICK', 'All required quantities must be picked before moving to packing.');
      }

      task.pickedBy = authUser.id;
      task.pickedByName = authUser.name;
      task.updatedAt = now;

      if (allPicked && parsed.completePicking) {
        task.status = 'ready_to_pack';
        task.pickedAt = now;
      } else {
        task.status = 'picking';
        if (order.status === 'confirmed') {
          order.status = 'picking';
          order.updatedAt = now;
          order.statusHistory.push({
            status: 'picking',
            note: 'Picking started',
            actorId: authUser.id,
            actorName: authUser.name,
            timestamp: now,
          });
        }
      }

      appendAuditLog(state, {
        shopId: authUser.shopId,
        actor: authUser,
        action: allPicked && parsed.completePicking ? 'PICKING_COMPLETED' : 'PICKING_UPDATED',
        entityType: 'order',
        entityId: order.id,
        summary: `${allPicked && parsed.completePicking ? 'Completed picking' : 'Updated picking progress'} for ${order.orderNumber}.`,
        requestId: req.requestId,
      });

      return task;
    });

    broadcastShopEvent({ type: 'task:updated', shopId: authUser.shopId, entityId: updated.id });
    broadcastShopEvent({ type: 'order:updated', shopId: authUser.shopId, entityId: updated.orderId });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

export const packingRouter = Router();
packingRouter.use(authenticate);

packingRouter.get('/', (req: AuthenticatedRequest, res: Response) => {
  const shopId = req.auth!.shopId;
  const tasks = db.read((state) => {
    const cancelledIds = new Set(
      state.orders.filter((o) => o.shopId === shopId && o.status === 'cancelled').map((o) => o.id)
    );
    return state.pickPackTasks
      .filter((t) => t.shopId === shopId && !cancelledIds.has(t.orderId) && ['ready_to_pack', 'packed'].includes(t.status))
      .sort((a, b) => (a.status === b.status ? b.updatedAt.localeCompare(a.updatedAt) : a.status === 'ready_to_pack' ? -1 : 1));
  });
  res.json({ success: true, data: tasks });
});

const updatePackSchema = z.object({
  checklist: z.array(z.object({ id: z.string(), checked: z.boolean() })).optional(),
  packingNotes: z.string().trim().max(500).optional(),
  packageCount: z.number().int().min(1).max(100).optional(),
  weightKg: z.number().min(0.05).max(5000).optional(),
  confirmPacked: z.boolean().default(false),
});

packingRouter.patch('/:taskId', requireRoles('owner', 'dispatch'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = updatePackSchema.parse(req.body);
    const authUser = req.auth!;
    const updated = await db.transaction((state) => {
      const task = state.pickPackTasks.find((t) => t.id === req.params.taskId && t.shopId === authUser.shopId);
      if (!task) throw new HttpError(404, 'TASK_NOT_FOUND', 'Pack task not found.');
      if (task.status === 'pending_pick' || task.status === 'picking') {
        throw new HttpError(409, 'NOT_PICKED', 'Complete picking all items before packing.');
      }
      if (task.status === 'packed') {
        throw new HttpError(409, 'ALREADY_PACKED', 'This order has already been packed.');
      }
      const order = state.orders.find((o) => o.id === task.orderId && o.shopId === authUser.shopId);
      if (!order) throw new HttpError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      if (order.status === 'cancelled') {
        throw new HttpError(409, 'ORDER_CANCELLED', 'Cancelled orders cannot be packed.');
      }

      if (parsed.checklist) {
        for (const patch of parsed.checklist) {
          const step = task.packingChecklist.find((s) => s.id === patch.id);
          if (step) step.checked = patch.checked;
        }
      }
      if (parsed.packingNotes !== undefined) task.packingNotes = parsed.packingNotes;
      if (parsed.packageCount !== undefined) task.packageCount = parsed.packageCount;
      if (parsed.weightKg !== undefined) task.weightKg = parsed.weightKg;

      const now = new Date().toISOString();
      task.updatedAt = now;

      if (parsed.confirmPacked) {
        const allPicked = task.items.every((i) => i.pickedQty >= i.requiredQty);
        if (!allPicked) {
          throw new HttpError(409, 'INCOMPLETE_PICK', 'Cannot confirm package until every item is picked.');
        }
        const allChecked = task.packingChecklist.every((s) => s.checked);
        if (!allChecked) {
          throw new HttpError(409, 'CHECKLIST_INCOMPLETE', 'Complete all packing checklist verifications first.');
        }
        task.status = 'packed';
        task.packedBy = authUser.id;
        task.packedByName = authUser.name;
        task.packedAt = now;

        order.status = 'packed';
        order.updatedAt = now;
        order.statusHistory.push({
          status: 'packed',
          note: `Packed (${task.packageCount} package${task.packageCount > 1 ? 's' : ''}) and staged for dispatch`,
          actorId: authUser.id,
          actorName: authUser.name,
          timestamp: now,
        });

        let delivery = state.deliveries.find((d) => d.orderId === order.id && d.shopId === authUser.shopId);
        if (!delivery) {
          const addr = order.deliveryAddress;
          delivery = {
            id: generateId('dlv'),
            shopId: authUser.shopId,
            orderId: order.id,
            orderNumber: order.orderNumber,
            customerName: order.customerName,
            destination: `${addr.line1}, ${addr.city}, ${addr.state} ${addr.postalCode}`,
            status: 'ready_for_dispatch',
            carrier: '',
            trackingRef: '',
            notes: task.packingNotes,
            history: [
              {
                status: 'ready_for_dispatch',
                note: 'Package sealed and cleared for carrier handoff',
                actorId: authUser.id,
                actorName: authUser.name,
                timestamp: now,
              },
            ],
            updatedBy: authUser.id,
            createdAt: now,
            updatedAt: now,
          };
          state.deliveries.unshift(delivery);
        }

        appendAuditLog(state, {
          shopId: authUser.shopId,
          actor: authUser,
          action: 'ORDER_PACKED',
          entityType: 'order',
          entityId: order.id,
          summary: `Verified packing checklist for ${order.orderNumber} - ready for dispatch.`,
          requestId: req.requestId,
        });
      }

      return task;
    });

    broadcastShopEvent({ type: 'task:updated', shopId: authUser.shopId, entityId: updated.id });
    broadcastShopEvent({ type: 'order:updated', shopId: authUser.shopId, entityId: updated.orderId });
    broadcastShopEvent({ type: 'delivery:updated', shopId: authUser.shopId });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

export const deliveriesRouter = Router();
deliveriesRouter.use(authenticate);

deliveriesRouter.get('/', (req: AuthenticatedRequest, res: Response) => {
  const shopId = req.auth!.shopId;
  const status = String(req.query.status || 'all');
  const rows = db.read((state) => {
    let items = state.deliveries.filter((d) => d.shopId === shopId);
    if (status && status !== 'all') items = items.filter((d) => d.status === status);
    return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  });
  res.json({ success: true, data: rows });
});

deliveriesRouter.post('/upload-proof', requireRoles('owner', 'dispatch'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = z.object({ dataUrl: z.string().min(20) }).parse(req.body);
    const proofImageUrl = await saveValidatedImageDataUrl(parsed.dataUrl, req.auth!.shopId, 'delivery_proof');
    res.status(201).json({ success: true, data: { proofImageUrl } });
  } catch (err) {
    next(err);
  }
});

const updateDeliverySchema = z.object({
  status: z.enum(['pending_dispatch', 'ready_for_dispatch', 'dispatched', 'out_for_delivery', 'delivered', 'delivery_failed']).optional(),
  carrier: z.string().trim().max(80).optional(),
  trackingRef: z.string().trim().max(100).optional(),
  recipientName: z.string().trim().max(100).optional(),
  proofImageUrl: z.string().trim().max(300).optional(),
  notes: z.string().trim().max(500).optional(),
});

deliveriesRouter.patch('/:id', requireRoles('owner', 'dispatch'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = updateDeliverySchema.parse(req.body);
    if (parsed.proofImageUrl && !parsed.proofImageUrl.startsWith('/api/v1/uploads/')) {
      throw new HttpError(400, 'INVALID_PROOF_URL', 'Delivery proof must be uploaded through the proof upload endpoint.');
    }
    const authUser = req.auth!;
    const updated = await db.transaction((state) => {
      const delivery = state.deliveries.find((d) => d.id === req.params.id && d.shopId === authUser.shopId);
      if (!delivery) throw new HttpError(404, 'DELIVERY_NOT_FOUND', 'Delivery record not found.');
      const order = state.orders.find((o) => o.id === delivery.orderId && o.shopId === authUser.shopId);
      if (!order) throw new HttpError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      const task = state.pickPackTasks.find((t) => t.orderId === order.id && t.shopId === authUser.shopId);

      const now = new Date().toISOString();
      if (parsed.carrier !== undefined) delivery.carrier = parsed.carrier;
      if (parsed.trackingRef !== undefined) delivery.trackingRef = parsed.trackingRef;
      if (parsed.recipientName !== undefined) delivery.recipientName = parsed.recipientName;
      if (parsed.proofImageUrl !== undefined) delivery.proofImageUrl = parsed.proofImageUrl;
      if (parsed.notes !== undefined) delivery.notes = parsed.notes;

      if (parsed.status && parsed.status !== delivery.status) {
        const allowedTransitions: Record<Delivery['status'], Delivery['status'][]> = {
          pending_dispatch: ['ready_for_dispatch', 'dispatched'],
          ready_for_dispatch: ['dispatched'],
          dispatched: ['out_for_delivery', 'delivered', 'delivery_failed'],
          out_for_delivery: ['delivered', 'delivery_failed'],
          delivery_failed: ['out_for_delivery', 'dispatched'],
          delivered: [],
        };
        if (!allowedTransitions[delivery.status].includes(parsed.status)) {
          throw new HttpError(
            409,
            'INVALID_DELIVERY_TRANSITION',
            `Cannot transition delivery from "${delivery.status}" to "${parsed.status}".`
          );
        }
        if (['dispatched', 'out_for_delivery', 'delivered'].includes(parsed.status)) {
          if (!task || task.status !== 'packed') {
            throw new HttpError(409, 'NOT_PACKED', 'Order must be fully packed before dispatch.');
          }
        }
        delivery.status = parsed.status;
        delivery.history.push({
          status: parsed.status,
          note: parsed.notes || `Status updated to ${parsed.status.replace(/_/g, ' ')}`,
          actorId: authUser.id,
          actorName: authUser.name,
          timestamp: now,
        });

        // On first dispatch: deduct physical stock & release active reservation atomically
        if (parsed.status === 'dispatched' && !delivery.dispatchedAt) {
          delivery.dispatchedAt = now;
          const activeRes = state.stockReservations.filter(
            (r) => r.orderId === order.id && r.shopId === authUser.shopId && r.status === 'active'
          );
          for (const rsv of activeRes) {
            const variant = state.skuVariants.find((v) => v.id === rsv.variantId && v.shopId === authUser.shopId);
            if (variant) {
              const prevPhysical = variant.physicalStock;
              const prevReserved = variant.reservedStock;
              variant.physicalStock = Math.max(0, variant.physicalStock - rsv.quantity);
              variant.reservedStock = Math.max(0, variant.reservedStock - rsv.quantity);
              variant.updatedAt = now;
              const product = state.products.find((p) => p.id === variant.productId);
              recordStockMovement(state, {
                shopId: authUser.shopId,
                productId: variant.productId,
                variant,
                productName: product?.name || variant.sku,
                movementType: 'order_fulfillment',
                quantity: -rsv.quantity,
                previousStock: prevPhysical,
                newStock: variant.physicalStock,
                previousReserved: prevReserved,
                newReserved: variant.reservedStock,
                orderId: order.id,
                orderNumber: order.orderNumber,
                reason: `Fulfilled & dispatched (${delivery.carrier || 'Carrier'} ${delivery.trackingRef || ''})`.trim(),
                actor: authUser,
              });
            }
            rsv.status = 'fulfilled';
            rsv.fulfilledAt = now;
            rsv.updatedAt = now;
          }

          order.status = 'dispatched';
          order.updatedAt = now;
          order.statusHistory.push({
            status: 'dispatched',
            note: `Dispatched via ${delivery.carrier || 'Carrier'}${delivery.trackingRef ? ` (${delivery.trackingRef})` : ''}`,
            actorId: authUser.id,
            actorName: authUser.name,
            timestamp: now,
          });
        } else if (parsed.status === 'out_for_delivery') {
          order.status = 'out_for_delivery';
          order.updatedAt = now;
          order.statusHistory.push({
            status: 'out_for_delivery',
            note: parsed.notes || 'Package out for delivery',
            actorId: authUser.id,
            actorName: authUser.name,
            timestamp: now,
          });
        } else if (parsed.status === 'delivered') {
          delivery.deliveredAt = now;
          order.status = 'delivered';
          order.updatedAt = now;
          order.statusHistory.push({
            status: 'delivered',
            note: `Delivered${delivery.recipientName ? ` - received by ${delivery.recipientName}` : ''}`,
            actorId: authUser.id,
            actorName: authUser.name,
            timestamp: now,
          });
          appendNotification(state, {
            shopId: authUser.shopId,
            type: 'delivery',
            title: 'Order delivered',
            message: `${order.orderNumber} was delivered to ${delivery.recipientName || order.customerName}.`,
            entityType: 'order',
            entityId: order.id,
          });
        }
      }

      delivery.updatedBy = authUser.id;
      delivery.updatedAt = now;

      appendAuditLog(state, {
        shopId: authUser.shopId,
        actor: authUser,
        action: 'DELIVERY_UPDATED',
        entityType: 'delivery',
        entityId: delivery.id,
        summary: `Updated delivery ${order.orderNumber} → ${delivery.status}.`,
        requestId: req.requestId,
      });

      return delivery;
    });

    broadcastShopEvent({ type: 'delivery:updated', shopId: authUser.shopId, entityId: updated.id });
    broadcastShopEvent({ type: 'order:updated', shopId: authUser.shopId, entityId: updated.orderId });
    broadcastShopEvent({ type: 'inventory:updated', shopId: authUser.shopId });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

export const returnsRouter = Router();
returnsRouter.use(authenticate);

returnsRouter.get('/', (req: AuthenticatedRequest, res: Response) => {
  const shopId = req.auth!.shopId;
  const rows = db.read((state) =>
    state.returns.filter((r) => r.shopId === shopId).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  );
  res.json({ success: true, data: rows });
});

returnsRouter.post('/upload-evidence', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = z.object({ dataUrl: z.string().min(20) }).parse(req.body);
    const evidenceImageUrl = await saveValidatedImageDataUrl(parsed.dataUrl, req.auth!.shopId, 'return_evidence');
    res.status(201).json({ success: true, data: { evidenceImageUrl } });
  } catch (err) {
    next(err);
  }
});

const createReturnSchema = z.object({
  orderId: z.string().min(1),
  reason: z.string().trim().min(3).max(400),
  evidenceImageUrl: z.string().trim().max(300).optional(),
  items: z
    .array(
      z.object({
        orderItemId: z.string().min(1),
        quantity: z.number().int().min(1),
        condition: z.enum(['sellable', 'opened_resellable', 'damaged', 'defective']),
      })
    )
    .min(1),
});

returnsRouter.post('/', requireRoles('owner', 'sales'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = createReturnSchema.parse(req.body);
    if (parsed.evidenceImageUrl && !parsed.evidenceImageUrl.startsWith('/api/v1/uploads/')) {
      throw new HttpError(400, 'INVALID_EVIDENCE_URL', 'Evidence image must be uploaded via evidence endpoint.');
    }
    const authUser = req.auth!;
    const created = await db.transaction((state) => {
      const order = state.orders.find((o) => o.id === parsed.orderId && o.shopId === authUser.shopId);
      if (!order) throw new HttpError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      if (!['delivered', 'returned'].includes(order.status)) {
        throw new HttpError(409, 'NOT_ELIGIBLE', 'Returns can only be requested for delivered orders.');
      }

      const existingReturns = state.returns.filter(
        (r) => r.orderId === order.id && r.shopId === authUser.shopId && r.status !== 'rejected'
      );

      const lineItems: ReturnRecord['items'] = [];
      let requestedAmount = 0;

      for (const reqItem of parsed.items) {
        const orderItem = state.orderItems.find((oi) => oi.id === reqItem.orderItemId && oi.orderId === order.id);
        if (!orderItem) throw new HttpError(404, 'ORDER_ITEM_NOT_FOUND', 'Order line item not found.');
        const alreadyReturned = existingReturns
          .flatMap((r) => r.items)
          .filter((i) => i.orderItemId === orderItem.id)
          .reduce((s, i) => s + i.quantity, 0);
        if (reqItem.quantity + alreadyReturned > orderItem.quantity) {
          throw new HttpError(
            409,
            'RETURN_QTY_EXCEEDED',
            `Cannot return ${reqItem.quantity} of ${orderItem.sku}. Maximum remaining returnable quantity is ${Math.max(0, orderItem.quantity - alreadyReturned)}.`
          );
        }
        const lineRefundAmount = roundMoney(orderItem.unitPrice * reqItem.quantity);
        requestedAmount += lineRefundAmount;
        lineItems.push({
          orderItemId: orderItem.id,
          productId: orderItem.productId,
          variantId: orderItem.variantId,
          sku: orderItem.sku,
          productName: orderItem.productName,
          quantity: reqItem.quantity,
          unitPrice: orderItem.unitPrice,
          lineRefundAmount,
          condition: reqItem.condition,
          restocked: false,
        });
      }

      const now = new Date().toISOString();
      const shop = state.shops.find((s) => s.id === authUser.shopId);
      const returnCurrency = order.currency || shop?.currency || 'INR';
      const record: ReturnRecord = {
        id: generateId('ret'),
        shopId: authUser.shopId,
        returnNumber: nextCode(state, 'return'),
        orderId: order.id,
        orderNumber: order.orderNumber,
        customerId: order.customerId,
        customerName: order.customerName,
        status: 'requested',
        reason: parsed.reason,
        evidenceImageUrl: parsed.evidenceImageUrl,
        items: lineItems,
        currency: returnCurrency,
        locale: order.locale || shop?.locale || 'en-IN',
        requestedAmount: roundMoney(requestedAmount),
        approvedAmount: 0,
        reviewNote: '',
        requestedBy: authUser.id,
        requestedByName: authUser.name,
        createdAt: now,
        updatedAt: now,
      };
      state.returns.unshift(record);

      appendNotification(state, {
        shopId: authUser.shopId,
        type: 'return',
        title: 'New return request',
        message: `${record.returnNumber} submitted for ${order.orderNumber} (${formatMoney(record.requestedAmount, returnCurrency, order.locale)}).`,
        entityType: 'return',
        entityId: record.id,
      });

      appendAuditLog(state, {
        shopId: authUser.shopId,
        actor: authUser,
        action: 'RETURN_REQUESTED',
        entityType: 'return',
        entityId: record.id,
        summary: `Submitted return ${record.returnNumber} for ${order.orderNumber}.`,
        requestId: req.requestId,
      });

      return record;
    });

    broadcastShopEvent({ type: 'return:updated', shopId: authUser.shopId, entityId: created.id });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
});

returnsRouter.post('/:id/review', requireRoles('owner'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = z
      .object({
        decision: z.enum(['approve', 'reject']),
        approvedAmount: z.number().min(0).optional(),
        reviewNote: z.string().trim().max(400).default(''),
      })
      .parse(req.body);
    const authUser = req.auth!;
    const updated = await db.transaction((state) => {
      const ret = state.returns.find((r) => r.id === req.params.id && r.shopId === authUser.shopId);
      if (!ret) throw new HttpError(404, 'RETURN_NOT_FOUND', 'Return not found.');
      if (ret.status !== 'requested') {
        throw new HttpError(409, 'ALREADY_REVIEWED', `Return ${ret.returnNumber} has already been reviewed.`);
      }
      const now = new Date().toISOString();
      ret.reviewedBy = authUser.id;
      ret.reviewedByName = authUser.name;
      ret.reviewedAt = now;
      ret.reviewNote = parsed.reviewNote;
      ret.updatedAt = now;

      if (parsed.decision === 'approve') {
        ret.status = 'approved';
        const cap = ret.requestedAmount;
        ret.approvedAmount = roundMoney(Math.min(cap, parsed.approvedAmount ?? cap));
      } else {
        ret.status = 'rejected';
        ret.approvedAmount = 0;
      }

      appendAuditLog(state, {
        shopId: authUser.shopId,
        actor: authUser,
        action: parsed.decision === 'approve' ? 'RETURN_APPROVED' : 'RETURN_REJECTED',
        entityType: 'return',
        entityId: ret.id,
        summary: `${parsed.decision === 'approve' ? 'Approved' : 'Rejected'} return ${ret.returnNumber}.`,
        requestId: req.requestId,
      });

      return ret;
    });

    broadcastShopEvent({ type: 'return:updated', shopId: authUser.shopId, entityId: updated.id });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

returnsRouter.post('/:id/receive', requireRoles('owner', 'dispatch'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = z
      .object({
        items: z
          .array(
            z.object({
              orderItemId: z.string(),
              condition: z.enum(['sellable', 'opened_resellable', 'damaged', 'defective']),
            })
          )
          .optional(),
        note: z.string().trim().max(400).default(''),
      })
      .parse(req.body || {});
    const authUser = req.auth!;
    const updated = await db.transaction((state) => {
      const ret = state.returns.find((r) => r.id === req.params.id && r.shopId === authUser.shopId);
      if (!ret) throw new HttpError(404, 'RETURN_NOT_FOUND', 'Return not found.');
      if (ret.status !== 'approved') {
        throw new HttpError(409, 'NOT_APPROVED', `Only approved returns can be marked received (current: ${ret.status}).`);
      }

      const now = new Date().toISOString();
      let restockedCount = 0;

      for (const item of ret.items) {
        const override = parsed.items?.find((x) => x.orderItemId === item.orderItemId);
        if (override) item.condition = override.condition;

        // Duplicate stock restoration prevention
        if (item.restocked) continue;
        const variant = state.skuVariants.find((v) => v.id === item.variantId && v.shopId === authUser.shopId);
        if (!variant) continue;
        const product = state.products.find((p) => p.id === variant.productId);

        if (item.condition === 'sellable' || item.condition === 'opened_resellable') {
          const prevStock = variant.physicalStock;
          variant.physicalStock += item.quantity;
          variant.updatedAt = now;
          item.restocked = true;
          restockedCount += item.quantity;
          recordStockMovement(state, {
            shopId: authUser.shopId,
            productId: variant.productId,
            variant,
            productName: product?.name || variant.sku,
            movementType: 'return_restocking',
            quantity: item.quantity,
            previousStock: prevStock,
            newStock: variant.physicalStock,
            previousReserved: variant.reservedStock,
            newReserved: variant.reservedStock,
            orderId: ret.orderId,
            orderNumber: ret.orderNumber,
            reason: `Verified sellable return ${ret.returnNumber} (${item.condition})`,
            actor: authUser,
          });
        } else {
          // Damaged/defective items MUST NOT increase sellable stock
          item.restocked = false;
          recordStockMovement(state, {
            shopId: authUser.shopId,
            productId: variant.productId,
            variant,
            productName: product?.name || variant.sku,
            movementType: 'damaged_goods',
            quantity: 0,
            previousStock: variant.physicalStock,
            newStock: variant.physicalStock,
            previousReserved: variant.reservedStock,
            newReserved: variant.reservedStock,
            orderId: ret.orderId,
            orderNumber: ret.orderNumber,
            reason: `Return ${ret.returnNumber} quarantined (${item.condition}) - excluded from sellable stock`,
            actor: authUser,
          });
        }
      }

      ret.status = 'received';
      ret.receivedAt = now;
      if (parsed.note) ret.reviewNote = ret.reviewNote ? `${ret.reviewNote} | ${parsed.note}` : parsed.note;
      ret.updatedAt = now;

      appendAuditLog(state, {
        shopId: authUser.shopId,
        actor: authUser,
        action: 'RETURN_RECEIVED',
        entityType: 'return',
        entityId: ret.id,
        summary: `Received ${ret.returnNumber} (${restockedCount} unit(s) restored to sellable inventory).`,
        requestId: req.requestId,
      });

      return ret;
    });

    broadcastShopEvent({ type: 'return:updated', shopId: authUser.shopId, entityId: updated.id });
    broadcastShopEvent({ type: 'inventory:updated', shopId: authUser.shopId });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

export const refundsRouter = Router();
refundsRouter.use(authenticate);

refundsRouter.get('/', (req: AuthenticatedRequest, res: Response) => {
  const shopId = req.auth!.shopId;
  const rows = db.read((state) =>
    state.refunds.filter((f) => f.shopId === shopId).sort((a, b) => b.processedAt.localeCompare(a.processedAt))
  );
  res.json({ success: true, data: rows });
});

const issueRefundSchema = z.object({
  returnId: z.string().min(1),
  method: z.enum(['original_payment', 'bank_transfer', 'cash', 'store_credit']),
  reference: z.string().trim().min(2).max(100),
  note: z.string().trim().max(400).default(''),
});

refundsRouter.post('/', requireRoles('owner'), async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const parsed = issueRefundSchema.parse(req.body);
    const authUser = req.auth!;
    const created = await db.transaction((state) => {
      const ret = state.returns.find((r) => r.id === parsed.returnId && r.shopId === authUser.shopId);
      if (!ret) throw new HttpError(404, 'RETURN_NOT_FOUND', 'Return not found.');
      // Strict duplicate refund prevention
      const existing = state.refunds.find((f) => f.returnId === ret.id && f.shopId === authUser.shopId);
      if (existing) {
        throw new HttpError(409, 'DUPLICATE_REFUND', `Refund ${existing.refundNumber} has already been issued for ${ret.returnNumber}.`);
      }
      if (!['approved', 'received'].includes(ret.status)) {
        throw new HttpError(409, 'NOT_REFUNDABLE', `Return must be approved or received before refund (current: ${ret.status}).`);
      }

      const now = new Date().toISOString();
      const order = state.orders.find((o) => o.id === ret.orderId && o.shopId === authUser.shopId);
      const shop = state.shops.find((s) => s.id === authUser.shopId);
      const refundCurrency = ret.currency || order?.currency || shop?.currency || 'INR';
      const refund: RefundRecord = {
        id: generateId('ref'),
        shopId: authUser.shopId,
        refundNumber: nextCode(state, 'refund'),
        returnId: ret.id,
        returnNumber: ret.returnNumber,
        orderId: ret.orderId,
        orderNumber: ret.orderNumber,
        customerName: ret.customerName,
        amount: ret.approvedAmount,
        currency: refundCurrency,
        locale: ret.locale || order?.locale || shop?.locale || 'en-IN',
        method: parsed.method,
        reference: parsed.reference,
        note: parsed.note,
        processedBy: authUser.id,
        processedByName: authUser.name,
        processedAt: now,
        createdAt: now,
      };
      state.refunds.unshift(refund);

      ret.status = 'refunded';
      ret.updatedAt = now;

      if (order) {
        order.status = 'returned';
        order.updatedAt = now;
        order.statusHistory.push({
          status: 'returned',
          note: `Refund ${refund.refundNumber} issued (${formatMoney(refund.amount, refundCurrency, order.locale)}) via ${parsed.method.replace(/_/g, ' ')}`,
          actorId: authUser.id,
          actorName: authUser.name,
          timestamp: now,
        });
      }

      appendAuditLog(state, {
        shopId: authUser.shopId,
        actor: authUser,
        action: 'REFUND_ISSUED',
        entityType: 'refund',
        entityId: refund.id,
        summary: `Issued refund ${refund.refundNumber} (${formatMoney(refund.amount, refundCurrency, order?.locale)}) for ${ret.returnNumber}.`,
        requestId: req.requestId,
      });

      return refund;
    });

    broadcastShopEvent({ type: 'refund:created', shopId: authUser.shopId, entityId: created.id });
    broadcastShopEvent({ type: 'return:updated', shopId: authUser.shopId, entityId: created.returnId });
    broadcastShopEvent({ type: 'order:updated', shopId: authUser.shopId, entityId: created.orderId });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
});
