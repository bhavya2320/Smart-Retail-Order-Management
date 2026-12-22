import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  DEFAULT_COUNTRY_CODE,
  DEFAULT_CURRENCY_CODE,
  DEFAULT_DATE_FORMAT,
  DEFAULT_GST_RATES,
  DEFAULT_LOCALE,
  DEFAULT_TIMEZONE,
  resolveCountry,
} from '../shared/countries.ts';
import { splitPhoneInput } from '../shared/localization.ts';
import { getMongoDb, isMongoEnabled } from './mongo.ts';
import type {
  AuditLog,
  CategoryNode,
  Customer,
  Delivery,
  NotificationItem,
  Order,
  OrderItem,
  PickPackTask,
  Product,
  RefundRecord,
  RepeatOrderTemplate,
  ReturnRecord,
  SeedMeta,
  Shop,
  SkuVariant,
  StockMovement,
  StockReservation,
  SubcategoryNode,
  User,
} from '../shared/types.ts';

export interface StoredUser extends User {
  passwordHash: string;
}

export interface StoredRefreshToken {
  id: string;
  userId: string;
  shopId: string;
  tokenHash: string;
  familyId: string;
  expiresAt: string;
  revokedAt?: string;
  replacedById?: string;
  userAgent?: string;
  createdAt: string;
}

export interface IdempotencyRecord {
  id: string;
  shopId: string;
  key: string;
  endpoint: string;
  requestHash: string;
  statusCode: number;
  responseBody: unknown;
  createdAt: string;
}

export interface DatabaseState {
  version: number;
  seedMeta: SeedMeta | null;
  counters: {
    order: number;
    return: number;
    refund: number;
  };
  shops: Shop[];
  users: StoredUser[];
  refreshTokens: StoredRefreshToken[];
  categories: CategoryNode[];
  subcategories: SubcategoryNode[];
  products: Product[];
  skuVariants: SkuVariant[];
  customers: Customer[];
  orders: Order[];
  orderItems: OrderItem[];
  stockMovements: StockMovement[];
  stockReservations: StockReservation[];
  pickPackTasks: PickPackTask[];
  deliveries: Delivery[];
  returns: ReturnRecord[];
  refunds: RefundRecord[];
  notifications: NotificationItem[];
  auditLogs: AuditLog[];
  idempotencyRecords: IdempotencyRecord[];
  repeatOrderTemplates: RepeatOrderTemplate[];
}

export function createEmptyState(): DatabaseState {
  return {
    version: 4,
    seedMeta: null,
    counters: { order: 1000, return: 200, refund: 300 },
    shops: [],
    users: [],
    refreshTokens: [],
    categories: [],
    subcategories: [],
    products: [],
    skuVariants: [],
    customers: [],
    orders: [],
    orderItems: [],
    stockMovements: [],
    stockReservations: [],
    pickPackTasks: [],
    deliveries: [],
    returns: [],
    refunds: [],
    notifications: [],
    auditLogs: [],
    idempotencyRecords: [],
    repeatOrderTemplates: [],
  };
}

export function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function getDbPath(): string {
  if (process.env.OMS_DB_PATH) {
    return path.resolve(process.env.OMS_DB_PATH);
  }
  if (process.env.OMS_DATA_DIR) {
    return path.join(path.resolve(process.env.OMS_DATA_DIR), 'oms_db.json');
  }
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_LOGIN === 'true') {
    // Serverless demo deployments (e.g. Vercel) ship a read-only bundle filesystem;
    // only the OS temp directory is writable. Set OMS_DB_PATH or OMS_DATA_DIR to a
    // persistent volume if demo data must survive instance restarts.
    return path.join(os.tmpdir(), 'vyaparmitra_demo_oms.json');
  }
  return path.join(path.resolve(process.cwd(), 'data'), 'oms_db.json');
}

function normalizeState(parsed: Partial<DatabaseState>): DatabaseState {
  const state: DatabaseState = {
    ...createEmptyState(),
    ...parsed,
    counters: {
      ...createEmptyState().counters,
      ...(parsed.counters || {}),
    },
  };
  migrateLegacyLocalization(state);
  return state;
}

const MONGO_STATE_COLLECTION = 'oms_state';
const MONGO_STATE_ID = 'state';

interface MongoStateDoc {
  _id: string;
  version: number;
  state: DatabaseState;
  updatedAt: string;
}

const MONGO_MAX_TX_ATTEMPTS = 5;

class OmsDatabase {
  private state: DatabaseState = createEmptyState();
  private loaded = false;
  private txQueue: Promise<unknown> = Promise.resolve();
  private dbPath: string;
  private mongoMode = false;
  private mongoVersion = 0;

  constructor(customPath?: string) {
    this.dbPath = customPath ? path.resolve(customPath) : getDbPath();
  }

  public setPath(customPath: string): void {
    this.dbPath = path.resolve(customPath);
    this.loaded = false;
    this.state = createEmptyState();
  }

  public isMongoMode(): boolean {
    return this.mongoMode;
  }

  /**
   * Activates the MongoDB backend when MONGO_URI is configured and loads the
   * shared state document. Safe to call repeatedly.
   */
  public async initialize(): Promise<void> {
    this.mongoMode = isMongoEnabled();
    if (this.mongoMode) {
      await this.syncFromMongo(true);
    }
  }

  public async flush(): Promise<void> {
    await this.txQueue;
  }

  public load(): DatabaseState {
    if (this.loaded) return this.state;
    if (this.mongoMode) {
      throw new Error('MongoDB state is not loaded yet. Call db.initialize() before using the database.');
    }
    const dir = path.dirname(this.dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    if (fs.existsSync(this.dbPath)) {
      try {
        const raw = fs.readFileSync(this.dbPath, 'utf-8');
        this.state = normalizeState(JSON.parse(raw) as Partial<DatabaseState>);
      } catch (err) {
        console.error('Failed to read database file, starting fresh:', err);
        this.state = createEmptyState();
      }
    } else {
      this.state = createEmptyState();
    }
    this.loaded = true;
    return this.state;
  }

  public persist(state: DatabaseState = this.state): void {
    if (this.mongoMode) {
      throw new Error('persist() is synchronous and cannot write to MongoDB. Use a transaction instead.');
    }
    const dir = path.dirname(this.dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmpPath = `${this.dbPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf-8');
    fs.renameSync(tmpPath, this.dbPath);
  }

  public read<T>(fn: (state: DatabaseState) => T): T {
    this.load();
    return fn(this.state);
  }

  /**
   * Refreshes the in-memory state from MongoDB if another instance committed a
   * newer version. Serialized with transactions so it never interleaves.
   */
  public async sync(): Promise<void> {
    if (!this.mongoMode) return;
    const run = () => this.syncFromMongo(false);
    const next = this.txQueue.then(run, run);
    this.txQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  public async transaction<T>(fn: (state: DatabaseState) => T | Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      for (let attempt = 0; ; attempt++) {
        if (this.mongoMode) {
          await this.syncFromMongo(false);
        }
        this.load();
        const snapshot = structuredClone(this.state);
        const baseVersion = this.mongoVersion;
        try {
          const result = await fn(this.state);
          if (this.mongoMode) {
            const committed = await this.commitToMongo(baseVersion);
            if (!committed) {
              // Another instance committed first: reload and retry on fresh state.
              this.state = snapshot;
              if (attempt + 1 >= MONGO_MAX_TX_ATTEMPTS) {
                throw new HttpError(503, 'DATABASE_CONFLICT', 'Database write conflict. Please retry.');
              }
              continue;
            }
          } else {
            this.persist(this.state);
          }
          return result;
        } catch (err) {
          // Atomic rollback on any error inside the transaction
          this.state = snapshot;
          throw err;
        }
      }
    };
    const next = this.txQueue.then(run, run);
    this.txQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  public resetForTest(nextState: DatabaseState = createEmptyState()): void {
    this.state = nextState;
    this.loaded = true;
    if (this.mongoMode) {
      const baseVersion = this.mongoVersion;
      this.txQueue = this.txQueue
        .then(async () => {
          const committed = await this.commitToMongo(baseVersion);
          if (!committed) {
            await this.syncFromMongo(true);
          }
        })
        .then(
          () => undefined,
          (err) => {
            console.error('Failed to persist reset state to MongoDB:', err);
          }
        );
      return;
    }
    this.persist(this.state);
  }

  private async syncFromMongo(force: boolean): Promise<void> {
    const collection = (await getMongoDb()).collection<MongoStateDoc>(MONGO_STATE_COLLECTION);
    const meta = await collection.findOne<{ version: number }>(
      { _id: MONGO_STATE_ID },
      { projection: { version: 1 } }
    );
    if (!meta) {
      if (!this.loaded || force) {
        this.state = createEmptyState();
        this.mongoVersion = 0;
        this.loaded = true;
      }
      return;
    }
    if (force || !this.loaded || meta.version !== this.mongoVersion) {
      const doc = await collection.findOne<{ version: number; state: DatabaseState }>({
        _id: MONGO_STATE_ID,
      });
      if (doc) {
        this.state = normalizeState(doc.state);
        this.mongoVersion = doc.version;
        this.loaded = true;
      }
    }
  }

  private async commitToMongo(baseVersion: number): Promise<boolean> {
    const collection = (await getMongoDb()).collection<MongoStateDoc>(MONGO_STATE_COLLECTION);
    const payload = { state: this.state, updatedAt: new Date().toISOString() };
    if (baseVersion === 0) {
      try {
        await collection.insertOne({ _id: MONGO_STATE_ID, version: 1, ...payload });
        this.mongoVersion = 1;
        return true;
      } catch (err) {
        if ((err as { code?: number }).code === 11000) {
          return false;
        }
        throw err;
      }
    }
    const replaced = await collection.findOneAndReplace(
      { _id: MONGO_STATE_ID, version: baseVersion },
      { version: baseVersion + 1, ...payload },
      { returnDocument: 'after' }
    );
    if (!replaced) {
      return false;
    }
    this.mongoVersion = baseVersion + 1;
    return true;
  }
}

export const db = new OmsDatabase();

/**
 * Safely backfills missing localization fields on legacy records without overwriting saved preferences.
 */
export function migrateLegacyLocalization(state: DatabaseState): boolean {
  let changed = false;
  const shopMap = new Map<string, Shop>();

  for (const shop of state.shops) {
    const rawShop = shop as Partial<Shop>;
    const inferredCountry = rawShop.countryCode
      ? resolveCountry(rawShop.countryCode)
      : rawShop.countryName
        ? resolveCountry(rawShop.countryName)
        : rawShop.currency === 'USD'
          ? resolveCountry('US')
          : resolveCountry(DEFAULT_COUNTRY_CODE);

    if (!rawShop.countryCode) {
      shop.countryCode = inferredCountry.iso2;
      changed = true;
    }
    if (!rawShop.countryName) {
      shop.countryName = inferredCountry.name;
      changed = true;
    }
    if (!rawShop.callingCode) {
      shop.callingCode = inferredCountry.callingCode;
      changed = true;
    }
    if (!rawShop.currency) {
      shop.currency = inferredCountry.currencyCode || DEFAULT_CURRENCY_CODE;
      changed = true;
    }
    if (!rawShop.locale) {
      shop.locale = inferredCountry.defaultLocale || DEFAULT_LOCALE;
      changed = true;
    }
    if (!rawShop.timezone) {
      shop.timezone = inferredCountry.defaultTimezone || DEFAULT_TIMEZONE;
      changed = true;
    }
    if (!rawShop.dateFormat) {
      shop.dateFormat = inferredCountry.defaultDateFormat || DEFAULT_DATE_FORMAT;
      changed = true;
    }
    if (!rawShop.gstRates) {
      shop.gstRates = [...DEFAULT_GST_RATES];
      changed = true;
    }
    if (shop.phone && (!shop.phoneCountryCode || !shop.phoneNationalNumber)) {
      const split = splitPhoneInput(shop.phone, shop.countryCode);
      shop.phoneCountryCode = split.countryCode;
      shop.phoneNationalNumber = split.nationalNumber;
      changed = true;
    }
    shopMap.set(shop.id, shop);
  }

  for (const cust of state.customers) {
    const shop = shopMap.get(cust.shopId);
    const defaultCountryCode = shop?.countryCode || DEFAULT_COUNTRY_CODE;
    if (!cust.countryCode) {
      const addrCountry = cust.addresses[0]?.countryCode || cust.addresses[0]?.country;
      cust.countryCode = addrCountry ? resolveCountry(addrCountry).iso2 : defaultCountryCode;
      changed = true;
    }
    if (cust.phone && (!cust.phoneCountryCode || !cust.phoneNationalNumber)) {
      const split = splitPhoneInput(cust.phone, cust.countryCode);
      cust.phoneCountryCode = split.countryCode;
      cust.phoneCallingCode = split.callingCode;
      cust.phoneNationalNumber = split.nationalNumber;
      changed = true;
    }
    for (const addr of cust.addresses) {
      if (!addr.countryCode) {
        const resolved = resolveCountry(addr.country || cust.countryCode || defaultCountryCode);
        addr.countryCode = resolved.iso2;
        if (!addr.country) addr.country = resolved.name;
        changed = true;
      }
    }
  }

  const orderCurrencyMap = new Map<string, string>();
  for (const order of state.orders) {
    const shop = shopMap.get(order.shopId);
    if (!order.currency) {
      order.currency = shop?.currency || DEFAULT_CURRENCY_CODE;
      changed = true;
    }
    if (!order.locale) {
      order.locale = shop?.locale || DEFAULT_LOCALE;
      changed = true;
    }
    if (order.deliveryAddress && !order.deliveryAddress.countryCode) {
      const resolved = resolveCountry(order.deliveryAddress.country || shop?.countryCode || DEFAULT_COUNTRY_CODE);
      order.deliveryAddress.countryCode = resolved.iso2;
      changed = true;
    }
    orderCurrencyMap.set(order.id, order.currency);
  }

  for (const ret of state.returns) {
    if (!ret.currency) {
      ret.currency = orderCurrencyMap.get(ret.orderId) || shopMap.get(ret.shopId)?.currency || DEFAULT_CURRENCY_CODE;
      changed = true;
    }
  }

  for (const ref of state.refunds) {
    if (!ref.currency) {
      ref.currency = orderCurrencyMap.get(ref.orderId) || shopMap.get(ref.shopId)?.currency || DEFAULT_CURRENCY_CODE;
      changed = true;
    }
  }

  return changed;
}

export function nextCode(state: DatabaseState, kind: 'order' | 'return' | 'refund'): string {
  state.counters[kind] += 1;
  const num = state.counters[kind];
  if (kind === 'order') return `ORD-${num}`;
  if (kind === 'return') return `RET-${num}`;
  return `REF-${num}`;
}

export function sanitizeUser(user: StoredUser): User {
  const { passwordHash: _passwordHash, ...safe } = user;
  void _passwordHash;
  return safe;
}

export function appendAuditLog(
  state: DatabaseState,
  input: {
    shopId: string;
    actor: User;
    action: string;
    entityType: string;
    entityId: string;
    summary: string;
    metadata?: Record<string, unknown>;
    requestId?: string;
  }
): AuditLog {
  const entry: AuditLog = {
    id: generateId('aud'),
    shopId: input.shopId,
    actorId: input.actor.id,
    actorName: input.actor.name,
    actorRole: input.actor.role,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    summary: input.summary,
    metadata: input.metadata,
    requestId: input.requestId,
    createdAt: new Date().toISOString(),
  };
  state.auditLogs.unshift(entry);
  if (state.auditLogs.length > 2000) {
    state.auditLogs.length = 2000;
  }
  return entry;
}

export function appendNotification(
  state: DatabaseState,
  input: {
    shopId: string;
    type: NotificationItem['type'];
    title: string;
    message: string;
    entityType?: string;
    entityId?: string;
  }
): NotificationItem {
  const item: NotificationItem = {
    id: generateId('ntf'),
    shopId: input.shopId,
    type: input.type,
    title: input.title,
    message: input.message,
    entityType: input.entityType,
    entityId: input.entityId,
    readBy: [],
    createdAt: new Date().toISOString(),
  };
  state.notifications.unshift(item);
  if (state.notifications.length > 300) {
    state.notifications.length = 300;
  }
  return item;
}

export function recordStockMovement(
  state: DatabaseState,
  input: {
    shopId: string;
    productId: string;
    variant: SkuVariant;
    productName: string;
    movementType: StockMovement['movementType'];
    quantity: number;
    previousStock: number;
    newStock: number;
    previousReserved: number;
    newReserved: number;
    orderId?: string;
    orderNumber?: string;
    reason: string;
    actor: Pick<User, 'id' | 'name'>;
  }
): StockMovement {
  if (input.newStock < 0) {
    throw new HttpError(409, 'INSUFFICIENT_STOCK', `Physical stock cannot go negative for SKU ${input.variant.sku}.`);
  }
  if (input.newReserved < 0) {
    throw new HttpError(409, 'INVALID_RESERVATION', `Reserved stock cannot go negative for SKU ${input.variant.sku}.`);
  }
  if (input.newReserved > input.newStock) {
    throw new HttpError(
      409,
      'RESERVATION_EXCEEDS_STOCK',
      `Reserved units (${input.newReserved}) exceed physical stock (${input.newStock}) for SKU ${input.variant.sku}.`
    );
  }
  const mov: StockMovement = {
    id: generateId('mov'),
    shopId: input.shopId,
    productId: input.productId,
    variantId: input.variant.id,
    sku: input.variant.sku,
    productName: input.productName,
    movementType: input.movementType,
    quantity: input.quantity,
    previousStock: input.previousStock,
    newStock: input.newStock,
    previousReserved: input.previousReserved,
    newReserved: input.newReserved,
    orderId: input.orderId,
    orderNumber: input.orderNumber,
    reason: input.reason,
    createdBy: input.actor.id,
    createdByName: input.actor.name,
    createdAt: new Date().toISOString(),
  };
  state.stockMovements.unshift(mov);
  return mov;
}

export class HttpError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function hashPayload(value: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const formulaSafe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(formulaSafe)) {
    return `"${formulaSafe.replace(/"/g, '""')}"`;
  }
  return formulaSafe;
}
