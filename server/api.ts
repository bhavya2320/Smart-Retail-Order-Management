import crypto from 'crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import { ZodError } from 'zod';
import {
  COUNTRIES,
  DEFAULT_COUNTRY_CODE,
  DEFAULT_CURRENCY_CODE,
  INDIAN_STATES_AND_UTS,
  SUPPORTED_CURRENCIES,
} from '../shared/countries.ts';
import { validateIndianPinCode } from '../shared/localization.ts';
import { authenticate, isDemoLoginEnabled, requireRoles, verifyPassword, type AuthenticatedRequest } from './auth.ts';
import { db, HttpError } from './db.ts';
import { broadcastShopEvent, registerSseClient, removeSseClient } from './events.ts';
import { buildOpenApiSpec } from './openapi.ts';
import { auditLogsRouter, dashboardRouter, notificationsRouter, reportsRouter } from './routes/analytics.ts';
import { authRouter, shopsRouter, usersRouter } from './routes/auth.ts';
import { categoriesRouter, customersRouter, inventoryRouter, productsRouter, variantsRouter } from './routes/catalog.ts';
import { deliveriesRouter, packingRouter, pickingRouter, refundsRouter, returnsRouter } from './routes/fulfillment.ts';
import { ordersRouter, reservationsRouter } from './routes/orders.ts';
import { buildDynamicSeedState } from './seed-engine.ts';
import { isMongoEnabled } from './mongo.ts';
import { openUploadFromGridFs, resolveSafeUploadPath } from './uploads.ts';
import { verifyDatabaseIntegrity } from './verify.ts';

export function ensureSeededDatabase(): void {
  const current = db.read((state) => ({ shops: state.shops.length, seedMeta: state.seedMeta }));
  if (process.env.NODE_ENV === 'production') {
    // Production never touches existing data. An explicit demo deployment
    // (ALLOW_DEMO_LOGIN=true, e.g. on Vercel) may seed an empty database only.
    if (process.env.ALLOW_DEMO_LOGIN !== 'true' || current.shops > 0) return;
    const seedState = buildDynamicSeedState({ environment: 'development' });
    db.resetForTest(seedState);
    return;
  }
  if (current.shops === 0 || !current.seedMeta || current.seedMeta.version < 4) {
    const seedState = buildDynamicSeedState({
      environment: process.env.NODE_ENV === 'test' ? 'testing' : 'development',
    });
    db.resetForTest(seedState);
  }
}

export function createApiRouter(): Router {
  const api = Router();

  // Request ID & safe response headers
  api.use((req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const rid = crypto.randomBytes(6).toString('hex');
    req.requestId = rid;
    res.setHeader('X-Request-Id', rid);
    next();
  });

  api.get('/health', (_req: Request, res: Response) => {
    const stats = db.read((state) => ({
      shops: state.shops.length,
      products: state.products.length,
      orders: state.orders.length,
    }));
    res.json({
      success: true,
      data: {
        status: 'ok',
        service: 'ledgerline-oms-api',
        version: '1.0.0',
        storage: 'atomic-json-ledger',
        mongoUriConfigured: Boolean(process.env.MONGO_URI),
        counts: stats,
        timestamp: new Date().toISOString(),
      },
    });
  });

  api.get('/openapi.json', (req: Request, res: Response) => {
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http');
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000');
    res.json(buildOpenApiSpec(`${proto}://${host}`));
  });

  // Centralized localization configuration shared by web & Android clients
  api.get('/config/countries', (_req: Request, res: Response) => {
    res.json({
      success: true,
      data: {
        defaultCountryCode: DEFAULT_COUNTRY_CODE,
        defaultCurrencyCode: DEFAULT_CURRENCY_CODE,
        countries: COUNTRIES,
        currencies: SUPPORTED_CURRENCIES,
        indianStates: INDIAN_STATES_AND_UTS,
      },
    });
  });

  // Safe server-side Indian PIN code lookup (never invents data when lookup fails)
  api.get('/geo/pincode/:pin', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const pin = String(req.params.pin || '').trim();
      if (!validateIndianPinCode(pin)) {
        throw new HttpError(400, 'INVALID_PIN_CODE', 'Enter a valid 6-digit Indian PIN code.');
      }
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      try {
        const upstream = await fetch(`https://api.postalpincode.in/pincode/${encodeURIComponent(pin)}`, {
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        });
        if (!upstream.ok) {
          res.json({ success: true, data: { found: false, pinCode: pin } });
          return;
        }
        const json = (await upstream.json()) as Array<{
          Status?: string;
          PostOffice?: Array<{ Name?: string; District?: string; State?: string; Block?: string; Region?: string }>;
        }>;
        const first = json?.[0];
        const office = first?.Status === 'Success' ? first.PostOffice?.[0] : undefined;
        if (!office) {
          res.json({ success: true, data: { found: false, pinCode: pin } });
          return;
        }
        res.json({
          success: true,
          data: {
            found: true,
            pinCode: pin,
            city: office.Block && office.Block !== 'NA' ? office.Block : office.District || '',
            district: office.District || '',
            state: office.State || '',
            area: office.Name || '',
            countryCode: 'IN',
            country: 'India',
          },
        });
      } catch {
        // Offline or upstream unreachable - gracefully return not found without inventing data
        res.json({ success: true, data: { found: false, pinCode: pin } });
      } finally {
        clearTimeout(timeout);
      }
    } catch (err) {
      next(err);
    }
  });

  // Safe image upload serving (GridFS when MongoDB is configured, otherwise data/uploads)
  api.get('/uploads/:filename', async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=86400');
      if (isMongoEnabled()) {
        const { stream, contentType } = await openUploadFromGridFs(req.params.filename);
        res.setHeader('Content-Type', contentType);
        stream.on('error', (err) => next(err));
        stream.pipe(res);
        return;
      }
      const safePath = resolveSafeUploadPath(req.params.filename);
      if (!fs.existsSync(safePath)) {
        throw new HttpError(404, 'FILE_NOT_FOUND', 'Image not found.');
      }
      res.sendFile(safePath);
    } catch (err) {
      next(err);
    }
  });

  // Authenticated real-time SSE stream scoped strictly by shopId
  api.get('/events', authenticate, (req: AuthenticatedRequest, res: Response) => {
    const user = req.auth!;
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const connId = crypto.randomBytes(8).toString('hex');
    registerSseClient({ id: connId, shopId: user.shopId, userId: user.id, res });

    res.write(
      `event: connected\ndata: ${JSON.stringify({ type: 'connected', shopId: user.shopId, timestamp: new Date().toISOString() })}\n\n`
    );

    const heartbeat = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(heartbeat);
        removeSseClient(connId);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      removeSseClient(connId);
    });
  });

  api.use('/auth', authRouter);
  api.use('/users', usersRouter);
  api.use('/shops', shopsRouter);
  api.use('/categories', categoriesRouter);
  api.use('/products', productsRouter);
  api.use('/variants', variantsRouter);
  api.use('/inventory', inventoryRouter);
  api.use('/customers', customersRouter);
  api.use('/orders', ordersRouter);
  api.use('/reservations', reservationsRouter);
  api.use('/picking', pickingRouter);
  api.use('/packing', packingRouter);
  api.use('/deliveries', deliveriesRouter);
  api.use('/returns', returnsRouter);
  api.use('/refunds', refundsRouter);
  api.use('/dashboard', dashboardRouter);
  api.use('/reports', reportsRouter);
  api.use('/notifications', notificationsRouter);
  api.use('/audit-logs', auditLogsRouter);

  api.get('/admin/overview', authenticate, requireRoles('owner'), (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const shopId = req.auth!.shopId;
      const data = db.read((state) => {
        const shop = state.shops.find((s) => s.id === shopId);
        if (!shop) throw new HttpError(404, 'SHOP_NOT_FOUND', 'Shop not found.');
        const staff = state.users.filter((u) => u.shopId === shopId);
        const recentAudit = state.auditLogs
          .filter((l) => l.shopId === shopId)
          .slice(-10)
          .reverse();
        const report = verifyDatabaseIntegrity(state, shopId);
        return {
          shop: { id: shop.id, name: shop.name, code: shop.code, currency: shop.currency },
          scopeLabel: 'Shop Owner Administration',
          environment: process.env.NODE_ENV === 'production' ? 'production' : 'development',
          seedResetAllowed: process.env.NODE_ENV !== 'production',
          staffSummary: {
            total: staff.length,
            active: staff.filter((u) => u.isActive).length,
            owners: staff.filter((u) => u.role === 'owner' && u.isActive).length,
            sales: staff.filter((u) => u.role === 'sales' && u.isActive).length,
            dispatch: staff.filter((u) => u.role === 'dispatch' && u.isActive).length,
          },
          report,
          recentAudit,
        };
      });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  api.get('/admin/verify', authenticate, requireRoles('owner'), (req: AuthenticatedRequest, res: Response) => {
    const scope = req.query.scope === 'all' ? undefined : req.auth!.shopId;
    const report = db.read((state) => verifyDatabaseIntegrity(state, scope));
    res.json({ success: true, data: report });
  });

  api.get('/admin/demo-explorer', authenticate, (_req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!isDemoLoginEnabled()) {
        throw new HttpError(403, 'DEMO_DISABLED', 'Demo Data Explorer is disabled in this environment.');
      }
      const data = db.read((state) => {
        const stores = state.shops
          .filter((s) => s.isDemoSeed)
          .map((shop) => {
            const users = state.users.filter((u) => u.shopId === shop.id && u.isActive);
            const variants = state.skuVariants.filter((v) => v.shopId === shop.id);
            const orders = state.orders.filter((o) => o.shopId === shop.id);
            const tasks = state.pickPackTasks.filter((t) => t.shopId === shop.id);
            const deliveries = state.deliveries.filter((d) => d.shopId === shop.id);
            const returns = state.returns.filter((r) => r.shopId === shop.id);
            const refunds = state.refunds.filter((f) => f.shopId === shop.id);
            const products = state.products.filter((p) => p.shopId === shop.id);
            const customers = state.customers.filter((c) => c.shopId === shop.id);
            const templates = state.repeatOrderTemplates.filter((t) => t.shopId === shop.id);
            const categories = state.categories.filter((c) => c.shopId === shop.id);
            const subcategories = state.subcategories.filter((s) => s.shopId === shop.id);

            const lowStockCount = variants.filter(
              (v) => v.isActive && v.physicalStock - v.reservedStock > 0 && v.physicalStock - v.reservedStock <= v.reorderLevel
            ).length;
            const outOfStockCount = variants.filter((v) => v.isActive && v.physicalStock - v.reservedStock === 0).length;
            const pendingFulfillment =
              tasks.filter((t) => t.status !== 'packed').length +
              deliveries.filter((d) => ['ready_for_dispatch', 'pending_dispatch', 'dispatched', 'out_for_delivery', 'delivery_failed'].includes(d.status)).length;

            const roleOrder: Array<'owner' | 'sales' | 'dispatch'> = ['owner', 'sales', 'dispatch'];
            const roleLabels: Record<'owner' | 'sales' | 'dispatch', string> = {
              owner: 'Shop Owner',
              sales: 'Sales Staff',
              dispatch: 'Dispatch Staff',
            };
            const usersByRole = {
              owner: users.filter((u) => u.role === 'owner').length,
              sales: users.filter((u) => u.role === 'sales').length,
              dispatch: users.filter((u) => u.role === 'dispatch').length,
            };
            const accounts = roleOrder
              .map((role) => {
                const match = users.find((u) => u.role === role);
                if (!match) return null;
                return { role, label: roleLabels[role], name: match.name, email: match.email };
              })
              .filter((x): x is NonNullable<typeof x> => x !== null);

            return {
              id: shop.id,
              name: shop.name,
              code: shop.code,
              city: shop.city || '',
              state: shop.state || '',
              currency: shop.currency,
              locale: shop.locale,
              scenario: shop.demoScenario || 'General Retail',
              description: shop.description || '',
              usersByRole,
              accounts,
              counts: {
                users: users.length,
                categories: categories.length,
                subcategories: subcategories.length,
                products: products.length,
                variants: variants.length,
                customers: customers.length,
                orders: orders.length,
                lowStockCount,
                outOfStockCount,
                pendingFulfillment,
                cancelledOrders: orders.filter((o) => o.status === 'cancelled').length,
                deliveredOrders: orders.filter((o) => o.status === 'delivered').length,
                returns: returns.length,
                refunds: refunds.length,
                repeatTemplates: templates.length,
              },
            };
          });
        return {
          seedMeta: state.seedMeta,
          environment: process.env.NODE_ENV === 'production' ? 'production' : 'development',
          stores,
        };
      });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  });

  api.post('/admin/seed-reset', authenticate, requireRoles('owner'), (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (process.env.NODE_ENV === 'production') {
        throw new HttpError(403, 'PRODUCTION_BLOCKED', 'Development database reset is disabled in production.');
      }
      if (req.body?.confirm !== 'RESET_DEV_DATA') {
        throw new HttpError(400, 'CONFIRMATION_REQUIRED', 'Explicit confirmation ("RESET_DEV_DATA") is required.');
      }
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!password) {
        throw new HttpError(400, 'PASSWORD_REQUIRED', 'Please enter your current password to confirm this reset.');
      }
      const ownerRecord = db.read((state) =>
        state.users.find((u) => u.id === req.auth!.id && u.shopId === req.auth!.shopId)
      );
      if (!ownerRecord || !verifyPassword(password, ownerRecord.passwordHash)) {
        throw new HttpError(403, 'INVALID_PASSWORD', 'Current password verification failed.');
      }
      const nextState = buildDynamicSeedState({
        seedNumber: Number(req.body?.seedNumber) || undefined,
        environment: 'development',
      });
      db.resetForTest(nextState);
      broadcastShopEvent({ type: 'order:updated', shopId: req.auth!.shopId });
      res.json({
        success: true,
        data: {
          seedMeta: nextState.seedMeta,
          report: verifyDatabaseIntegrity(nextState),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  // 404 handler for unknown API routes
  api.use((_req: Request, res: Response) => {
    res.status(404).json({
      success: false,
      error: { code: 'ENDPOINT_NOT_FOUND', message: 'Requested API endpoint does not exist.' },
    });
  });

  // Centralized error handler
  api.use((err: unknown, req: AuthenticatedRequest, res: Response, _next: NextFunction) => {
    void _next;
    if (err instanceof ZodError) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: err.issues[0]?.message || 'Request validation failed.',
          details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
          requestId: req.requestId,
        },
      });
      return;
    }
    if (err instanceof HttpError) {
      res.status(err.status).json({
        success: false,
        error: {
          code: err.code,
          message: err.message,
          details: err.details,
          requestId: req.requestId,
        },
      });
      return;
    }
    if (
      err instanceof Error &&
      (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError' || err.name === 'NotBeforeError')
    ) {
      res.status(401).json({
        success: false,
        error: {
          code: err.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN',
          message: 'Session token is expired or invalid. Please sign in again.',
          requestId: req.requestId,
        },
      });
      return;
    }
    console.error(`[API Error ${req.requestId || '-'}]`, err);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected server error occurred.',
        requestId: req.requestId,
      },
    });
  });

  return api;
}
