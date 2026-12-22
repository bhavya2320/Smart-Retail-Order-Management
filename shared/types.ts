export type UserRole = 'owner' | 'sales' | 'dispatch';

export type OrderStatus =
  | 'draft'
  | 'pending_confirmation'
  | 'confirmed'
  | 'picking'
  | 'packed'
  | 'dispatched'
  | 'out_for_delivery'
  | 'delivered'
  | 'cancelled'
  | 'returned';

export type MovementType =
  | 'initial_stock'
  | 'stock_received'
  | 'manual_adjustment'
  | 'stock_reservation'
  | 'reservation_release'
  | 'order_fulfillment'
  | 'return_restocking'
  | 'damaged_goods'
  | 'cancellation_restoration';

export type ReservationStatus = 'active' | 'fulfilled' | 'released' | 'expired';

export type DeliveryStatus =
  | 'pending_dispatch'
  | 'ready_for_dispatch'
  | 'dispatched'
  | 'out_for_delivery'
  | 'delivered'
  | 'delivery_failed';

export type ReturnStatus =
  | 'requested'
  | 'approved'
  | 'rejected'
  | 'received'
  | 'refunded'
  | 'closed';

export type ReturnCondition = 'sellable' | 'opened_resellable' | 'damaged' | 'defective';

export type AppEnvironment = 'development' | 'testing' | 'staging' | 'production';

export interface SubcategoryNode {
  id: string;
  shopId: string;
  categoryId: string;
  name: string;
  slug: string;
  attributeLabels: string[];
  productCount?: number;
}

export interface CategoryNode {
  id: string;
  shopId: string;
  name: string;
  slug: string;
  description: string;
  attributeLabels: string[];
  subcategories: SubcategoryNode[];
  productCount?: number;
}

export interface SeedMeta {
  seedBatchId: string;
  seedNumber: number;
  environment: AppEnvironment;
  completedAt: string;
  version: number;
}

export interface TaxBreakdown {
  taxType: 'none' | 'standard' | 'gst_intrastate' | 'gst_interstate' | 'export_zero';
  cgstRatePercent?: number;
  cgstAmount?: number;
  sgstRatePercent?: number;
  sgstAmount?: number;
  igstRatePercent?: number;
  igstAmount?: number;
  placeOfSupply?: string;
  gstin?: string;
}

export interface Shop {
  id: string;
  name: string;
  code: string;
  address: string;
  city?: string;
  district?: string;
  state?: string;
  postalCode?: string;
  countryCode: string;
  countryName: string;
  callingCode: string;
  phone: string;
  phoneCountryCode?: string;
  phoneNationalNumber?: string;
  email: string;
  currency: string;
  currencyManualOverride?: boolean;
  locale: string;
  timezone: string;
  dateFormat: 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD';
  taxRatePercent: number;
  gstEnabled?: boolean;
  gstRegistered?: boolean;
  gstin?: string;
  gstRates?: number[];
  invoicePrefix?: string;
  nextInvoiceNumber?: number;
  maxSalesDiscountPercent: number;
  maxOwnerDiscountPercent: number;
  reservationExpiryHours: number;
  lowStockDefaultThreshold: number;
  isDemoSeed?: boolean;
  description?: string;
  demoScenario?: string;
  environment?: AppEnvironment;
  seedBatchId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface User {
  id: string;
  shopId: string;
  name: string;
  email: string;
  phone?: string;
  phoneCountryCode?: string;
  phoneCallingCode?: string;
  phoneNationalNumber?: string;
  role: UserRole;
  isActive: boolean;
  isDemoSeed?: boolean;
  environment?: AppEnvironment;
  seedBatchId?: string;
  lastLoginAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Product {
  id: string;
  shopId: string;
  name: string;
  description: string;
  category: string;
  subcategory: string;
  categoryId?: string;
  subcategoryId?: string;
  brand: string;
  hsnCode?: string;
  gstRatePercent?: number;
  imageUrl?: string;
  attributes?: Record<string, string>;
  isActive: boolean;
  isDemoSeed?: boolean;
  environment?: AppEnvironment;
  seedBatchId?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface SkuVariant {
  id: string;
  shopId: string;
  productId: string;
  sku: string;
  size: string;
  color: string;
  unit: string;
  sellingPrice: number;
  costPrice: number;
  barcode?: string;
  attributes?: Record<string, string>;
  physicalStock: number;
  reservedStock: number;
  reorderLevel: number;
  isActive: boolean;
  isDemoSeed?: boolean;
  environment?: AppEnvironment;
  seedBatchId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProductWithVariants extends Product {
  variants: (SkuVariant & { availableStock: number })[];
  totalPhysical: number;
  totalReserved: number;
  totalAvailable: number;
  minPrice: number;
  maxPrice: number;
  hasLowStock: boolean;
}

export interface StockMovement {
  id: string;
  shopId: string;
  productId: string;
  variantId: string;
  sku: string;
  productName: string;
  movementType: MovementType;
  quantity: number;
  previousStock: number;
  newStock: number;
  previousReserved: number;
  newReserved: number;
  orderId?: string;
  orderNumber?: string;
  reason: string;
  createdBy: string;
  createdByName: string;
  createdAt: string;
}

export interface CustomerAddress {
  id: string;
  label: string;
  line1: string;
  line2?: string;
  area?: string;
  landmark?: string;
  city: string;
  district?: string;
  state: string;
  postalCode: string;
  country: string;
  countryCode?: string;
  isDefault: boolean;
}

export interface Customer {
  id: string;
  shopId: string;
  name: string;
  phone: string;
  phoneCountryCode?: string;
  phoneCallingCode?: string;
  phoneNationalNumber?: string;
  countryCode?: string;
  gstin?: string;
  email?: string;
  addresses: CustomerAddress[];
  notes: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerWithStats extends Customer {
  orderCount: number;
  totalSpent: number;
  lastOrderAt?: string;
}

export interface OrderItem {
  id: string;
  shopId: string;
  orderId: string;
  productId: string;
  variantId: string;
  productName: string;
  sku: string;
  variantLabel: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  pickedQuantity: number;
  createdAt: string;
}

export interface OrderStatusEvent {
  status: OrderStatus;
  note: string;
  actorId: string;
  actorName: string;
  timestamp: string;
}

export interface Order {
  id: string;
  shopId: string;
  orderNumber: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: CustomerAddress;
  status: OrderStatus;
  currency: string;
  locale?: string;
  subtotal: number;
  discountType: 'none' | 'percentage' | 'fixed';
  discountValue: number;
  discountAmount: number;
  taxRatePercent: number;
  taxAmount: number;
  taxBreakdown?: TaxBreakdown;
  invoiceNumber?: string;
  totalAmount: number;
  notes: string;
  idempotencyKey?: string;
  assignedSalesId: string;
  assignedSalesName: string;
  statusHistory: OrderStatusEvent[];
  createdAt: string;
  updatedAt: string;
}

export interface StockReservation {
  id: string;
  shopId: string;
  orderId: string;
  orderNumber: string;
  productId: string;
  variantId: string;
  sku: string;
  quantity: number;
  status: ReservationStatus;
  expiresAt: string;
  releasedAt?: string;
  fulfilledAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PickChecklistItem {
  orderItemId: string;
  variantId: string;
  sku: string;
  productName: string;
  variantLabel: string;
  requiredQty: number;
  pickedQty: number;
  checked: boolean;
}

export interface PackChecklistStep {
  id: string;
  label: string;
  checked: boolean;
}

export interface PickPackTask {
  id: string;
  shopId: string;
  orderId: string;
  orderNumber: string;
  status: 'pending_pick' | 'picking' | 'ready_to_pack' | 'packed';
  items: PickChecklistItem[];
  packingChecklist: PackChecklistStep[];
  packingNotes: string;
  packageCount: number;
  weightKg?: number;
  pickedBy?: string;
  pickedByName?: string;
  pickedAt?: string;
  packedBy?: string;
  packedByName?: string;
  packedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DeliveryEvent {
  status: DeliveryStatus;
  note: string;
  actorId: string;
  actorName: string;
  timestamp: string;
}

export interface Delivery {
  id: string;
  shopId: string;
  orderId: string;
  orderNumber: string;
  customerName: string;
  destination: string;
  status: DeliveryStatus;
  carrier: string;
  trackingRef: string;
  recipientName?: string;
  proofImageUrl?: string;
  notes: string;
  dispatchedAt?: string;
  deliveredAt?: string;
  history: DeliveryEvent[];
  updatedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReturnLineItem {
  orderItemId: string;
  productId: string;
  variantId: string;
  sku: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  lineRefundAmount: number;
  condition: ReturnCondition;
  restocked: boolean;
}

export interface ReturnRecord {
  id: string;
  shopId: string;
  returnNumber: string;
  orderId: string;
  orderNumber: string;
  customerId: string;
  customerName: string;
  status: ReturnStatus;
  reason: string;
  evidenceImageUrl?: string;
  items: ReturnLineItem[];
  currency?: string;
  locale?: string;
  requestedAmount: number;
  approvedAmount: number;
  reviewNote: string;
  requestedBy: string;
  requestedByName: string;
  reviewedBy?: string;
  reviewedByName?: string;
  reviewedAt?: string;
  receivedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface RefundRecord {
  id: string;
  shopId: string;
  refundNumber: string;
  returnId: string;
  returnNumber: string;
  orderId: string;
  orderNumber: string;
  customerName: string;
  amount: number;
  currency?: string;
  locale?: string;
  method: 'original_payment' | 'bank_transfer' | 'cash' | 'store_credit';
  reference: string;
  note: string;
  processedBy: string;
  processedByName: string;
  processedAt: string;
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  shopId: string;
  type: 'order' | 'inventory' | 'delivery' | 'return' | 'system';
  title: string;
  message: string;
  entityType?: string;
  entityId?: string;
  readBy: string[];
  createdAt: string;
}

export interface AuditLog {
  id: string;
  shopId: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  metadata?: Record<string, unknown>;
  requestId?: string;
  createdAt: string;
}

export interface RepeatOrderTemplate {
  id: string;
  shopId: string;
  name: string;
  customerId: string;
  customerName: string;
  items: { variantId: string; sku: string; productName: string; quantity: number }[];
  discountType: 'none' | 'percentage' | 'fixed';
  discountValue: number;
  notes: string;
  createdBy: string;
  createdAt: string;
}

export interface OrderDetailResponse {
  order: Order;
  items: OrderItem[];
  reservations: StockReservation[];
  pickPackTask: PickPackTask | null;
  delivery: Delivery | null;
  returns: ReturnRecord[];
  refunds: RefundRecord[];
}

export interface DashboardResponse {
  range: string;
  currency?: string;
  kpis: {
    todaySales: number;
    weeklySales: number;
    monthlySales: number;
    periodSales: number;
    averageOrderValue: number;
    totalOrders: number;
    pendingOrders: number;
    packingOrders: number;
    dispatchedOrders: number;
    deliveredOrders: number;
    returnsCount: number;
    refundTotal: number;
    lowStockCount: number;
    totalCustomers: number;
    fulfillmentRate: number;
  };
  salesChart: { date: string; sales: number; orders: number }[];
  statusDistribution: { status: string; label: string; count: number }[];
  recentOrders: Order[];
  recentMovements: StockMovement[];
  lowStockAlerts: {
    variantId: string;
    productId: string;
    productName: string;
    sku: string;
    availableStock: number;
    physicalStock: number;
    reservedStock: number;
    reorderLevel: number;
  }[];
}

export interface VerificationCheck {
  name: string;
  passed: boolean;
  checkedCount: number;
  issueCount: number;
  details?: string;
}

export interface VerificationReport {
  ok: boolean;
  environment: string;
  seedBatchId: string | null;
  checkedAt: string;
  counts: {
    shops: number;
    users: number;
    categories: number;
    subcategories: number;
    products: number;
    variants: number;
    customers: number;
    addresses: number;
    orders: number;
    orderItems: number;
    stockMovements: number;
    stockReservations: number;
    pickPackTasks: number;
    deliveries: number;
    returns: number;
    refunds: number;
    notifications: number;
    auditLogs: number;
    repeatOrderTemplates: number;
    lowStockVariants: number;
    outOfStockVariants: number;
  };
  checks: VerificationCheck[];
}

export interface ReturnableItemInfo {
  orderItemId: string;
  productId: string;
  variantId: string;
  sku: string;
  productName: string;
  variantLabel: string;
  unitPrice: number;
  orderedQuantity: number;
  alreadyReturnedQuantity: number;
  returnableQuantity: number;
}
