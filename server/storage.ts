import { withinWindow, policyKey, parsePolicy, defaultPolicy, type CorrectionKey } from "@shared/correction-window";
import { applyDebtPayment, debtAmount, exceedsCreditLimit } from "@shared/sale-finance";
import { customerPhoneKey } from "../shared/customer-phone.ts";
import { previousRange, orderFunnel, settlementMatches } from "@shared/reporting";
import { db } from "./db";
import { assertOrderInvoice, checkoutAmounts, assertExpectedBalance, type OrderCheckoutMethod } from "@shared/order-checkout";
import { fixed, lineAmount, MAX_AMOUNT_MINOR, scaled } from "@shared/guest-order";
import { resolveMethodFactorFromProduct } from "@shared/unit-config";

import { eq, desc, sql, and, or, gt, gte, lt, lte, like, ilike, asc, inArray } from "drizzle-orm";
import bcrypt from "bcrypt";
import {
  shops,
  users,
  products,
  inventoryBatches,
  suppliers,
  supplierProducts,
  customers,
  reservedInventory,
  sales,
  saleItems,
  payments,
  orders,
  orderItems,
  notifications,
  notificationReads,
  activityLogs,
  currencyRates,
  settings,
  expenses,
  followUps,
  appointments,
  customPages,
  pagePermissions,
  actionPermissions,
  customerCustomFields,
  customerCustomFieldValues,
  stockMovements,
  supplierPayments,
  settlementHistory,
  cashSettlements,
  shipments,
  shipmentItems,
  productSalesMethods,
  manualDebts,
  manualDebtPayments,
  insertManualDebtSchema,
  insertManualDebtPaymentSchema,
  type User,
  type InsertUser,
  type Product,
  type InsertProduct,
  type InventoryBatch,
  type InsertInventoryBatch,
  type Supplier,
  type InsertSupplier,
  type SupplierProduct,
  type InsertSupplierProduct,
  type Customer,
  type InsertCustomer,
  type Sale,
  type InsertSale,
  type SaleItem,
  type InsertSaleItem,
  type Payment,
  type InsertPayment,
  type Order,
  type InsertOrder,
  type OrderItem,
  type InsertOrderItem,
  type Notification,
  type InsertNotification,
  type ActivityLog,
  type InsertActivityLog,
  type CurrencyRate,
  type InsertCurrencyRate,
  type Setting,
  type InsertSetting,
  type Expense,
  type InsertExpense,
  type FollowUp,
  type InsertFollowUp,
  type Appointment,
  type InsertAppointment,
  type CustomPage,
  type InsertCustomPage,
  type PagePermission,
  type ActionPermission,
  type CustomerCustomField,
  type InsertCustomerCustomField,
  type CustomerCustomFieldValue,
  type StockMovement,
  type InsertStockMovement,
  type SupplierPayment,
  type InsertSupplierPayment,
  type SettlementHistory,
  type InsertSettlementHistory,
  type CashSettlement,
  type InsertCashSettlement,
} from "@shared/schema";

// A failed join leaves the order visible to staff without exposing a different invoice.
export function linkedOrderInvoice() {
  return and(eq(orders.saleId,sales.id), eq(orders.customerId,sales.customerId),
    sql`${orders.shopId} IS NOT DISTINCT FROM ${sales.shopId}`, eq(orders.totalAmount,sales.total));
}

function toNumber(value: unknown, fallback = 0): number {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

const activeSale=sql`${sales.cancelledAt} is null`;
async function enforceWindow(tx:any,createdAt:Date,action:CorrectionKey){
  const [row]=await tx.select({value:settings.value}).from(settings).where(eq(settings.key,policyKey)).for("share");
  const policy=parsePolicy(row?.value)??defaultPolicy;
  if(policy.disabled?.includes(action))throw Error("CORRECTION_DISABLED");
  const hours=policy[action];
  if(!withinWindow(createdAt,hours)) throw Error("CORRECTION_EXPIRED");
}

async function deductInventoryBatchesFIFO(tx: any, productId: number, quantityToDeduct: string | number, preferredBatchId?: number | null, shopId?: number | null) {
  let remainingToDeduct = scaled(typeof quantityToDeduct === "number" ? quantityToDeduct.toFixed(2) : quantityToDeduct);
  const allocations: {batchId:number; quantity:string; unitCost:string; totalValue:string}[] = [];
  if (remainingToDeduct <= 0n) {
    return { firstBatchId: preferredBatchId ?? null, allocations };
  }

  let firstBatchId: number | null = null;
  const seen = new Set<number>();
  const batches: any[] = [];

  if (preferredBatchId) {
    const preferred = await tx.select().from(inventoryBatches).where(and(eq(inventoryBatches.id, preferredBatchId), eq(inventoryBatches.productId, productId), ...(shopId ? [eq(inventoryBatches.shopId, shopId)] : []))).for("update");
    if (!preferred[0]) throw Error("Selected batch does not belong to this product and branch");
    if (toNumber(preferred[0].remainingQuantity, 0) > 0) {
      batches.push(preferred[0]);
      seen.add(preferred[0].id);
    }
  }

  const fifoConditions: any[] = [eq(inventoryBatches.productId, productId), gt(inventoryBatches.remainingQuantity, '0')];
  if (shopId) fifoConditions.push(eq(inventoryBatches.shopId, shopId));
  const fifoBatches = await tx.select().from(inventoryBatches)
    .where(and(...fifoConditions))
    .orderBy(asc(inventoryBatches.receivedDate), asc(inventoryBatches.id)).for("update");

  for (const batch of fifoBatches) {
    if (!seen.has(batch.id)) batches.push(batch);
  }

  for (const batch of batches) {
    if (remainingToDeduct <= 0n) break;

    const batchRemaining = scaled(batch.remainingQuantity);
    if (batchRemaining <= 0n) continue;

    const deductAmount = batchRemaining < remainingToDeduct ? batchRemaining : remainingToDeduct;
    const nextRemaining = batchRemaining - deductAmount;

    await tx.update(inventoryBatches)
      .set({ remainingQuantity: fixed(nextRemaining) })
      .where(eq(inventoryBatches.id, batch.id));

    if (!firstBatchId) firstBatchId = batch.id;
    allocations.push({batchId:batch.id,quantity:fixed(deductAmount),unitCost:batch.costPrice,totalValue:fixed(lineAmount(fixed(deductAmount),batch.costPrice))});
    remainingToDeduct -= deductAmount;
  }

  if (remainingToDeduct > 0n) {
    throw new Error(`Insufficient stock. Missing ${fixed(remainingToDeduct)} base units for product ${productId}`);
  }

  return { firstBatchId, allocations };
}

async function restoreInventoryQuantity(tx: any, productId: number, quantityToRestore: string | number, preferredBatchId?: number | null, shopId?: number | null) {
  let remaining = scaled(quantityToRestore);
  if (!remaining) return;
  const conditions = [eq(inventoryBatches.productId,productId)];
  if (shopId) conditions.push(eq(inventoryBatches.shopId,shopId));
  // Take locks in the same sequence as FIFO deductions, then prefer the recorded batch.
  const batches = await tx.select().from(inventoryBatches).where(and(...conditions))
    .orderBy(asc(inventoryBatches.receivedDate),asc(inventoryBatches.id)).for("update");
  const preferred = batches.find((batch:{id:number})=>batch.id===preferredBatchId);
  if(preferredBatchId && !preferred)throw Error("SALE_EDIT_BATCH_MISMATCH");
  const ordered = batches.reverse().filter((b:{id:number})=>b.id!==preferredBatchId);
  if (preferred) ordered.unshift(preferred);
  for (const batch of ordered) {
    if (!remaining) break;
    const current = scaled(batch.remainingQuantity);
    const space = scaled(batch.quantity) - current;
    if (space<=0n)continue;
    const addition = space<remaining ? space : remaining;
    await tx.update(inventoryBatches).set({remainingQuantity:fixed(current+addition)})
      .where(eq(inventoryBatches.id,batch.id));
    remaining -= addition;
  }
  if (remaining) throw Error("SALE_EDIT_STOCK_MISMATCH");
}

// ============================================
// REPORT TYPES INTERFACES
// ============================================

export interface ReportStats {
  salesSummary: {
    totalSales: number;
    totalRevenue: string;
    averageOrder: string;
    topProducts: Array<{ name: string; quantity: number; revenue: string }>;
  };
  customerStats: {
    totalCustomers: number;
    newCustomers: number;
    topCustomers: Array<{ name: string; totalSpent: string; orderCount: number }>;
  };
  inventoryStats: {
    totalProducts: number;
    lowStockCount: number;
    totalValue: string;
  };
  paymentStats: {
    totalCollected: string;
    pendingAmount: string;
    overdueAmount: string;
  };
}

export interface OrdersReportStats {
  totalOrders: number;
  completedOrders: number;
  pendingOrders: number;
  cancelledOrders: number;
  averageOrderValue: string;
  orderTimeline: Array<{ status: string; count: number }>;
  topCustomersByOrders: Array<{ name: string; orderCount: number; totalValue: string }>;
}

export interface OrderConversionStats {
  conversionRate: number;
  pendingToConfirmed: number;
  confirmedToProcessing: number;
  processingToDelivered: number;
  averageProcessingTime: number;
}

export interface ProductPerformanceStats {
  id: number;
  name: string;
  sku: string;
  totalSold: number;
  totalRevenue: string;
  averagePrice: string;
  stockLevel: number;
  stockThreshold: number;
  performanceScore: number;
}

export interface ChartData {
  salesTrend: Array<{ date: string; sales: number; revenue: number }>;
  paymentMethods: Array<{ name: string; value: number }>;
  customerTypes: Array<{ name: string; value: number }>;
  orderStatusTrend: Array<{ date: string; status: string; count: number }>;
  trends: {
    revenue: { value: number; change: number };
    salesCount: { value: number; change: number };
    collections: { value: number; change: number };
    orders: { value: number; change: number };
  };
}

// ============================================
// UTILITY CLASSES
// ============================================

class DateRangeHelper {
  getDateRange(period: string): { startDate: Date; endDate: Date } {
    if (period?.startsWith("range:")) {
      const [, startRaw, endRaw] = period.split(":");
      if (/^\d{4}-\d{2}-\d{2}$/.test(startRaw || "") && /^\d{4}-\d{2}-\d{2}$/.test(endRaw || "")) {
        const startDate = new Date(`${startRaw}T00:00:00.000`);
        const endDate = new Date(`${endRaw}T23:59:59.999`);
        if (!Number.isNaN(startDate.getTime()) && !Number.isNaN(endDate.getTime())) {
          return { startDate, endDate };
        }
      }
    }

    const now = new Date();
    const startDate = new Date(now);
    const endDate = new Date(now);

    switch (period) {
      case "today":
        startDate.setHours(0, 0, 0, 0);
        endDate.setHours(23, 59, 59, 999);
        break;
      case "this_week":
        const day = now.getDay();
        const diff = now.getDate() - day + (day === 0 ? -6 : 1);
        startDate.setDate(diff);
        startDate.setHours(0, 0, 0, 0);
        endDate.setHours(23, 59, 59, 999);
        break;
      case "this_month":
        startDate.setDate(1);
        startDate.setHours(0, 0, 0, 0);
        endDate.setMonth(endDate.getMonth() + 1, 0);
        endDate.setHours(23, 59, 59, 999);
        break;
      case "last_month":
        startDate.setMonth(startDate.getMonth() - 1, 1);
        startDate.setHours(0, 0, 0, 0);
        endDate.setMonth(endDate.getMonth(), 0);
        endDate.setHours(23, 59, 59, 999);
        break;
      case "this_year":
        startDate.setMonth(0, 1);
        startDate.setHours(0, 0, 0, 0);
        endDate.setMonth(11, 31);
        endDate.setHours(23, 59, 59, 999);
        break;
      default:
        startDate.setDate(startDate.getDate() - 30);
        startDate.setHours(0, 0, 0, 0);
        endDate.setHours(23, 59, 59, 999);
    }

    return { startDate, endDate };
  }
}

class BatchNumberGenerator {
  generate(productId: number, productSku?: string | null): string {
    const now = new Date();

    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const dd = String(now.getDate()).padStart(2, "0");
    const hh = String(now.getHours()).padStart(2, "0");
    const mi = String(now.getMinutes()).padStart(2, "0");
    const ss = String(now.getSeconds()).padStart(2, "0");
    const seq = String(now.getTime()).slice(-3);

    const productRef = productSku
      ? productSku.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 6)
      : `P${String(productId).padStart(4, "0")}`;

    return `JFB-${productRef}-${yyyy}${mm}${dd}-${hh}${mi}${ss}-${seq}`;
  }
}

type CustomerTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export class DuplicateCustomerPhone extends Error {
  constructor(public existing: Customer) {
    super("Customer phone already in use");
  }
}

// Serialize all writers of a particular branch/phone, including guest orders.
// Search legacy phone formats by suffix, then confirm the full canonical number.
async function matchingCustomer(tx: CustomerTx, shopId: number | null | undefined, phone: string, exceptId?: number) {
  const key = customerPhoneKey(phone);
  if (!key) return;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"customer:" + shopId + ":" + key}))`);
  const candidates = await tx.select().from(customers).where(and(
    shopId == null ? sql`${customers.shopId} IS NULL` : eq(customers.shopId, shopId),
    eq(customers.isSystem, false), eq(customers.isDefault, false),
    sql`regexp_replace(${customers.phone}, '[^0-9]', '', 'g') like ${"%" + key.slice(-9)}`
  )).orderBy(desc(customers.isActive), asc(customers.id));
  return candidates.find(row => row.id !== exceptId && customerPhoneKey(row.phone) === key);
}

export async function findOrCreateCustomer(tx: CustomerTx, data: InsertCustomer) {
  const existing = await matchingCustomer(tx, data.shopId, data.phone);
  if (existing) return {customer: existing, created: false};
  const [customer] = await tx.insert(customers).values(data).returning();
  return {customer, created: true};
}

class TransactionManager {
  constructor(private db: any) {}

  async execute<T>(callback: (tx: any) => Promise<T>): Promise<T> {
    return await this.db.transaction(async (tx: any) => {
      return await callback(tx);
    });
  }
}

// ============================================
// REPORT SERVICE
// ============================================

class ReportService {
  private dateRangeHelper: DateRangeHelper;

  constructor(private db: any, private storage: any) {
    this.dateRangeHelper = new DateRangeHelper();
  }

  // Use the same receipt sources for the collection total and payment-method chart.
  private async receiptStats(start: Date, end: Date, shopId?: number) {
    const combined = new Map<string, number>();
    let cents = 0;
    for (const table of [payments, manualDebtPayments]) {
      const conditions = [gte(table.createdAt, start), lte(table.createdAt, end)];
      if (shopId) conditions.push(eq(table.shopId, shopId));
      const rows = await this.db.select({
        method: table.paymentMethod,
        count: sql<number>`COUNT(*)`,
        amount: sql<string>`COALESCE(SUM(${table.amount}), 0)`,
      }).from(table).where(and(...conditions)).groupBy(table.paymentMethod);
      for (const row of rows) {
        const method = String(row.method || "other").trim().toLowerCase();
        if (method === "credit") continue;
        combined.set(method, (combined.get(method) ?? 0) + Number(row.count));
        cents += Math.round(Number(row.amount) * 100);
      }
    }
    return { total: (cents / 100).toFixed(2), methods: Array.from(combined, ([name, value]) => ({name, value})) };
  }

  async getSalesReportStats(period: string, shopId?: number): Promise<ReportStats> {
    const { startDate, endDate } = this.dateRangeHelper.getDateRange(period);

    const salesPeriodConditions = [activeSale,gte(sales.createdAt, startDate), lte(sales.createdAt, endDate)];
    const customerPeriodConditions = [lte(customers.createdAt, endDate)];
    if (shopId) {
      salesPeriodConditions.push(eq(sales.shopId, shopId));
      customerPeriodConditions.push(eq(customers.shopId, shopId));
    }

    try {
      const salesResult = await this.db
        .select({
          count: sql<number>`COUNT(*)`,
          totalRevenue: sql<string>`COALESCE(SUM(${sales.total}::decimal), 0)`,
          totalSales: sql<number>`COUNT(DISTINCT ${sales.id})`,
        })
        .from(sales)
        .where(and(...salesPeriodConditions));

      const customerResult = await this.db
        .select({
          totalCustomers: sql<number>`COUNT(DISTINCT ${customers.id})`,
          newCustomers: sql<number>`COUNT(DISTINCT CASE WHEN ${customers.createdAt} >= ${startDate} THEN ${customers.id} END)`,
        })
        .from(customers)
        .where(and(...customerPeriodConditions));

      const productsList = await this.storage.getAllProducts(shopId);
      const lowStockCount = productsList.filter(p => p.isActive && p.currentStock <= p.lowStockThreshold).length;
      const [valuation] = await this.db.select({value:sql<string>`COALESCE(SUM(${inventoryBatches.remainingQuantity} * ${inventoryBatches.costPrice}),0)`}).from(inventoryBatches).where(shopId?eq(inventoryBatches.shopId,shopId):undefined);
      const totalInventoryValue = Number(valuation?.value || 0);
      const collections = await this.receiptStats(startDate, endDate, shopId);

      const paymentResult = await this.db
        .select({
          pendingAmount: sql<string>`COALESCE(SUM(CASE WHEN ${sales.paymentStatus} IN ('pending', 'partial') THEN ${sales.balance}::decimal ELSE 0 END), 0)`,
          overdueAmount: sql<string>`COALESCE(SUM(CASE WHEN ${sales.paymentStatus} = 'overdue' THEN ${sales.balance}::decimal ELSE 0 END), 0)`,
        })
        .from(sales)
        .where(and(...salesPeriodConditions));

      const topProductsResult = await this.db
        .select({
          name: products.name,
          quantity: sql<number>`COALESCE(SUM(${saleItems.quantity}::decimal), 0)`,
          revenue: sql<string>`COALESCE(SUM(${saleItems.totalPrice}::decimal), 0)`,
        })
        .from(saleItems)
        .innerJoin(sales, eq(saleItems.saleId, sales.id))
        .innerJoin(products, eq(saleItems.productId, products.id))
        .where(and(...salesPeriodConditions))
        .groupBy(products.id, products.name)
        .orderBy(sql`SUM(${saleItems.totalPrice}::decimal) DESC`)
        .limit(10);

      const topCustomersResult = await this.db
        .select({
          name: customers.name,
          totalSpent: sql<string>`COALESCE(SUM(${sales.total}::decimal), 0)`,
          orderCount: sql<number>`COUNT(${sales.id})`,
        })
        .from(sales)
        .innerJoin(customers, eq(sales.customerId, customers.id))
        .where(and(...salesPeriodConditions))
        .groupBy(customers.id, customers.name)
        .orderBy(sql`SUM(${sales.total}::decimal) DESC`)
        .limit(10);

      const totalSales = Number(salesResult[0]?.totalSales) || 0;
      const totalRevenue = salesResult[0]?.totalRevenue || "0";
      const averageOrder = totalSales > 0 ? (parseFloat(totalRevenue) / totalSales).toFixed(2) : "0";

      return {
        salesSummary: {
          totalSales,
          totalRevenue,
          averageOrder,
          topProducts: topProductsResult.map(p => ({ name: p.name, quantity: Number(p.quantity), revenue: p.revenue })),
        },
        customerStats: {
          totalCustomers: Number(customerResult[0]?.totalCustomers) || 0,
          newCustomers: Number(customerResult[0]?.newCustomers) || 0,
          topCustomers: topCustomersResult.map(c => ({ name: c.name, totalSpent: c.totalSpent, orderCount: Number(c.orderCount) })),
        },
        inventoryStats: {
          totalProducts: productsList.filter(p => p.isActive).length,
          lowStockCount,
          totalValue: totalInventoryValue.toFixed(2),
        },
        paymentStats: {
          totalCollected: collections?.total || "0",
          pendingAmount: paymentResult[0]?.pendingAmount || "0",
          overdueAmount: paymentResult[0]?.overdueAmount || "0",
        },
      };
    } catch (error) {
      console.error("Error fetching sales report stats:", error);
      throw new Error("Failed to fetch sales report stats");
    }
  }

  async getChartData(period: string, shopId?: number): Promise<ChartData> {
    const { startDate, endDate } = this.dateRangeHelper.getDateRange(period);

    const day = (date: Date) => [date.getFullYear(), String(date.getMonth()+1).padStart(2,"0"), String(date.getDate()).padStart(2,"0")].join("-");
    const previous = previousRange(day(startDate), day(endDate));
    if (!previous) throw new Error("Invalid comparison period");
    const previousPeriod = `range:${previous.from}:${previous.to}`;
    const {startDate: previousStartDate, endDate: previousEndDate} = this.dateRangeHelper.getDateRange(previousPeriod);

    const salesPeriodConditions = [activeSale,gte(sales.createdAt, startDate), lte(sales.createdAt, endDate)];
    const orderPeriodConditions = [gte(orders.createdAt, startDate), lte(orders.createdAt, endDate)];
    const previousOrderConditions = [gte(orders.createdAt, previousStartDate), lte(orders.createdAt, previousEndDate)];
    if (shopId) {
      salesPeriodConditions.push(eq(sales.shopId, shopId));
      orderPeriodConditions.push(eq(orders.shopId, shopId));
      previousOrderConditions.push(eq(orders.shopId, shopId));
    }

    try {
      const salesTrendResult = await this.db
        .select({
          date: sql<string>`DATE(${sales.createdAt})::text`,
          sales: sql<number>`COUNT(DISTINCT ${sales.id})`,
          revenue: sql<number>`COALESCE(SUM(${sales.total}::decimal), 0)`,
        })
        .from(sales)
        .where(and(...salesPeriodConditions))
        .groupBy(sql`DATE(${sales.createdAt})`)
        .orderBy(sql`DATE(${sales.createdAt})`);

      const paymentMethodsResult = (await this.receiptStats(startDate, endDate, shopId)).methods;

      const customerTypesResult = await this.db
        .select({
          name: customers.type,
          value: sql<number>`COALESCE(SUM(${sales.total}::decimal), 0)`,
        })
        .from(sales)
        .innerJoin(customers, eq(sales.customerId, customers.id))
        .where(and(...salesPeriodConditions))
        .groupBy(customers.type);

      const orderStatusResult = await this.db
        .select({
          date: sql<string>`DATE(${orders.createdAt})::text`,
          status: orders.status,
          count: sql<number>`COUNT(*)`,
        })
        .from(orders)
        .where(and(...orderPeriodConditions))
        .groupBy(sql`DATE(${orders.createdAt})`, orders.status)
        .orderBy(sql`DATE(${orders.createdAt})`);

      let currentRevenue = 0;
      let previousRevenue = 0;
      let currentSales = 0;
      let previousSales = 0;
      let currentCollections = 0;
      let previousCollections = 0;
      let currentOrderCount = 0;
      let previousOrderCount = 0;

      const currentStats = await this.getSalesReportStats(period, shopId);
      currentRevenue = parseFloat(currentStats.salesSummary.totalRevenue);
      currentSales = currentStats.salesSummary.totalSales;
      currentCollections = parseFloat(currentStats.paymentStats.totalCollected);

      const previousStats = await this.getSalesReportStats(previousPeriod, shopId);
      previousRevenue = parseFloat(previousStats.salesSummary.totalRevenue);
      previousSales = previousStats.salesSummary.totalSales;
      previousCollections = parseFloat(previousStats.paymentStats.totalCollected);

      const revenueChange = previousRevenue !== 0 ? ((currentRevenue - previousRevenue) / previousRevenue) * 100 : currentRevenue > 0 ? 100 : 0;
      const salesChange = previousSales !== 0 ? ((currentSales - previousSales) / previousSales) * 100 : currentSales > 0 ? 100 : 0;
      const collectionsChange = previousCollections !== 0 ? ((currentCollections - previousCollections) / previousCollections) * 100 : currentCollections > 0 ? 100 : 0;

      const currentOrders = await this.db
        .select({ count: sql<number>`COUNT(*)` })
        .from(orders)
        .where(and(...orderPeriodConditions));

      const previousOrders = await this.db
        .select({ count: sql<number>`COUNT(*)` })
        .from(orders)
        .where(and(...previousOrderConditions));

      currentOrderCount = Number(currentOrders[0]?.count) || 0;
      previousOrderCount = Number(previousOrders[0]?.count) || 0;
      const ordersChange = previousOrderCount !== 0 ? ((currentOrderCount - previousOrderCount) / previousOrderCount) * 100 : currentOrderCount > 0 ? 100 : 0;

      return {
        salesTrend: salesTrendResult.map(r => ({ date: r.date, sales: Number(r.sales), revenue: Number(r.revenue) })),
        paymentMethods: paymentMethodsResult,
        customerTypes: customerTypesResult.map(r => ({ name: r.name, value: Number(r.value) })),
        orderStatusTrend: orderStatusResult.map(r => ({ date: r.date, status: r.status, count: Number(r.count) })),
        trends: {
          revenue: { value: currentRevenue, change: revenueChange },
          salesCount: { value: currentSales, change: salesChange },
          collections: { value: currentCollections, change: collectionsChange },
          orders: { value: currentOrderCount, change: ordersChange },
        },
      };
    } catch (error) {
      console.error("Error fetching chart data:", error);
      throw new Error("Failed to fetch chart data");
    }
  }

  async getOrdersReportStats(period: string, shopId?: number): Promise<OrdersReportStats> {
    const { startDate, endDate } = this.dateRangeHelper.getDateRange(period);
    const orderPeriodConditions = [gte(orders.createdAt, startDate), lte(orders.createdAt, endDate)];
    if (shopId) orderPeriodConditions.push(eq(orders.shopId, shopId));

    try {
      const ordersResult = await this.db
        .select({
          totalOrders: sql<number>`COUNT(*)`,
          completedOrders: sql<number>`COUNT(CASE WHEN ${orders.status} IN ('completed', 'delivered') THEN 1 END)`,
          pendingOrders: sql<number>`COUNT(CASE WHEN ${orders.status} IN ('pending', 'confirmed', 'processing') THEN 1 END)`,
          cancelledOrders: sql<number>`COUNT(CASE WHEN ${orders.status} = 'cancelled' THEN 1 END)`,
          totalValue: sql<string>`COALESCE(SUM(${orders.totalAmount}::decimal), 0)`,
        })
        .from(orders)
        .where(and(...orderPeriodConditions));

      const orderTimelineResult = await this.db
        .select({
          status: orders.status,
          count: sql<number>`COUNT(*)`,
        })
        .from(orders)
        .where(and(...orderPeriodConditions))
        .groupBy(orders.status);

      const topCustomersResult = await this.db
        .select({
          name: customers.name,
          orderCount: sql<number>`COUNT(${orders.id})`,
          totalValue: sql<string>`COALESCE(SUM(${orders.totalAmount}::decimal), 0)`,
        })
        .from(orders)
        .innerJoin(customers, eq(orders.customerId, customers.id))
        .where(and(...orderPeriodConditions))
        .groupBy(customers.id, customers.name)
        .orderBy(sql`COUNT(${orders.id}) DESC`)
        .limit(10);

      const totalOrders = Number(ordersResult[0]?.totalOrders) || 0;
      const totalValue = ordersResult[0]?.totalValue || "0";
      const averageOrderValue = totalOrders > 0 ? (parseFloat(totalValue) / totalOrders).toFixed(2) : "0";

      return {
        totalOrders,
        completedOrders: Number(ordersResult[0]?.completedOrders) || 0,
        pendingOrders: Number(ordersResult[0]?.pendingOrders) || 0,
        cancelledOrders: Number(ordersResult[0]?.cancelledOrders) || 0,
        averageOrderValue,
        orderTimeline: orderTimelineResult.map(r => ({ status: r.status, count: Number(r.count) })),
        topCustomersByOrders: topCustomersResult.map(c => ({ name: c.name, orderCount: Number(c.orderCount), totalValue: c.totalValue })),
      };
    } catch (error) {
      console.error("Error fetching orders report stats:", error);
      throw new Error("Failed to fetch orders report stats");
    }
  }

  async getOrderConversionStats(period: string, shopId?: number): Promise<OrderConversionStats> {
    const { startDate, endDate } = this.dateRangeHelper.getDateRange(period);
    const orderPeriodConditions = [gte(orders.createdAt, startDate), lte(orders.createdAt, endDate)];
    if (shopId) orderPeriodConditions.push(eq(orders.shopId, shopId));

    try {
      const statusChanges = await this.db
        .select({ status: orders.status, updatedAt: orders.updatedAt, createdAt: orders.createdAt })
        .from(orders)
        .where(and(...orderPeriodConditions));

      const totalOrders = statusChanges.length;
      const pendingOrders = statusChanges.filter(o => o.status === 'pending').length;
      const confirmedOrders = statusChanges.filter(o => o.status === 'confirmed').length;
      const processingOrders = statusChanges.filter(o => o.status === 'processing').length;
      const deliveredOrders = statusChanges.filter(o => o.status === 'delivered' || o.status === 'completed').length;

      const { pendingToConfirmed, confirmedToProcessing, processingToDelivered } =
        orderFunnel(pendingOrders, confirmedOrders, processingOrders, deliveredOrders);
      const conversionRate = totalOrders > 0 ? (deliveredOrders / totalOrders) * 100 : 0;

      const completedOrders = statusChanges.filter(o => o.status === 'delivered' || o.status === 'completed');
      let totalProcessingTime = 0;

      for (const order of completedOrders) {
        const createdTime = new Date(order.createdAt).getTime();
        const updatedTime = new Date(order.updatedAt).getTime();
        totalProcessingTime += (updatedTime - createdTime) / (1000 * 60 * 60);
      }

      const averageProcessingTime = completedOrders.length > 0 ? totalProcessingTime / completedOrders.length : 0;

      return {
        conversionRate,
        pendingToConfirmed,
        confirmedToProcessing,
        processingToDelivered,
        averageProcessingTime,
      };
    } catch (error) {
      console.error("Error fetching order conversion stats:", error);
      throw new Error("Failed to fetch order conversion stats");
    }
  }

  async getProductPerformanceStats(period: string, shopId?: number): Promise<ProductPerformanceStats[]> {
    const { startDate, endDate } = this.dateRangeHelper.getDateRange(period);
    const productSalesConditions = [activeSale,gte(sales.createdAt, startDate), lte(sales.createdAt, endDate)];
    if (shopId) {
      productSalesConditions.push(eq(products.shopId, shopId));
      productSalesConditions.push(eq(sales.shopId, shopId));
    }

    try {
      // Aggregate each ledger independently. Joining raw batches to invoice lines
      // multiplies both quantities whenever a product has multiple receipts.
      const [productStats, inventory] = await Promise.all([
        this.db.select({
          id: products.id, name: products.name, sku: products.sku,
          totalSold: sql<string>`SUM(${saleItems.quantity})`,
          totalRevenue: sql<string>`SUM(${saleItems.totalPrice})`,
          retailPrice: products.retailPrice, stockThreshold: products.lowStockThreshold,
        }).from(saleItems)
          .innerJoin(sales, eq(saleItems.saleId, sales.id))
          .innerJoin(products, eq(products.id, saleItems.productId))
          .where(and(...productSalesConditions))
          .groupBy(products.id).orderBy(sql`SUM(${saleItems.totalPrice}) DESC`),
        this.db.select({ id: inventoryBatches.productId, remaining: sql<string>`SUM(${inventoryBatches.remainingQuantity})` })
          .from(inventoryBatches).where(shopId ? eq(inventoryBatches.shopId, shopId) : undefined)
          .groupBy(inventoryBatches.productId),
      ]);
      const stock = new Map(inventory.map(row => [row.id, Number(row.remaining)] as const));
      const statsArray = productStats.map(p => ({
        ...p, stockLevel: Number(stock.get(p.id) ?? 0), revenue: Number(p.totalRevenue), sold: Number(p.totalSold),
      }));
      const maxRevenue = statsArray.reduce((max, p) => Math.max(max, p.revenue), 0);
      const maxSold = statsArray.reduce((max, p) => Math.max(max, p.sold), 0);

      return statsArray.map(p => {
        const averagePrice = p.sold > 0 ? p.revenue / p.sold : parseFloat(p.retailPrice?.toString() || "0");
        const revenueScore = maxRevenue > 0 ? (p.revenue / maxRevenue) * 40 : 0;
        const salesScore = maxSold > 0 ? (p.sold / maxSold) * 30 : 0;
        const stockScore = p.stockLevel > p.stockThreshold ? 20 : p.stockThreshold > 0 ? (p.stockLevel / p.stockThreshold) * 20 : 0;
        const pricingScore = averagePrice > 0 ? 10 : 0;
        const performanceScore = Math.min(100, Math.round(revenueScore + salesScore + stockScore + pricingScore));

        return {
          id: p.id,
          name: p.name,
          sku: p.sku,
          totalSold: p.sold,
          totalRevenue: p.totalRevenue,
          averagePrice: averagePrice.toFixed(2),
          stockLevel: p.stockLevel,
          stockThreshold: p.stockThreshold,
          performanceScore,
        };
      });
    } catch (error) {
      console.error("Error fetching product performance stats:", error);
      throw new Error("Failed to fetch product performance stats");
    }
  }

  async exportReportData(type: "sales" | "customers" | "inventory" | "payments" | "orders" | "products", format: "csv" | "pdf", period: string, shopId?: number): Promise<any> {
    try {
      switch (type) {
        case "sales":
          return await this.getSalesReportStats(period, shopId);
        case "orders":
          return await this.getOrdersReportStats(period, shopId);
        case "customers": {
          const stats = await this.getSalesReportStats(period, shopId);
          return stats.customerStats;
        }
        case "inventory": {
          const stats = await this.getSalesReportStats(period, shopId);
          return stats.inventoryStats;
        }
        case "payments": {
          const stats = await this.getSalesReportStats(period, shopId);
          return stats.paymentStats;
        }
        case "products":
          return await this.getProductPerformanceStats(period, shopId);
        default:
          throw new Error(`Unknown report type: ${type}`);
      }
    } catch (error) {
      console.error(`Error exporting ${type} report:`, error);
      throw new Error(`Failed to export ${type} report`);
    }
  }
}

// ============================================
// SETTLEMENT SERVICE
// ============================================

class SettlementService {
  private dateRangeHelper: DateRangeHelper;
  private transactionManager: TransactionManager;

  constructor(private db: any, private storage: any) {
    this.dateRangeHelper = new DateRangeHelper();
    this.transactionManager = new TransactionManager(db);
  }

  private toMoney(value: unknown): number {
    const amount = Number.parseFloat(String(value ?? 0));
    if (!Number.isFinite(amount)) return 0;
    return Math.round(amount * 100) / 100;
  }

  private async staffSummary(id: number) {
    const [staff] = await this.db.select({
      id: users.id, firstName: users.firstName, lastName: users.lastName, email: users.email,
    }).from(users).where(eq(users.id, id));
    return staff ?? null;
  }

  private normalizePaymentMethod(value: unknown): string {
    const method = String(value || "other").trim().toLowerCase();
    if (["cash", "mobile_money", "bank_transfer", "credit", "cheque"].includes(method)) {
      return method;
    }
    return "other";
  }

  private addToBreakdown(breakdown: Record<string, number>, method: unknown, amount: unknown): void {
    const key = this.normalizePaymentMethod(method);
    breakdown[key] = this.toMoney((breakdown[key] || 0) + this.toMoney(amount));
  }

  async addSettlementNotes(userId: number, fromDate: string, toDate: string, notes: string, shopId?: number): Promise<void> {
    const key = `settlement_notes_${userId}_${shopId || "all"}_${fromDate}_${toDate}`;
    await this.storage.upsertSetting({
      key,
      value: notes,
      description: `Settlement notes for user ${userId} shop ${shopId || "all"} from ${fromDate} to ${toDate}`
    });
  }

  async getSettlementNotes(userId: number, fromDate: string, toDate: string, shopId?: number): Promise<string> {
    const key = `settlement_notes_${userId}_${shopId || "all"}_${fromDate}_${toDate}`;
    const setting = await this.storage.getSetting(key);
    return setting?.value || "";
  }

  async getUserSettlementSummary(userId?: number, fromDate?: Date, toDate?: Date, shopId?: number): Promise<any> {
    const defaultFromDate = fromDate || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const defaultToDate = toDate || new Date();
    defaultFromDate.setHours(0, 0, 0, 0);
    defaultToDate.setHours(23, 59, 59, 999);

    let user: any = null;
    if (userId) user = await this.staffSummary(userId);

    const salesConditions = [activeSale,gte(sales.createdAt, defaultFromDate), lte(sales.createdAt, defaultToDate)];
    if (userId) salesConditions.push(eq(sales.createdBy, userId));
    if (shopId) salesConditions.push(eq(sales.shopId, shopId));
    const salesCondition = and(...salesConditions);

    const salesResult = await this.db
      .select({ sale: sales, customerName: customers.name })
      .from(sales)
      .leftJoin(customers, eq(sales.customerId, customers.id))
      .where(salesCondition);

    const paymentConditions = [gte(payments.createdAt, defaultFromDate), lte(payments.createdAt, defaultToDate)];
    if (userId) paymentConditions.push(eq(payments.receivedBy, userId));
    if (shopId) paymentConditions.push(eq(payments.shopId, shopId));
    const paymentsCondition = and(...paymentConditions);

    const paymentsResult = await this.db
      .select({ payment: payments })
      .from(payments)
      .where(paymentsCondition);

    const expenseConditions = [gte(expenses.expenseDate, defaultFromDate), lte(expenses.expenseDate, defaultToDate)];
    if (userId) expenseConditions.push(eq(expenses.createdBy, userId));
    if (shopId) expenseConditions.push(eq(expenses.shopId, shopId));
    const expensesCondition = and(...expenseConditions);

    const expensesResult = await this.db
      .select({ expense: expenses })
      .from(expenses)
      .where(expensesCondition);

    const salesTotalAmount = salesResult.reduce((sum: number, s: any) => sum + parseFloat(s.sale.total), 0);
    const salesCollected = salesResult.reduce((sum: number, s: any) => sum + parseFloat(s.sale.amountPaid), 0);
    const salesOutstanding = salesResult.reduce((sum: number, s: any) => sum + parseFloat(s.sale.balance), 0);
    const debtFilters = [gte(manualDebtPayments.createdAt, defaultFromDate), lte(manualDebtPayments.createdAt, defaultToDate)];
    if (shopId) debtFilters.push(eq(manualDebtPayments.shopId, shopId));
    if (userId) debtFilters.push(eq(manualDebtPayments.receivedBy, userId));
    const direct = await this.db.select().from(manualDebtPayments).where(and(...debtFilters));
    const receipts = [...paymentsResult.map(p => p.payment), ...direct]
      .filter(p => this.normalizePaymentMethod(p.paymentMethod) !== "credit");
    const paymentsTotal = this.toMoney(receipts.reduce((sum, p) => sum + Number(p.amount), 0));
    const expensesTotal = expensesResult.reduce((sum: number, e: any) => sum + parseFloat(e.expense.amount), 0);
    const expensesApproved = expensesResult.filter((e: any) => e.expense.isApproved).reduce((sum: number, e: any) => sum + parseFloat(e.expense.amount), 0);
    const expensesPending = expensesResult.filter((e: any) => !e.expense.isApproved).reduce((sum: number, e: any) => sum + parseFloat(e.expense.amount), 0);

    const orderConditions = [gte(orders.createdAt, defaultFromDate), lte(orders.createdAt, defaultToDate)];
    if (userId) orderConditions.push(eq(orders.createdBy, userId));
    if (shopId) orderConditions.push(eq(orders.shopId, shopId));
    const ordersCondition = and(...orderConditions);

    const ordersResult = await this.db
      .select({ order: orders })
      .from(orders)
      .where(ordersCondition);

    const ordersTotal = ordersResult.reduce((sum: number, o: any) => sum + parseFloat(o.order.totalAmount), 0);
    const ordersPending = ordersResult.filter((o: any) => ["pending", "confirmed", "processing"].includes(o.order.status))
      .reduce((sum: number, o: any) => sum + parseFloat(o.order.totalAmount), 0);
    const ordersCompleted = ordersResult.filter((o: any) => ["completed", "delivered"].includes(o.order.status))
      .reduce((sum: number, o: any) => sum + parseFloat(o.order.totalAmount), 0);
    const netPosition = this.toMoney(paymentsTotal - expensesApproved);

    return {
      user,
      shopId: shopId || null,
      sales: { count: salesResult.length, total: salesTotalAmount, collected: salesCollected, outstanding: salesOutstanding },
      payments: { count: receipts.length, total: paymentsTotal },
      expenses: { count: expensesResult.length, total: expensesTotal, approved: expensesApproved, pending: expensesPending },
      orders: { count: ordersResult.length, total: ordersTotal, pending: ordersPending, completed: ordersCompleted },
      netPosition,
    };
  }

  async getSettlementDetails(userId?: number, fromDate?: Date, toDate?: Date, shopId?: number): Promise<any[]> {
    const defaultFromDate = fromDate || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const defaultToDate = toDate || new Date();
    defaultFromDate.setHours(0, 0, 0, 0);
    defaultToDate.setHours(23, 59, 59, 999);

    const details: any[] = [];

    const salesConditions = [activeSale,gte(sales.createdAt, defaultFromDate), lte(sales.createdAt, defaultToDate)];
    if (userId) salesConditions.push(eq(sales.createdBy, userId));
    if (shopId) salesConditions.push(eq(sales.shopId, shopId));
    const salesCondition = and(...salesConditions);

    const salesResult = await this.db
      .select({ sale: sales, customerName: customers.name })
      .from(sales)
      .leftJoin(customers, eq(sales.customerId, customers.id))
      .where(salesCondition);

    for (const s of salesResult) {
      details.push({
        type: "sale",
        id: s.sale.id,
        date: s.sale.createdAt,
        reference: s.sale.invoiceNumber,
        description: `Sale to ${s.customerName || "Customer"}`,
        amount: parseFloat(s.sale.total),
        status: s.sale.paymentStatus,
        shopId: s.sale.shopId || null,
      });
    }

    const paymentConditions = [gte(payments.createdAt, defaultFromDate), lte(payments.createdAt, defaultToDate)];
    if (userId) paymentConditions.push(eq(payments.receivedBy, userId));
    if (shopId) paymentConditions.push(eq(payments.shopId, shopId));
    const paymentsCondition = and(...paymentConditions);

    const paymentsResult = await this.db
      .select({ payment: payments, customerName: customers.name, invoiceNumber: sales.invoiceNumber })
      .from(payments)
      .leftJoin(customers, eq(payments.customerId, customers.id))
      .leftJoin(sales, eq(payments.saleId, sales.id))
      .where(paymentsCondition);

    const debtFilters = [gte(manualDebtPayments.createdAt, defaultFromDate), lte(manualDebtPayments.createdAt, defaultToDate)];
    if (shopId) debtFilters.push(eq(manualDebtPayments.shopId, shopId));
    if (userId) debtFilters.push(eq(manualDebtPayments.receivedBy, userId));
    const direct = await this.db.select().from(manualDebtPayments).where(and(...debtFilters));
    for (const payment of direct) {
      if (this.normalizePaymentMethod(payment.paymentMethod) === "credit") continue;
      details.push({ type: "payment", id: "debt-" + payment.id, date: payment.createdAt,
        reference: payment.referenceNumber || "DEBT-" + payment.id, description: "Debt collection",
        amount: Number(payment.amount), status: null, shopId: payment.shopId });
    }
    for (const p of paymentsResult) {
      if (this.normalizePaymentMethod(p.payment.paymentMethod) === "credit") continue;
      details.push({
        type: "payment",
        id: p.payment.id,
        date: p.payment.createdAt,
        reference: p.payment.referenceNumber || `PAY-${p.payment.id}`,
        description: `Payment from ${p.customerName || "Customer"}${p.invoiceNumber ? ` for ${p.invoiceNumber}` : ""}`,
        amount: parseFloat(p.payment.amount),
        status: null,
        shopId: p.payment.shopId || null,
      });
    }

    const expenseConditions = [gte(expenses.expenseDate, defaultFromDate), lte(expenses.expenseDate, defaultToDate)];
    if (userId) expenseConditions.push(eq(expenses.createdBy, userId));
    if (shopId) expenseConditions.push(eq(expenses.shopId, shopId));
    const expensesCondition = and(...expenseConditions);

    const expensesResult = await this.db
      .select({ expense: expenses, firstName: users.firstName, lastName: users.lastName })
      .from(expenses)
      .leftJoin(users, eq(expenses.createdBy, users.id))
      .where(expensesCondition);

    for (const e of expensesResult) {
      details.push({
        type: "expense",
        id: e.expense.id,
        date: e.expense.expenseDate,
        reference: `EXP-${e.expense.id}`,
        description: e.expense.description,
        amount: parseFloat(e.expense.amount),
        status: e.expense.isApproved ? "approved" : "pending",
        shopId: e.expense.shopId || null,
      });
    }

    details.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    return details;
  }

  async getSettlementExportData(userId?: number, fromDate?: Date, toDate?: Date, shopId?: number): Promise<any> {
    const [summary, details] = await Promise.all([
      this.getUserSettlementSummary(userId, fromDate, toDate, shopId),
      this.getSettlementDetails(userId, fromDate, toDate, shopId)
    ]);
    return { summary, details };
  }

  async reconcileSettlement(userId?: number, fromDate?: Date, toDate?: Date, shopId?: number): Promise<any> {
    const summary = await this.getUserSettlementSummary(userId, fromDate, toDate, shopId);
    const tolerance = 0.01;
    // Compare recorded invoice amounts with all payments linked to those invoices, not receipts in the settlement date range.
    const start=new Date(fromDate||Date.now()-30*86400000), end=new Date(toDate||Date.now()); start.setHours(0,0,0,0);end.setHours(23,59,59,999);
    const conditions=[activeSale,gte(sales.createdAt,start),lte(sales.createdAt,end)];
    if(userId) conditions.push(eq(sales.createdBy,userId));
    if(shopId) conditions.push(eq(sales.shopId,shopId));
    const [ledger]=await this.db.select({total:sql<string>`COALESCE(SUM(${payments.amount}),0)`}).from(payments).innerJoin(sales,eq(payments.saleId,sales.id)).where(and(...conditions));
    const linkedPayments=this.toMoney(ledger?.total);
    const difference = Math.abs(this.toMoney(summary.sales.collected - linkedPayments));
    const match = difference < tolerance;

    return {
      salesToPayments: { match, salesCollected: summary.sales.collected, paymentsTotal: linkedPayments, difference },
      outstandingAmount: summary.sales.outstanding,
      expensesPending: summary.expenses.pending,
      overallReconciled: match && summary.expenses.pending === 0 && summary.sales.outstanding === 0
    };
  }

  async bulkApproveExpenses(expenseIds: number[], approvedBy: number): Promise<number> {
    if (!expenseIds?.length) return 0;

    let approvedCount = 0;
    for (const expenseId of expenseIds) {
      try {
        const expense = await this.storage.getExpense(expenseId);
        if (!expense || expense.isApproved || await this.storage.settlementLocks(expense.shopId, expense.createdBy, expense.expenseDate)) continue;

        const approvedExpense = await this.storage.approveExpense(expenseId, approvedBy);
        if (approvedExpense) approvedCount++;
      } catch (error) {
        console.error(`Failed to approve expense ${expenseId}:`, error);
      }
    }
    return approvedCount;
  }

  async getSettlementReconciliationSummary(userId?: number, fromDate?: Date, toDate?: Date, shopId?: number): Promise<any> {
    const [summary, reconciliationStatus] = await Promise.all([
      this.getUserSettlementSummary(userId, fromDate, toDate, shopId),
      this.reconcileSettlement(userId, fromDate, toDate, shopId)
    ]);
    return { summary, reconciliationStatus };
  }

  async getAdvancedSettlementSummary(userId?: number, fromDate?: Date, toDate?: Date, settlementType: "daily" | "weekly" | "monthly" = "daily", openingFloat: number = 0, shopId?: number): Promise<any> {
    return db.transaction(async tx=>new SettlementService(tx,this.storage).readSettlement(
      userId,fromDate,toDate,settlementType,openingFloat,shopId
    ),{isolationLevel:"repeatable read",accessMode:"read only"});
  }

  private async readSettlement(userId?: number, fromDate?: Date, toDate?: Date, settlementType: "daily" | "weekly" | "monthly" = "daily", openingFloat: number = 0, shopId?: number): Promise<any> {
    const periodFrom = fromDate ? new Date(fromDate) : new Date(Date.now() - 24 * 60 * 60 * 1000);
    const periodTo = toDate ? new Date(toDate) : new Date();
    periodFrom.setUTCHours(0, 0, 0, 0);
    periodTo.setUTCHours(23, 59, 59, 999);
    // PostgreSQL timestamps can extend past 23:59:59.999 by up to 999 microseconds.
    const endExclusive = new Date(periodTo.getTime()+1);

    const salesConditions = [activeSale,gte(sales.createdAt, periodFrom), lt(sales.createdAt, endExclusive)];
    const paymentConditions = [gte(payments.createdAt, periodFrom), lt(payments.createdAt, endExclusive)];
    const expenseConditions = [gte(expenses.expenseDate, periodFrom), lt(expenses.expenseDate, endExclusive)];
    const supplierPaymentConditions = [gte(supplierPayments.createdAt, periodFrom), lt(supplierPayments.createdAt, endExclusive)];
    const manualDebtPaymentConditions = [gte(manualDebtPayments.createdAt, periodFrom), lt(manualDebtPayments.createdAt, endExclusive)];

    if (shopId) {
      salesConditions.push(eq(sales.shopId, shopId));
      paymentConditions.push(eq(payments.shopId, shopId));
      expenseConditions.push(eq(expenses.shopId, shopId));
      supplierPaymentConditions.push(eq(supplierPayments.shopId, shopId));
      manualDebtPaymentConditions.push(eq(manualDebtPayments.shopId, shopId));
    }

    if (userId) {
      salesConditions.push(eq(sales.createdBy, userId));
      paymentConditions.push(eq(payments.receivedBy, userId));
      expenseConditions.push(eq(expenses.createdBy, userId));
      supplierPaymentConditions.push(eq(supplierPayments.paidBy, userId));
      manualDebtPaymentConditions.push(eq(manualDebtPayments.receivedBy, userId));
    }

    // A PostgreSQL transaction has one connection. Read each data set in
    // order and bring back only the columns used in the cash statement.
    const salesRows=await this.db.select({total:sales.total,amountPaid:sales.amountPaid,balance:sales.balance})
      .from(sales).where(and(...salesConditions));
    const paymentRows=await this.db.select({paymentMethod:payments.paymentMethod,amount:payments.amount})
      .from(payments).where(and(...paymentConditions));
    const expenseRows=await this.db.select({isApproved:expenses.isApproved,amount:expenses.amount})
      .from(expenses).where(and(...expenseConditions));
    const supplierPaymentRows=await this.db.select({paymentMethod:supplierPayments.paymentMethod,amount:supplierPayments.amount})
      .from(supplierPayments).where(and(...supplierPaymentConditions));
    const manualDebtPaymentRows=await this.db.select({paymentMethod:manualDebtPayments.paymentMethod,amount:manualDebtPayments.amount})
      .from(manualDebtPayments).where(and(...manualDebtPaymentConditions));
    const user=userId ? await this.staffSummary(userId) : null;

    const paymentBreakdown: Record<string, number> = {
      cash: 0,
      mobile_money: 0,
      bank_transfer: 0,
      cheque: 0,
      other: 0,
    };

    for (const payment of paymentRows) {
      if (this.normalizePaymentMethod(payment.paymentMethod) === "credit") continue;
      this.addToBreakdown(paymentBreakdown, payment.paymentMethod, payment.amount);
    }

    for (const payment of manualDebtPaymentRows) {
      if (this.normalizePaymentMethod(payment.paymentMethod) === "credit") continue;
      this.addToBreakdown(paymentBreakdown, payment.paymentMethod, payment.amount);
    }

    const salesTotal = salesRows.reduce((sum: number, row: any) => this.toMoney(sum + this.toMoney(row.total)), 0);
    const amountPaidOnSales = salesRows.reduce((sum: number, row: any) => this.toMoney(sum + this.toMoney(row.amountPaid)), 0);
    const outstanding = salesRows.reduce((sum: number, row: any) => this.toMoney(sum + this.toMoney(row.balance)), 0);
    const expensesTotal = expenseRows.reduce((sum: number, row: any) => this.toMoney(sum + this.toMoney(row.amount)), 0);
    const approvedExpenses = expenseRows.filter((row: any) => row.isApproved).reduce((sum: number, row: any) => this.toMoney(sum + this.toMoney(row.amount)), 0);
    const pendingExpenses = expenseRows.filter((row: any) => !row.isApproved).reduce((sum: number, row: any) => this.toMoney(sum + this.toMoney(row.amount)), 0);
    const supplierPaymentsTotal = supplierPaymentRows.reduce((sum: number, row: any) => this.toMoney(sum + this.toMoney(row.amount)), 0);
    const supplierCashPayments = supplierPaymentRows
      .filter((row: any) => this.normalizePaymentMethod(row.paymentMethod) === "cash")
      .reduce((sum: number, row: any) => this.toMoney(sum + this.toMoney(row.amount)), 0);
    const directDebtCollections = manualDebtPaymentRows.filter(row => this.normalizePaymentMethod(row.paymentMethod) !== "credit").reduce((sum: number, row: any) => this.toMoney(sum + this.toMoney(row.amount)), 0);

    const electronicCollections = this.toMoney(
      (paymentBreakdown.mobile_money || 0) +
      (paymentBreakdown.bank_transfer || 0) +
      (paymentBreakdown.cheque || 0) +
      (paymentBreakdown.other || 0)
    );
    const cashCollections = this.toMoney(paymentBreakdown.cash || 0);
    const expectedCash = this.toMoney(this.toMoney(openingFloat) + cashCollections - approvedExpenses - supplierCashPayments);
    const [linked] = await this.db.select({total:sql<string>`COALESCE(SUM(${payments.amount}),0)`}).from(payments).innerJoin(sales,eq(payments.saleId,sales.id)).where(and(...salesConditions));
    const collectionGap = this.toMoney(amountPaidOnSales - this.toMoney(linked?.total));


    return {
      user,
      shopId: shopId || null,
      period: { from: periodFrom, to: periodTo },
      totals: {
        salesTotal,
        amountPaidOnSales,
        outstanding,
        expensesTotal,
        approvedExpenses,
        pendingExpenses,
        supplierPaymentsTotal,
        supplierCashPayments,
        directDebtCollections,
        collectionGap,
      },
      cashAccountability: {
        openingFloat: this.toMoney(openingFloat),
        cashSales: cashCollections,
        cashPaymentsReceived: cashCollections,
        cashExpenses: approvedExpenses,
        supplierCashPayments,
        expectedCash,
        totalNonCashCollections: electronicCollections,
      },
      counts: {
        sales: salesRows.length,
        payments: [...paymentRows, ...manualDebtPaymentRows].filter(row => this.normalizePaymentMethod(row.paymentMethod) !== "credit").length,
        expenses: expenseRows.length,
        supplierPayments: supplierPaymentRows.length,
      },
      paymentBreakdown,
      settlementType,
      warnings: {
        hasPendingExpenses: pendingExpenses > 0,
        hasOutstandingSales: outstanding > 0,
        hasCollectionGap: Math.abs(collectionGap) >= 0.01,
      },
    };
  }

  private async verifySettlement(tx:typeof this.db, item:InsertCashSettlement) {
    if(!item.shopId)throw Error("SETTLEMENT_CHANGED");
    const current=await new SettlementService(tx,this.storage).readSettlement(
      item.userId??undefined,item.periodFrom,item.periodTo,item.settlementType,Number(item.openingFloat),item.shopId);
    if(!settlementMatches(item,current))throw Error("SETTLEMENT_CHANGED");
  }

  async createAdvancedSettlement(data: InsertCashSettlement): Promise<any> {
    return db.transaction(async tx => {
      // A sale correction cannot run between settlement verification and submission.
      await tx.execute(sql`select pg_advisory_xact_lock(74220,${data.shopId}::int)`);
      // Serialize submissions and approvals of the same branch and date range.
      const key = [data.shopId, data.periodFrom.toISOString().slice(0,10), data.periodTo.toISOString().slice(0,10)].join("/");
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
      const [conflict] = await tx.select({id: cashSettlements.id}).from(cashSettlements).where(and(
        eq(cashSettlements.shopId, data.shopId!),
        sql`${cashSettlements.userId} IS NOT DISTINCT FROM ${data.userId ?? null}::int`,
        eq(cashSettlements.periodFrom, data.periodFrom), eq(cashSettlements.periodTo, data.periodTo),
        inArray(cashSettlements.status, ["submitted", "approved"]),
      )).limit(1);
      if (conflict) throw Error("SETTLEMENT_EXISTS");
      await this.verifySettlement(tx,data);
      const [saved] = await tx.insert(cashSettlements).values(data).returning();
      return saved;
    });
  }

  async updateAdvancedSettlementStatus(id: number, status: 'approved' | 'rejected' | 'adjusted', approvedBy: number, approvalNotes?: string) {
    return db.transaction(async tx => {
      const [item] = await tx.select().from(cashSettlements).where(eq(cashSettlements.id, id)).for("update");
      if (!item || item.lockedPeriod || item.status !== "submitted") throw Error("SETTLEMENT_EXISTS");
      const key = [item.shopId, item.periodFrom.toISOString().slice(0,10), item.periodTo.toISOString().slice(0,10)].join("/");
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
      if (status === "approved") {
        await this.verifySettlement(tx,item);
        const [conflict] = await tx.select({id: cashSettlements.id}).from(cashSettlements).where(and(
          eq(cashSettlements.shopId, item.shopId!),
          sql`${cashSettlements.userId} IS NOT DISTINCT FROM ${item.userId}::int`,
          eq(cashSettlements.periodFrom, item.periodFrom), eq(cashSettlements.periodTo, item.periodTo),
          eq(cashSettlements.status, "approved"),
        )).limit(1);
        if (conflict) throw Error("SETTLEMENT_EXISTS");
      }
      const [updated] = await tx.update(cashSettlements)
        .set({ status, approvedBy, approvedAt: new Date(), approvalNotes: approvalNotes || null, lockedPeriod: status === 'approved', updatedAt: new Date() })
        .where(eq(cashSettlements.id, id)).returning();
      return updated;
    });
  }

  async getAdvancedSettlements(userId?: number, shopId?: number): Promise<any[]> {
    const conditions: any[] = [];
    if (userId) conditions.push(eq(cashSettlements.userId, userId));
    if (shopId) conditions.push(eq(cashSettlements.shopId, shopId));
    if (conditions.length) {
      return this.db.select().from(cashSettlements).where(and(...conditions)).orderBy(desc(cashSettlements.createdAt));
    }
    return this.db.select().from(cashSettlements).orderBy(desc(cashSettlements.createdAt));
  }

  async getAdvancedSettlementById(id: number): Promise<any | undefined> {
    const [settlement] = await this.db.select().from(cashSettlements).where(eq(cashSettlements.id, id));
    return settlement;
  }
}

// ============================================
// MAIN DATABASE STORAGE CLASS
// ============================================

export class DatabaseStorage {
  private reportService: ReportService;
  private settlementService: SettlementService;
  private transactionManager: TransactionManager;
  private dateRangeHelper: DateRangeHelper;
  private batchGenerator: BatchNumberGenerator;

  constructor() {
    this.reportService = new ReportService(db, this);
    this.settlementService = new SettlementService(db, this);
    this.transactionManager = new TransactionManager(db);
    this.dateRangeHelper = new DateRangeHelper();
    this.batchGenerator = new BatchNumberGenerator();
  }

  // ============================================
  // USER MANAGEMENT
  // ============================================
  
  async getUser(id: number): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user;
  }

  async getUserByEmail(email: string): Promise<User | undefined> {
    const wanted = email.trim();
    // Older accounts may contain capital letters. An exact match wins.
    const found = await db.select().from(users).where(sql`lower(${users.email}) = lower(${wanted})`).limit(2);
    return found.find(user => user.email === wanted) ?? found[0];
  }

  async createUser(data: InsertUser): Promise<User> {
    const hashedPassword = await bcrypt.hash(data.password, 10);
    const [user] = await db.insert(users).values({
      ...data,
      email: data.email.trim().toLowerCase(),
      password: hashedPassword,
    }).returning();
    return user;
  }

  async updateUser(id: number, data: Partial<InsertUser>): Promise<User | undefined> {
    if (data.email) data = { ...data, email: data.email.trim().toLowerCase() };
    if (data.password) {
      data.password = await bcrypt.hash(data.password, 10);
    }
    const [user] = await db.update(users)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning();
    return user;
  }

  async getAllUsers(): Promise<User[]> {
    return db.select().from(users).orderBy(asc(users.firstName));
  }

  // ============================================
  // PRODUCT MANAGEMENT
  // ============================================
  
  async getProduct(id: number): Promise<Product | undefined> {
    const [product] = await db.select().from(products).where(eq(products.id, id));
    return product;
  }

  async getAllProducts(shopId?: number): Promise<(Product & { currentStock: number })[]> {
    const productsList = shopId
      ? await db.select().from(products).where(eq(products.shopId, shopId)).orderBy(asc(products.name))
      : await db.select().from(products).orderBy(asc(products.name));
    const balances=await db.select({productId:inventoryBatches.productId,total:sql<string>`COALESCE(SUM(${inventoryBatches.remainingQuantity}),0)`}).from(inventoryBatches).where(shopId?eq(inventoryBatches.shopId,shopId):undefined).groupBy(inventoryBatches.productId);
    const map=new Map(balances.map(r=>[r.productId,Number(r.total)]));
    return productsList.map(product=>({...product,currentStock:map.get(product.id)||0}));
  }

  private async setPublicProductVisibility(tx: any, productId:number, visible:boolean) {
    const key=`storefront_product_visible_${productId}`;
    await tx.insert(settings).values({key,value:String(visible),description:"Public catalogue visibility"}).onConflictDoUpdate({target:settings.key,set:{value:String(visible),updatedAt:new Date()}});
  }

  // Fresh installs can lack the historical per-branch SKU index. Serialize
  // competing catalogue writes, including when there is no matching row yet.
  private async checkProductSku(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], shopId: number | null | undefined, sku: string, id?: number) {
    if (!shopId) throw new Error("A branch is required to assign a SKU");
    const key = sql`lower(btrim(${sku}::text))`;
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${shopId}::int, hashtext(${key}))`);
    const [duplicate] = await tx.select({ id: products.id }).from(products)
      .where(and(eq(products.shopId, shopId), sql`lower(btrim(${products.sku})) = ${key}`,
        id === undefined ? undefined : sql`${products.id} <> ${id}`)).limit(1);
    if (duplicate) throw new Error("DUPLICATE_PRODUCT_SKU");
  }

  async createProduct(data: InsertProduct, methods?: any[], publicVisible?:boolean): Promise<Product> {
    return db.transaction(async tx => {
      await this.checkProductSku(tx, data.shopId, data.sku);
      const [product] = await tx.insert(products).values(data).returning();
      if (methods) await this.saveProductMethods(tx, product, methods);
      if (publicVisible!==undefined) await this.setPublicProductVisibility(tx,product.id,publicVisible);
      return product;
    });
  }

  async updateProduct(id: number, data: Partial<InsertProduct>, methods?: any[], publicVisible?:boolean): Promise<Product | undefined> {
    return db.transaction(async tx => {
      if (data.sku !== undefined) {
        const [current] = await tx.select().from(products).where(eq(products.id, id)).for("update");
        if (!current) return undefined;
        if (current.sku !== data.sku) await this.checkProductSku(tx, current.shopId, data.sku, id);
      }
      const [product] = await tx.update(products)
        .set({ ...data, updatedAt: new Date() }).where(eq(products.id, id)).returning();
      if (product && methods) await this.saveProductMethods(tx, product, methods);
      if (product && publicVisible!==undefined) await this.setPublicProductVisibility(tx,product.id,publicVisible);
      return product;
    });
  }

  async deleteProduct(id: number): Promise<boolean> {
    await db.delete(products).where(eq(products.id, id));
    return true;
  }

  async getProductSalesMethods(productId: number): Promise<any[]> {
    return await db
      .select()
      .from(productSalesMethods)
      .where(and(eq(productSalesMethods.productId, productId), eq(productSalesMethods.isActive, true)))
      .orderBy(desc(productSalesMethods.isDefault), asc(productSalesMethods.methodName));
  }

  async getProductSalesMethodById(id: number): Promise<any | undefined> {
    const [method] = await db
      .select()
      .from(productSalesMethods)
      .where(eq(productSalesMethods.id, id));
    return method;
  }

  async replaceProductSalesMethods(productId: number, methods: any[]): Promise<any[]> {
    return db.transaction(async tx => {
      const [product] = await tx.select().from(products).where(eq(products.id, productId)).for("update");
      if (!product) throw new Error("Product not found");
      return this.saveProductMethods(tx, product, methods);
    });
  }

  private async saveProductMethods(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], product: Product, methods: any[]): Promise<any[]> {
    const productId = product.id;
    const existing = await tx
      .select()
      .from(productSalesMethods)
      .where(eq(productSalesMethods.productId, productId));

    const existingByName = new Map(
      existing.map((method) => [String(method.methodName || "").trim().toLowerCase(), method])
    );

    const normalizedMethods = (methods || [])
      .map((method) => ({
        productId,
        methodName: String(method.methodName || "").trim(),
        factor: resolveMethodFactorFromProduct(product || {}, String(method.methodName || "").trim(), method.factor)
          .toFixed(6)
          .replace(/\.?0+$/, ""),
        retailPrice: String(method.retailPrice || "0"),
        wholesalePrice: String(method.wholesalePrice || "0"),
        isDefault: !!method.isDefault,
        isActive: method.isActive !== false,
      }))
      .filter((method) => method.methodName.length > 0);

    const defaultCount = normalizedMethods.filter((m) => m.isDefault).length;
    if (defaultCount === 0 && normalizedMethods.length > 0) {
      normalizedMethods[0].isDefault = true;
    }

    const keepNames = new Set<string>();

    for (const method of normalizedMethods) {
      const key = method.methodName.toLowerCase();
      keepNames.add(key);
      const current = existingByName.get(key);

      if (current) {
        await tx
          .update(productSalesMethods)
          .set({
            factor: method.factor,
            retailPrice: method.retailPrice,
            wholesalePrice: method.wholesalePrice,
            isDefault: method.isDefault,
            isActive: method.isActive,
          })
          .where(eq(productSalesMethods.id, current.id));
      } else {
        await tx.insert(productSalesMethods).values(method);
      }
    }

    for (const method of existing) {
      const key = String(method.methodName || "").trim().toLowerCase();
      if (!keepNames.has(key)) {
        await tx
          .update(productSalesMethods)
          .set({ isActive: false, isDefault: false })
          .where(eq(productSalesMethods.id, method.id));
      }
    }

    return tx.select().from(productSalesMethods).where(and(eq(productSalesMethods.productId, productId), eq(productSalesMethods.isActive, true))).orderBy(desc(productSalesMethods.isDefault), asc(productSalesMethods.methodName));
  }

  // ============================================
  // INVENTORY BATCH MANAGEMENT
  // ============================================
  
  async getBatch(id: number): Promise<InventoryBatch | undefined> {
    const [batch] = await db.select().from(inventoryBatches).where(eq(inventoryBatches.id, id));
    return batch;
  }

  async getAllBatches(shopId?: number): Promise<(InventoryBatch & { productName: string; productSku: string; unit: string; subUnitName: string | null; subUnitsPerUnit: string | null; weightUnit: string | null; weightPerUnit: string | null; })[]> {
    const batchesQuery = db
      .select({
        batch: inventoryBatches,
        productName: products.name,
        productSku: products.sku,
        unit: products.unit,
        subUnitName: products.subUnitName,
        subUnitsPerUnit: products.subUnitsPerUnit,
        weightUnit: products.weightUnit,
        weightPerUnit: products.weightPerUnit,
      })
      .from(inventoryBatches)
      .leftJoin(products, eq(inventoryBatches.productId, products.id));

    const batches = shopId
      ? await batchesQuery.where(eq(inventoryBatches.shopId, shopId)).orderBy(desc(inventoryBatches.receivedDate))
      : await batchesQuery.orderBy(desc(inventoryBatches.receivedDate));

    return batches.map((b) => ({
      ...b.batch,
      productName: b.productName || "",
      productSku: b.productSku || "",
      unit: b.unit || "piece",
      subUnitName: b.subUnitName || null,
      subUnitsPerUnit: b.subUnitsPerUnit || null,
      weightUnit: b.weightUnit || null,
      weightPerUnit: b.weightPerUnit || null,
    }));
  }

  async createBatch(data: InsertInventoryBatch): Promise<InventoryBatch> {
    return this.transactionManager.execute(async (tx) => {
      const productId = Number(data.productId);
      const [product]=await tx.select().from(products).where(eq(products.id,productId)).for('update');
      if(!product||!product.isActive||product.shopId!==data.shopId)throw Error('Product not in active branch');
      const quantity=scaled(data.quantity),total=lineAmount(data.quantity,data.costPrice),paid=scaled(data.amountPaid||'0');
      if(paid>total||quantity<=0n)throw Error('Invalid purchase amounts');
      const totalCost=Number(total)/100,amountPaid=Number(paid)/100,remainingBalance=Number(total-paid)/100;

      const paymentStatus = remainingBalance <= 0 ? "paid" : amountPaid > 0 ? "partial" : "credit";
      const batchNumber = (data.batchNumber && String(data.batchNumber).trim()) ||
        this.batchGenerator.generate(productId, product.sku);

      const [batch] = await tx.insert(inventoryBatches).values({
        ...data,
        batchNumber,
        totalCost:fixed(total),remainingQuantity:fixed(quantity),
        amountPaid: fixed(paid),
        remainingBalance: fixed(total-paid),
        paymentStatus,
      }).returning();

      if(batch.supplierId){
        const [supplier]=await tx.select().from(suppliers).where(eq(suppliers.id,batch.supplierId)).for('update');
        if(!supplier||supplier.shopId!==batch.shopId)throw Error('Supplier not in active branch');
        if(total>paid)await tx.update(suppliers).set({currentBalance:sql`COALESCE(${suppliers.currentBalance},0)+${fixed(total-paid)}::decimal`,updatedAt:new Date()}).where(eq(suppliers.id,batch.supplierId));
      }
      await tx.insert(stockMovements).values({productId:batch.productId,batchId:batch.id,movementType:'in',quantity:batch.quantity,unitCost:batch.costPrice,totalValue:batch.totalCost,referenceNumber:batch.batchNumber,referenceType:'purchase',reason:'Stock received',shopId:batch.shopId,createdBy:batch.createdBy});
      return batch;
    });
  }

  async updateBatch(id: number, data: Pick<Partial<InsertInventoryBatch>, "notes">): Promise<InventoryBatch | undefined> {
    const [batch]=await db.update(inventoryBatches).set({notes:data.notes}).where(eq(inventoryBatches.id,id)).returning();
    return batch;
  }

  async getProductStock(productId: number, shopId?: number): Promise<number> {
    const conditions: any[] = [eq(inventoryBatches.productId, productId)];
    if (shopId) conditions.push(eq(inventoryBatches.shopId, shopId));
    const result = await db
      .select({ total: sql<string>`COALESCE(SUM(${inventoryBatches.remainingQuantity}), 0)` })
      .from(inventoryBatches)
      .where(and(...conditions));
    return parseFloat(result[0]?.total || "0");
  }

  // ============================================
  // SUPPLIER MANAGEMENT
  // ============================================
  
  async getSupplier(id: number): Promise<Supplier | undefined> {
    const [supplier] = await db.select().from(suppliers).where(eq(suppliers.id, id));
    return supplier;
  }

  async getAllSuppliers(shopId?: number): Promise<Supplier[]> {
    return shopId
      ? db.select().from(suppliers).where(eq(suppliers.shopId, shopId)).orderBy(asc(suppliers.name))
      : db.select().from(suppliers).orderBy(asc(suppliers.name));
  }

  async createSupplier(data: InsertSupplier): Promise<Supplier> {
    const [supplier] = await db.insert(suppliers).values(data).returning();
    return supplier;
  }

  async updateSupplier(id: number, data: Partial<InsertSupplier>): Promise<Supplier | undefined> {
    const [supplier] = await db.update(suppliers)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(suppliers.id, id))
      .returning();
    return supplier;
  }

  async updateSupplierBalance(id: number, amount: string): Promise<void> {
    await db.update(suppliers)
      .set({
        currentBalance: sql`COALESCE(${suppliers.currentBalance}, 0) + ${amount}::decimal`,
        updatedAt: new Date(),
      })
      .where(eq(suppliers.id, id));
  }

  async deleteSupplier(id: number): Promise<boolean> {
    await db.delete(suppliers).where(eq(suppliers.id, id));
    return true;
  }

  // ============================================
  // SUPPLIER PRODUCTS MANAGEMENT
  // ============================================
  
  async getSupplierProducts(supplierId: number): Promise<(SupplierProduct & { productName: string; productSku: string })[]> {
    return await db
      .select({
        id: supplierProducts.id,
        supplierId: supplierProducts.supplierId,
        productId: supplierProducts.productId,
        isPreferred: supplierProducts.isPreferred,
        leadTimeDays: supplierProducts.leadTimeDays,
        minimumOrderQuantity: supplierProducts.minimumOrderQuantity,
        unitCost: supplierProducts.unitCost,
        notes: supplierProducts.notes,
        createdAt: supplierProducts.createdAt,
        productName: products.name,
        productSku: products.sku,
      })
      .from(supplierProducts)
      .innerJoin(products, eq(supplierProducts.productId, products.id))
      .where(eq(supplierProducts.supplierId, supplierId))
      .orderBy(asc(products.name));
  }

  async setSupplierProducts(supplierId: number, productIds: number[]): Promise<void> {
    await db.delete(supplierProducts).where(eq(supplierProducts.supplierId, supplierId));
    if (productIds.length > 0) {
      await db.insert(supplierProducts).values(
        productIds.map(productId => ({ supplierId, productId }))
      );
    }
  }

  async addSupplierProduct(data: InsertSupplierProduct): Promise<SupplierProduct> {
    const [sp] = await db.insert(supplierProducts).values(data).returning();
    return sp;
  }

  async updateSupplierProduct(id: number, data: Partial<InsertSupplierProduct>): Promise<SupplierProduct | undefined> {
    const [sp] = await db.update(supplierProducts)
      .set(data)
      .where(eq(supplierProducts.id, id))
      .returning();
    return sp;
  }

  async removeSupplierProduct(supplierId: number, productId: number): Promise<boolean> {
    await db.delete(supplierProducts).where(
      and(
        eq(supplierProducts.supplierId, supplierId),
        eq(supplierProducts.productId, productId)
      )
    );
    return true;
  }

  // ============================================
  // CUSTOMER MANAGEMENT
  // ============================================
  
  async getCustomer(id: number): Promise<Customer | undefined> {
    const [customer] = await db.select().from(customers).where(eq(customers.id, id));
    return customer;
  }

  async getAllCustomers(shopId?: number): Promise<Customer[]> {
    return shopId
      ? db.select().from(customers).where(eq(customers.shopId, shopId)).orderBy(asc(customers.name))
      : db.select().from(customers).orderBy(asc(customers.name));
  }

  async createCustomer(data: InsertCustomer): Promise<Customer> {
    return db.transaction(async tx => {
      const result = await findOrCreateCustomer(tx, data);
      if (!result.created) throw new DuplicateCustomerPhone(result.customer);
      return result.customer;
    });
  }

  async updateCustomer(id: number, data: Partial<InsertCustomer>): Promise<Customer | undefined> {
    return db.transaction(async tx => {
      const [current] = await tx.select().from(customers).where(eq(customers.id,id)).for("update");
      if (!current) return;
      if (data.phone !== undefined && customerPhoneKey(data.phone) !== customerPhoneKey(current.phone)) {
        const existing = await matchingCustomer(tx, current.shopId, data.phone, id);
        if (existing) throw new DuplicateCustomerPhone(existing);
      }
      const [customer] = await tx.update(customers).set({ ...data, updatedAt: new Date() })
        .where(eq(customers.id, id)).returning();
      return customer;
    });
  }

  async deleteCustomer(id: number): Promise<boolean> {
    await db.delete(customers).where(eq(customers.id, id));
    return true;
  }

  async updateCustomerBalance(id: number, amount: string): Promise<void> {
    const parsedAmount = Number.parseFloat(String(amount ?? "0"));
    if (!Number.isFinite(parsedAmount) || parsedAmount === 0) return;

    await db.update(customers)
      .set({
        currentBalance: sql`GREATEST(0, ${customers.currentBalance} + ${parsedAmount.toFixed(2)}::decimal)`,
        updatedAt: new Date(),
      })
      .where(eq(customers.id, id));
  }

  // ============================================
  // SALES MANAGEMENT
  // ============================================
  
  async getSaleByRequestId(requestId: string): Promise<Sale | undefined> {
    const [sale] = await db.select().from(sales).where(eq(sales.checkoutRequestId,requestId));return sale;
  }

  async getSale(id: number): Promise<Sale | undefined> {
    const [sale] = await db.select().from(sales).where(and(activeSale,eq(sales.id, id)));
    return sale;
  }

  async getAllSales(shopId?: number): Promise<(Sale & { customerName: string; customerType: string; customerPhone?: string; customerEmail?: string })[]> {
    const salesQuery = db
      .select({
        sale: sales,
        linked: sql<boolean>`exists (select 1 from ${orders} where ${orders.saleId} = ${sales.id})`,
        customerName: customers.name,
        customerType: customers.type,
        customerPhone: customers.phone,
        customerEmail: customers.email,
      })
      .from(sales)
      .leftJoin(customers, eq(sales.customerId, customers.id));

    const salesList = shopId
      ? await salesQuery.where(and(activeSale,eq(sales.shopId, shopId))).orderBy(desc(sales.createdAt))
      : await salesQuery.where(activeSale).orderBy(desc(sales.createdAt));

    return salesList.map((s) => ({
      ...s.sale,
      linked: s.linked,
      customerName: s.customerName || "",
      customerType: s.customerType || "",
      customerPhone: s.customerPhone || undefined,
      customerEmail: s.customerEmail || undefined,
    }));
  }

  async getUnpaidSales(shopId?: number): Promise<(Sale & { customerName: string })[]> {
    const conditions: any[] = [activeSale,gt(sales.balance,"0")];
    if (shopId) conditions.push(eq(sales.shopId, shopId));
    const salesList = await db
      .select({
        sale: sales,
        customerName: customers.name,
      })
      .from(sales)
      .leftJoin(customers, eq(sales.customerId, customers.id))
      .where(and(...conditions))
      .orderBy(desc(sales.createdAt));

    return salesList.map((s) => ({
      ...s.sale,
      customerName: s.customerName || "",
    }));
  }

  async createSale(data: InsertSale, items: Omit<InsertSaleItem, "saleId">[], initialPayment?: { method: InsertPayment["paymentMethod"]; reference?: string | null; notes?: string | null; recordLedger: boolean }): Promise<Sale> {
    return this.transactionManager.execute(tx => this.createSaleInTransaction(tx,data,items,initialPayment));
  }

  private async createSaleInTransaction(tx: any, data: InsertSale, items: Omit<InsertSaleItem, "saleId">[], initialPayment?: { method: InsertPayment["paymentMethod"]; reference?: string | null; notes?: string | null; recordLedger: boolean }): Promise<Sale> {
      if (initialPayment?.recordLedger) {
        const [locked] = await tx.select().from(customers).where(eq(customers.id, data.customerId)).for("update");
        if (!locked) throw new Error("Client introuvable");
        if (exceedsCreditLimit(locked.currentBalance || "0",locked.creditLimit || "0",scaled(data.balance))) throw new Error("Limite de crédit dépassée");
      }
      const [sale] = await tx.insert(sales).values({
        invoiceNumber: data.invoiceNumber,
        checkoutRequestId: data.checkoutRequestId ?? null,
        customerId: data.customerId,
        walkInLabel: data.walkInLabel || null,
        subtotal: data.subtotal,
        discount: data.discount || "0",
        total: data.total,
        amountPaid: data.amountPaid || "0",
        balance: data.balance,
        paymentStatus: data.paymentStatus,
        notes: data.notes || null,
        createdBy: data.createdBy,
        shopId: (data as any).shopId || null,
        updatedAt: new Date(),
      }).returning();

      for (const item of [...items].sort((a,b)=>a.productId-b.productId)) {
        const deduction = await deductInventoryBatchesFIFO(tx, item.productId, item.quantity, item.batchId ?? null, (data as any).shopId ?? null);
        await tx.insert(saleItems).values({ ...item, saleId: sale.id, batchId: deduction.firstBatchId ?? null });
        for (const a of deduction.allocations) await tx.insert(stockMovements).values({productId:item.productId,batchId:a.batchId,movementType:"out",quantity:a.quantity,unitCost:a.unitCost,totalValue:a.totalValue,referenceNumber:sale.invoiceNumber,referenceType:"sale",reason:"Sale FIFO allocation",createdBy:data.createdBy,shopId:data.shopId});
      }

      if (initialPayment?.recordLedger) {
        if (Number(data.amountPaid) > 0) await tx.insert(payments).values({saleId:sale.id,customerId:data.customerId,amount:data.amountPaid!,paymentMethod:initialPayment.method,referenceNumber:initialPayment.reference || null,notes:initialPayment.notes || null,receivedBy:data.createdBy,shopId:data.shopId});
        if (Number(data.balance) > 0) await tx.update(customers).set({currentBalance:sql`${customers.currentBalance} + ${data.balance}::decimal`,updatedAt:new Date()}).where(eq(customers.id,data.customerId));
      }
      return sale;
  }

  async updateSale(id: number, data: Partial<InsertSale>): Promise<Sale | undefined> {
    const [sale] = await db.update(sales)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(sales.id, id))
      .returning();
    return sale;
  }

  async getSaleItems(saleId: number): Promise<SaleItem[]> {
    return db.select().from(saleItems).where(eq(saleItems.saleId, saleId));
  }

  // Keep the original postings. Reverse precisely the allocations that are still active.
  private async rewindSale(tx:any,sale:Sale,actorId:number,action:"saleEdit"|"saleCancel"){
    if (!sale.shopId || sale.cancelledAt) throw Error("SALE_EDIT_LOCKED");
    await tx.execute(sql`select pg_advisory_xact_lock(74220,${sale.shopId}::int)`);
    await enforceWindow(tx,sale.createdAt,action);
    const [linked]=await tx.select({id:orders.id}).from(orders).where(eq(orders.saleId,sale.id)).limit(1);
    const [settled]=await tx.select({id:cashSettlements.id}).from(cashSettlements).where(and(
      eq(cashSettlements.shopId,sale.shopId),
      or(sql`${cashSettlements.userId} is null`,eq(cashSettlements.userId,sale.createdBy??-1)),
      or(eq(cashSettlements.lockedPeriod,true),inArray(cashSettlements.status,["submitted","approved","adjusted"])),
      sql`${sale.createdAt.toISOString()}::date between ${cashSettlements.periodFrom}::date and ${cashSettlements.periodTo}::date`
    )).limit(1);
    if(linked||settled)throw Error("SALE_EDIT_LOCKED");
    const items=await tx.select().from(saleItems).where(eq(saleItems.saleId,sale.id));
    const journal=await tx.select().from(stockMovements).where(and(
      eq(stockMovements.referenceType,"sale"),eq(stockMovements.referenceNumber,sale.invoiceNumber)
    )).orderBy(stockMovements.productId,stockMovements.id).for("update");
    const expected=new Map<number,bigint>();
    let subtotal=0n;
    for(const line of items){
      expected.set(line.productId,(expected.get(line.productId)??0n)+scaled(line.quantity));
      subtotal+=scaled(line.totalPrice);
    }
    if(!items.length||subtotal!==scaled(sale.subtotal)||subtotal-scaled(sale.discount??"0")!==scaled(sale.total))
      throw Error("SALE_EDIT_STOCK_MISMATCH");
    for(const move of journal){
      if(move.movementType!=="out" || !move.batchId || move.shopId!==sale.shopId || scaled(move.quantity)<=0n)
        throw Error("SALE_EDIT_STOCK_MISMATCH");
      expected.set(move.productId,(expected.get(move.productId)??0n)-scaled(move.quantity));
    }
    if(!journal.length||Array.from(expected.values()).some(q=>q!==0n))throw Error("SALE_EDIT_STOCK_MISMATCH");
    for(const move of journal){
      const [batch]=await tx.update(inventoryBatches).set({
        remainingQuantity:sql`${inventoryBatches.remainingQuantity} + ${move.quantity}::numeric`
      }).where(and(eq(inventoryBatches.id,move.batchId),eq(inventoryBatches.productId,move.productId),
        eq(inventoryBatches.shopId,sale.shopId),
        sql`${inventoryBatches.remainingQuantity} + ${move.quantity}::numeric <= ${inventoryBatches.quantity}`
      )).returning({id:inventoryBatches.id});
      if(!batch)throw Error("SALE_EDIT_BATCH_MISMATCH");
      await tx.update(stockMovements).set({referenceType:"sale_reversed"}).where(eq(stockMovements.id,move.id));
      await tx.insert(stockMovements).values({productId:move.productId,batchId:move.batchId,movementType:"return",
        quantity:move.quantity,unitCost:move.unitCost,totalValue:move.totalValue,referenceNumber:sale.invoiceNumber,
        referenceType:"sale_return",reason:action==="saleEdit"?"Sale revision":"Unpaid sale cancelled",
        createdBy:actorId,shopId:sale.shopId});
    }
  }

  async cancelUnpaidSale(previous:Sale,actorId:number,reason:string) {
    return db.transaction(async tx=>{
      const [sale]=await tx.select().from(sales).where(eq(sales.id,previous.id)).for("update");
      if(!sale||sale.cancelledAt||sale.updatedAt.getTime()!==previous.updatedAt.getTime()||
         !["overdue","pending"].includes(sale.paymentStatus)||scaled(sale.amountPaid)!==0n||
         scaled(sale.total)<=0n||scaled(sale.balance)!==scaled(sale.total)) throw Error("UNPAID_ONLY");
      const [payment]=await tx.select({id:payments.id}).from(payments).where(eq(payments.saleId,sale.id)).limit(1);
      if(payment)throw Error("UNPAID_ONLY");
      const [account]=await tx.update(customers).set({
        currentBalance:sql`${customers.currentBalance} - ${sale.balance}::numeric`,updatedAt:new Date()
      }).where(and(eq(customers.id,sale.customerId),gte(customers.currentBalance,sale.balance))).returning({id:customers.id});
      if(!account)throw Error("SALE_EDIT_BALANCE_MISMATCH");
      await this.rewindSale(tx,sale,actorId,"saleCancel");
      await tx.insert(activityLogs).values({userId:actorId,action:"cancelled",entityType:"sale",entityId:sale.id,
        details:sale.invoiceNumber+" · "+sale.total+" FCFA · "+reason});
      const now=new Date();
      await tx.update(sales).set({cancelledAt:now,updatedAt:now}).where(eq(sales.id,sale.id));
      return {id:sale.id,cancelled:true};
    });
  }

  async reviseSale(actorId:number, previous: Sale, items: Omit<InsertSaleItem,"saleId">[],
      changes: Pick<Sale,"customerId"|"subtotal"|"discount"|"total"|"balance"|"paymentStatus"|"notes">):Promise<Sale> {
    return this.transactionManager.execute(async tx => {
      const saleId = previous.id;
      const [sale] = await tx.select().from(sales).where(eq(sales.id,saleId)).for("update");
      if (!sale || sale.amountPaid !== previous.amountPaid || sale.balance !== previous.balance ||
          sale.customerId !== previous.customerId || scaled(sale.total)!==scaled(sale.balance)+scaled(sale.amountPaid))
        throw Error("SALE_EDIT_REFRESH");
      if(sale.cancelledAt || sale.updatedAt.getTime()!==previous.updatedAt.getTime()) throw Error("SALE_EDIT_REFRESH");
      const same = changes.customerId === sale.customerId;
      if (!same && scaled(sale.amountPaid)>0n) throw Error("SALE_EDIT_PAID_CUSTOMER");
      const delta = scaled(changes.balance) - (same ? scaled(sale.balance) : 0n);
      const accounts = await tx.select().from(customers)
        .where(inArray(customers.id,[sale.customerId,changes.customerId])).orderBy(customers.id).for("update");
      const account = accounts.find((c:Customer)=>c.id===changes.customerId);
      if (!account || (account.isDefault && scaled(changes.balance)>0n) ||
          exceedsCreditLimit(account.currentBalance || "0",account.creditLimit || "0",delta))
        throw Error("SALE_EDIT_CREDIT_LIMIT");

      const prior=accounts.find((c:Customer)=>c.id===sale.customerId);
      if (!prior||scaled(prior.currentBalance??"0")+(same?delta:-scaled(sale.balance))<0n)
        throw Error("SALE_EDIT_BALANCE_MISMATCH");
      await this.rewindSale(tx,sale,actorId,"saleEdit");
      await tx.delete(saleItems).where(eq(saleItems.saleId,saleId));
      for (const item of [...items].sort((a,b)=>a.productId-b.productId)) {
        const result = await deductInventoryBatchesFIFO(tx,item.productId,item.quantity,null,sale.shopId);
        await tx.insert(saleItems).values({...item,saleId,batchId:result.firstBatchId ?? null});
        for (const a of result.allocations) await tx.insert(stockMovements).values({
          productId:item.productId,batchId:a.batchId,movementType:"out",quantity:a.quantity,
          unitCost:a.unitCost,totalValue:a.totalValue,referenceNumber:sale.invoiceNumber,
          referenceType:"sale",reason:"Revised sale FIFO allocation",createdBy:actorId,shopId:sale.shopId
        });
      }
      if (!same) await tx.update(customers).set({currentBalance:sql`${customers.currentBalance} - ${sale.balance}::decimal`,updatedAt:new Date()}).where(eq(customers.id,sale.customerId));
      if (delta) await tx.update(customers).set({currentBalance:sql`${customers.currentBalance} + ${fixed(delta)}::decimal`,updatedAt:new Date()}).where(eq(customers.id,changes.customerId));
      const [updated] = await tx.update(sales).set({...changes,...(!same?{walkInLabel:null}:{}),updatedAt:new Date()}).where(eq(sales.id,saleId)).returning();
      return updated;
    });
  }

  // ============================================
  // PAYMENT MANAGEMENT
  // ============================================
  
  async getPayment(id: number): Promise<Payment | undefined> {
    const [payment] = await db.select().from(payments).where(eq(payments.id, id));
    return payment;
  }

  async getAllPayments(shopId?: number): Promise<(Payment & { customerName: string; invoiceNumber: string })[]> {
    const paymentQuery = db
      .select({
        payment: payments,
        customerName: customers.name,
        invoiceNumber: sales.invoiceNumber,
      })
      .from(payments)
      .leftJoin(customers, eq(payments.customerId, customers.id))
      .leftJoin(sales, eq(payments.saleId, sales.id));

    const paymentList = shopId
      ? await paymentQuery.where(eq(payments.shopId, shopId)).orderBy(desc(payments.createdAt))
      : await paymentQuery.orderBy(desc(payments.createdAt));

    return paymentList.map((p) => ({
      ...p.payment,
      customerName: p.customerName || "",
      invoiceNumber: p.invoiceNumber || "",
    }));
  }

  // async createPayment(data: InsertPayment): Promise<Payment> {
  //   return this.transactionManager.execute(async (tx) => {
  //     const [payment] = await tx.insert(payments).values(data).returning();

  //     const sale = await this.getSale(data.saleId);
  //     if (sale) {
  //       const newAmountPaid = parseFloat(sale.amountPaid) + parseFloat(data.amount);
  //       const newBalance = parseFloat(sale.total) - newAmountPaid;
  //       const newStatus = newBalance <= 0 ? "paid" : newBalance < parseFloat(sale.total) ? "partial" : "pending";

  //       await this.updateSale(data.saleId, {
  //         amountPaid: newAmountPaid.toString(),
  //         balance: newBalance.toString(),
  //         paymentStatus: newStatus,
  //       });

  //       await this.updateCustomerBalance(data.customerId, `-${data.amount}`);
  //     }

  //     return payment;
  //   });
  // }

  // ============================================
  // ORDER MANAGEMENT
  // ============================================
  

  async createPayment(
    data: InsertPayment,
    options: boolean | { skipBalanceUpdate?: boolean; skipSaleUpdate?: boolean; expectedBalance?: string } = false
  ): Promise<Payment> {
    const skipBalanceUpdate = typeof options === "boolean" ? options : !!options.skipBalanceUpdate;
    const skipSaleUpdate = typeof options === "object" ? !!options.skipSaleUpdate : false;

    return this.transactionManager.execute(async (tx) => {
      const amountMinor = scaled(String(data.amount ?? "0"));
      if (amountMinor <= 0n || amountMinor>MAX_AMOUNT_MINOR) {
        throw new Error("Payment amount must be greater than zero");
      }

      if (!skipSaleUpdate) {
        const [sale] = await tx.select().from(sales).where(eq(sales.id, data.saleId)).limit(1).for("update");

        if (!sale || sale.cancelledAt) throw Error("Invoice not found");
        if (sale) {
          if(typeof options==="object" && options.expectedBalance!==undefined)assertExpectedBalance(sale.balance,options.expectedBalance);
          const currentPaid = scaled(sale.amountPaid);
          const saleTotal = scaled(sale.total);
          const currentBalance = scaled(sale.balance);
          if(sale.customerId!==data.customerId||sale.shopId!==data.shopId||currentPaid+currentBalance!==saleTotal)throw Error("Invoice ledger mismatch");

          if (amountMinor > currentBalance) {
            throw new Error(`Payment amount cannot exceed the outstanding balance of ${fixed(currentBalance)}`);
          }

          const newAmountPaid = currentPaid + amountMinor;
          const newBalance = saleTotal - newAmountPaid;
          const newStatus = newBalance === 0n ? "paid" : "partial";

          await tx.update(sales)
            .set({
              amountPaid: fixed(newAmountPaid),
              balance: fixed(newBalance),
              paymentStatus: newStatus,
              updatedAt: new Date(),
            })
            .where(eq(sales.id, data.saleId));

          if (!skipBalanceUpdate) {
            await tx.update(customers)
              .set({
                currentBalance: sql`COALESCE(${customers.currentBalance}, 0) - ${fixed(amountMinor)}::decimal`,
                updatedAt: new Date(),
              })
              .where(eq(customers.id, data.customerId));
          }
        }
      }

      const [payment] = await tx.insert(payments).values({...data,amount:fixed(amountMinor)}).returning();
      return payment;
    });
  }

  async getOrder(id: number): Promise<Order | undefined> {
    const [order] = await db.select().from(orders).where(eq(orders.id, id));
    return order;
  }

  async getAllOrders(shopId?: number): Promise<(Order & { customerName: string; itemCount: number; amountPaid: string|null; balance: string|null })[]> {
    const orderQuery = db
      .select({
        order: orders,
        customerName: customers.name,
        amountPaid:sales.amountPaid,balance:sales.balance,
        itemCount:sql<number>`(SELECT COUNT(*) FROM ${orderItems} WHERE ${orderItems.orderId}=${orders.id})`,
      })
      .from(orders)
      .leftJoin(customers, eq(orders.customerId, customers.id)).leftJoin(sales,linkedOrderInvoice());

    const orderList = shopId
      ? await orderQuery.where(eq(orders.shopId, shopId)).orderBy(desc(orders.createdAt))
      : await orderQuery.orderBy(desc(orders.createdAt));

    return orderList.map(o=>({...o.order,customerName:o.customerName||'',itemCount:Number(o.itemCount)||0,amountPaid:o.amountPaid,balance:o.balance}));
  }

  async createOrder(data: InsertOrder, items: Omit<InsertOrderItem, "orderId">[]): Promise<Order> {
    return this.transactionManager.execute(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${data.orderNumber}))`);
      const [existing]=await tx.select().from(orders).where(eq(orders.orderNumber,data.orderNumber));
      if(existing)return existing;
      const [order] = await tx.insert(orders).values(data).returning();

      if (items.length > 0) {
        const itemsWithOrderId = items.map((item) => ({
          productId:item.productId, quantity:item.quantity, unitPrice:item.unitPrice,
          totalPrice:item.totalPrice, orderId:order.id, batchId:item.batchId,
          saleQuantity:item.saleQuantity, salesMethodId:item.salesMethodId,
          salesMethodName:item.salesMethodName, salesMethodFactor:item.salesMethodFactor,
        }));
        await tx.insert(orderItems).values(itemsWithOrderId);
      }

      return order;
    });
  }

  private async releaseOrderReservations(tx:any,order:Order) {
    const reservations=await tx.select().from(reservedInventory).where(eq(reservedInventory.orderId,order.id)).orderBy(asc(reservedInventory.batchId)).for('update');
    for(const reservation of reservations){
      const [batch]=await tx.select().from(inventoryBatches).where(eq(inventoryBatches.id,reservation.batchId)).for('update');
      if(!batch||batch.productId!==reservation.productId||batch.shopId!==order.shopId)throw new Error('ORDER_RESERVATION_MISMATCH');
      const next=scaled(batch.remainingQuantity)+scaled(reservation.quantity);
      if(next>scaled(batch.quantity))throw new Error('ORDER_RESERVATION_MISMATCH');
      await tx.update(inventoryBatches).set({remainingQuantity:fixed(next)}).where(eq(inventoryBatches.id,batch.id));
      await tx.delete(reservedInventory).where(eq(reservedInventory.id,reservation.id));
    }
  }

  // New confirmations are non-reserving. Existing legacy reservations are released safely.
  // Explicit reservation functionality is suspended until a separate reserved-stock ledger exists.
  async changeOrderStatus(id:number,status:Order['status'],allowedShopId:number|null,unrestricted:boolean,
    cancellation?:{expectedUpdatedAt:string;reason:string;actorId:number}) {
    return db.transaction(async tx=>{
      const [order]=await tx.select().from(orders).where(eq(orders.id,id)).for('update');
      if(!order||(!unrestricted&&(!allowedShopId||order.shopId!==allowedShopId)))throw new Error('ORDER_NOT_FOUND');
      if(order.saleId||order.status==='completed'||order.status==='cancelled'||status==='completed')throw new Error('ORDER_STATUS_LOCKED');
      await enforceWindow(tx,order.createdAt,status==="cancelled"?"orderCancel":"orderEdit");
      if(status==="cancelled"){
        if(!cancellation || order.updatedAt.toISOString()!==cancellation.expectedUpdatedAt)throw Error("ORDER_CHANGED");
        const reason=cancellation.reason.trim();
        if(reason.length<3||reason.length>300)throw Error("ORDER_REASON_REQUIRED");
        await tx.insert(activityLogs).values({userId:cancellation.actorId,action:"cancelled",entityType:"order",
          entityId:id,details:order.orderNumber+" · "+reason});
      }
      await this.releaseOrderReservations(tx,order);
      const [updated]=await tx.update(orders).set({status,updatedAt:new Date()}).where(eq(orders.id,id)).returning();
      return updated;
    });
  }

  async releaseLegacyOrderReservation(id:number,allowedShopId:number|null,unrestricted:boolean) {
    return db.transaction(async tx=>{
      const [order]=await tx.select().from(orders).where(eq(orders.id,id)).for('update');
      if(!order||(!unrestricted&&(!allowedShopId||order.shopId!==allowedShopId)))throw new Error('ORDER_NOT_FOUND');
      if(order.saleId||order.status==='completed')throw new Error('ORDER_STATUS_LOCKED');
      await this.releaseOrderReservations(tx,order);
    });
  }

  async replaceOrderAtomically(id:number,data:Partial<InsertOrder>,items:InsertOrderItem[],allowedShopId:number|null,unrestricted:boolean,expectedUpdatedAt:string) {
    return db.transaction(async tx=>{
      const [order]=await tx.select().from(orders).where(eq(orders.id,id)).for('update');
      if(!order||(!unrestricted&&(!allowedShopId||order.shopId!==allowedShopId)))throw new Error('ORDER_NOT_FOUND');
      if(order.saleId||order.status==='completed'||order.status==='cancelled'||data.status==='completed'||data.status==='cancelled'||!order.shopId)throw new Error('ORDER_STATUS_LOCKED');
      if(order.updatedAt.toISOString()!==expectedUpdatedAt)throw Error("ORDER_CHANGED");
      await enforceWindow(tx,order.createdAt,"orderEdit");
      await this.releaseOrderReservations(tx,order);
      await tx.delete(orderItems).where(eq(orderItems.orderId,id));
      await tx.insert(orderItems).values(items.map(item=>({...item,orderId:id})));
      const [updated]=await tx.update(orders).set({...data,updatedAt:new Date()}).where(eq(orders.id,id)).returning();
      return updated;
    });
  }

  // Order row, customer credit balance, invoice, inventory deductions and order state share one transaction.
  async convertOrderToSale(orderId:number, actorId:number, invoiceNumber:string, allowedShopId:number|null, unrestricted:boolean, checkout:{tender:string;method:OrderCheckoutMethod;pickupLater:boolean;expectedBalance:string;reference?:string}) {
    return db.transaction(async tx=>{
      const [order]=await tx.select().from(orders).where(eq(orders.id,orderId)).for('update');
      if(!order || (!unrestricted && (!allowedShopId || order.shopId!==allowedShopId))) throw new Error('ORDER_NOT_FOUND');
      if(!order.shopId) throw new Error('ORDER_BRANCH_REQUIRED');
      if(order.saleId){const [existing]=await tx.select().from(sales).where(eq(sales.id,order.saleId));assertOrderInvoice(order,existing);return {order,sale:existing,created:false};}
      if(!['pending','confirmed','processing','delivered'].includes(order.status))throw new Error('ORDER_NOT_CONVERTIBLE');
      const entries=await tx.select().from(orderItems).where(eq(orderItems.orderId,orderId));
      if(!entries.length)throw new Error('ORDER_EMPTY');
      const ids=[...new Set(entries.map(e=>e.productId))];
      const actualProducts=await tx.select().from(products).where(inArray(products.id,ids));
      let total=0n;
      const saleLines=entries.map(item=>{
        const product=actualProducts.find(p=>p.id===item.productId);
        if(!product||!product.isActive||product.shopId!==order.shopId)throw new Error('ORDER_PRODUCT_UNAVAILABLE');
        if(scaled(item.quantity)<=0n)throw new Error('ORDER_INVALID_QUANTITY');
        const amount=lineAmount(item.saleQuantity,item.unitPrice);
        total+=amount;
        // Derive from the saved quantities, not current product conversion configuration.
        const factor=Number(item.quantity)/Number(item.saleQuantity);
        if(!Number.isFinite(factor)||factor<=0)throw new Error('ORDER_INVALID_FACTOR');
        return {productId:item.productId,quantity:item.quantity,saleQuantity:item.saleQuantity,salesMethodId:item.salesMethodId,salesMethodName:item.salesMethodName,salesMethodFactor:factor.toFixed(6),unitPrice:item.unitPrice,totalPrice:fixed(amount),batchId:null};
      });
      if(total>MAX_AMOUNT_MINOR||total!==scaled(order.totalAmount))throw new Error('ORDER_TOTAL_MISMATCH');
      const [customer]=await tx.select().from(customers).where(eq(customers.id,order.customerId)).for('update');
      if(!customer||customer.shopId!==order.shopId||customer.isDefault)throw new Error('ORDER_CUSTOMER_INVALID');
      const amount=fixed(total);
      assertExpectedBalance(amount,checkout.expectedBalance);
      const amounts=checkoutAmounts(amount,checkout.tender,checkout.method,checkout.pickupLater);
      await this.releaseOrderReservations(tx,order);
      const sale=await this.createSaleInTransaction(tx,{invoiceNumber,customerId:order.customerId,subtotal:amount,discount:'0',total:amount,amountPaid:amounts.applied,balance:amounts.balance,paymentStatus:amounts.status,notes:`Converted from order ${order.orderNumber}`,createdBy:actorId,shopId:order.shopId},saleLines,{method:checkout.method,reference:checkout.reference,notes:`Tender ${amounts.tender} XOF; change ${amounts.change} XOF`,recordLedger:true});
      const [updated]=await tx.update(orders).set({saleId:sale.id,status:checkout.pickupLater?'processing':'completed',updatedAt:new Date()}).where(eq(orders.id,orderId)).returning();
      return {order:updated,sale,created:true,change:amounts.change};
    });
  }

  // A remaining-balance collection is all-or-nothing. Retries cannot collect twice.
  async settleOrderBalance(id:number,actorId:number,allowedShopId:number|null,unrestricted:boolean,checkout:{tender:string;method:OrderCheckoutMethod;expectedBalance:string;reference?:string}) {
    return db.transaction(async tx=>{
      const [order]=await tx.select().from(orders).where(eq(orders.id,id)).for('update');
      if(!order||(!unrestricted&&(!allowedShopId||order.shopId!==allowedShopId)))throw Error('ORDER_NOT_FOUND');
      if(!order.saleId||!['processing','completed','delivered'].includes(order.status))throw Error('ORDER_NOT_AWAITING_PICKUP');
      const [sale]=await tx.select().from(sales).where(eq(sales.id,order.saleId)).for('update');
      assertOrderInvoice(order,sale);
      const balance=scaled(sale.balance);
      if(balance===0n)return {sale,created:false,change:null};
      assertExpectedBalance(sale.balance,checkout.expectedBalance);
      if(scaled(sale.amountPaid)+balance!==scaled(sale.total))throw Error('ORDER_TOTAL_MISMATCH');
      const amounts=checkoutAmounts(sale.balance,checkout.tender,checkout.method,false);
      await tx.insert(payments).values({saleId:sale.id,customerId:sale.customerId,amount:amounts.applied,paymentMethod:checkout.method,referenceNumber:checkout.reference||null,notes:`Tender ${amounts.tender} XOF; change ${amounts.change} XOF`,receivedBy:actorId,shopId:sale.shopId});
      const [updated]=await tx.update(sales).set({amountPaid:sale.total,balance:'0.00',paymentStatus:'paid',updatedAt:new Date()}).where(eq(sales.id,sale.id)).returning();
      await tx.update(customers).set({currentBalance:sql`COALESCE(${customers.currentBalance}, 0) - ${amounts.applied}::decimal`,updatedAt:new Date()}).where(eq(customers.id,sale.customerId));
      return {sale:updated,created:true,change:amounts.change};
    });
  }

  async completeOrderPickup(id:number,allowedShopId:number|null,unrestricted:boolean) {
    return db.transaction(async tx=>{
      const [order]=await tx.select().from(orders).where(eq(orders.id,id)).for('update');
      if(!order||(!unrestricted&&(!allowedShopId||order.shopId!==allowedShopId)))throw Error('ORDER_NOT_FOUND');
      if(!order.saleId)throw Error('ORDER_SALE_REQUIRED');
      const [sale]=await tx.select().from(sales).where(eq(sales.id,order.saleId)).for('update');
      assertOrderInvoice(order,sale);
      if(scaled(sale.amountPaid)!==scaled(sale.total)||scaled(sale.balance)!==0n||sale.paymentStatus!=='paid')throw Error('ORDER_FULL_PAYMENT_REQUIRED');
      if(order.status==='completed')return {order,changed:false};
      if(order.status!=='processing')throw Error('ORDER_NOT_AWAITING_PICKUP');
      const [updated]=await tx.update(orders).set({status:'completed',updatedAt:new Date()}).where(eq(orders.id,id)).returning();
      return {order:updated,changed:true};
    });
  }

  async updateOrder(id: number, data: Partial<InsertOrder>): Promise<Order | undefined> {
    const [order] = await db.update(orders)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(orders.id, id))
      .returning();
    return order;
  }

  async getOrderWithDetails(id: number): Promise<(Order & { items: (OrderItem & {productName:string|null; productSku:string|null})[]; customerName: string; customerType: string;customerPhone:string|null;amountPaid:string|null;balance:string|null;invoiceNumber:string|null }) | undefined> {
    const [result] = await db
      .select({
        order: orders,
        customerName: customers.name,
        customerType: customers.type,
        customerPhone: customers.phone,
        amountPaid:sales.amountPaid,balance:sales.balance,invoiceNumber:sales.invoiceNumber,
      })
      .from(orders)
      .leftJoin(customers, eq(orders.customerId, customers.id)).leftJoin(sales,linkedOrderInvoice())
      .where(eq(orders.id, id));

    if (!result) return undefined;

    const rows = await db.select({item:orderItems,productName:products.name,productSku:products.sku}).from(orderItems).leftJoin(products,eq(orderItems.productId,products.id)).where(eq(orderItems.orderId,id)).orderBy(asc(orderItems.id));
    const items=rows.map(r=>({...r.item,productName:r.productName,productSku:r.productSku}));

    return {
      ...result.order,
      items,
      customerName: result.customerName || "",
      customerType: result.customerType || "retail",
      customerPhone:result.customerPhone,amountPaid:result.amountPaid,balance:result.balance,invoiceNumber:result.invoiceNumber,
    };
  }

  async getOrderItems(orderId: number): Promise<OrderItem[]> {
    return db.select().from(orderItems).where(eq(orderItems.orderId, orderId));
  }

  async updateOrderItems(orderId: number, items: InsertOrderItem[]): Promise<void> {
    await db.delete(orderItems).where(eq(orderItems.orderId, orderId));
    for (const item of items) {
      await db.insert(orderItems).values({ ...item, orderId });
    }
  }

  // ============================================
  // NOTIFICATION MANAGEMENT
  // ============================================
  
  async getNotification(id: number): Promise<Notification | undefined> {
    const [notification] = await db.select().from(notifications).where(eq(notifications.id, id));
    return notification;
  }

  private async notificationVisibility(userId: number, shopId?: number) {
    const currentUser = await this.getUser(userId);
    const isAdminLike = currentUser?.role === "admin" || currentUser?.role === "back_desk";
    const effectiveShopId = isAdminLike ? shopId : currentUser?.shopId ?? undefined;

    const visibilityConditions = [eq(notifications.userId, userId)];

    if (isAdminLike && !effectiveShopId) {
      // Admin/Back Desk in "All branches" mode can see all global/branch announcements.
      visibilityConditions.push(sql`${notifications.userId} IS NULL` as any);
    } else if (effectiveShopId) {
      // Branch mode: show branch notifications plus old/global system messages.
      visibilityConditions.push(and(sql`${notifications.userId} IS NULL`, eq(notifications.shopId, effectiveShopId)) as any);
      visibilityConditions.push(and(sql`${notifications.userId} IS NULL`, sql`${notifications.shopId} IS NULL`) as any);
    } else {
      // User has no shop yet: only direct notifications and old/global system messages.
      visibilityConditions.push(and(sql`${notifications.userId} IS NULL`, sql`${notifications.shopId} IS NULL`) as any);
    }

    return or(...visibilityConditions)!;
  }

  async getUserNotifications(userId: number, shopId?: number, before?: number) {
    const visible = await this.notificationVisibility(userId, shopId);
    // Older installations may have duplicate reads from concurrent windows.
    const reads = db.select({
      notificationId: notificationReads.notificationId,
      readAt: sql<Date>`max(${notificationReads.readAt})`.as("last_read")
    }).from(notificationReads).where(eq(notificationReads.userId,userId))
      .groupBy(notificationReads.notificationId).as("my_reads");
    const rows = await db
      .select({
        id: notifications.id,
        userId: notifications.userId,
        type: notifications.type,
        title: notifications.title,
        message: notifications.message,
        data: notifications.data,
        shopId: notifications.shopId,
        isRead: notifications.isRead,
        createdAt: notifications.createdAt,
        readAt: reads.readAt,
        unreadCount: sql<number>`count(*) filter (where ${reads.readAt} is null) over ()`.mapWith(Number),
      })
      .from(notifications)
      .leftJoin(reads,eq(reads.notificationId, notifications.id))
      .where(before ? and(visible,lt(notifications.id,before)) : visible)
      .orderBy(desc(notifications.id))
      .limit(50);

    const alerts = rows.map(row => ({
      ...row, isReadByUser: !!row.readAt, isRead: !!row.readAt,
      data: this.parseNotificationData(row.data),
    }));
    // Early storefront alerts stored only the public order number in the message.
    const legacy = alerts.filter(n => n.type === "order" && n.data?.source === "guest" && !n.data?.id);
    const code = (message:string) => message.match(/\bQR-[A-F0-9]{24}\b/i)?.[0].toUpperCase();
    const codes = legacy.flatMap(n => code(n.message) ?? []);
    if (codes.length) {
      const matches = await db.select({id:orders.id, number:orders.orderNumber, shopId:orders.shopId})
        .from(orders).where(inArray(orders.orderNumber,codes));
      for (const n of legacy) {
        const order = matches.find(o=>o.shopId === n.shopId && o.number === code(n.message));
        if (order) n.data = {...n.data,id:order.id};
      }
    }
    return alerts;
  }

  async getAllNotifications(): Promise<Notification[]> {
    return db.select().from(notifications)
      .orderBy(desc(notifications.createdAt))
      .limit(100);
  }

  async createNotification(data: InsertNotification): Promise<Notification> {
    const [notification] = await db.insert(notifications).values({
      ...data,
      userId: data.userId ?? null,
      shopId: (data as any).shopId ?? null,
      data: this.stringifyNotificationData((data as any).data),
      isRead: false,
    }).returning();
    return notification;
  }

  private async updateNotificationReads(userId:number, shopId:number|undefined, id?:number, read=true) {
    const visible = await this.notificationVisibility(userId,shopId);
    const condition = id === undefined ? visible : and(visible,eq(notifications.id,id));
    await db.transaction(async tx=>{
      // Serialize per person, including "read all" racing an individual alert.
      await tx.execute(sql`select pg_advisory_xact_lock(73112, ${userId}::int)`);
      if (!read) {
        await tx.delete(notificationReads).where(and(eq(notificationReads.userId,userId),
          inArray(notificationReads.notificationId,tx.select({id:notifications.id}).from(notifications).where(condition))));
        return;
      }
      await tx.execute(sql`
        insert into ${notificationReads} (notification_id, user_id)
        select ${notifications.id}, ${userId} from ${notifications}
        where ${condition} and not exists (
          select 1 from ${notificationReads}
          where ${notificationReads.notificationId} = ${notifications.id}
          and ${notificationReads.userId} = ${userId}
        )`);
    });
  }

  async markNotificationUnreadForUser(id:number,userId:number,shopId?:number) {
    return this.updateNotificationReads(userId,shopId,id,false);
  }

  async markNotificationReadForUser(id:number,userId:number,shopId?:number) {
    return this.updateNotificationReads(userId,shopId,id);
  }

  async markAllNotificationsReadForUser(userId:number,shopId?:number) {
    return this.updateNotificationReads(userId,shopId);
  }

  async isNotificationReadByUser(notificationId: number, userId: number): Promise<boolean> {
    const [read] = await db.select().from(notificationReads)
      .where(and(
        eq(notificationReads.notificationId, notificationId),
        eq(notificationReads.userId, userId)
      ));
    return !!read;
  }

  async getUnreadNotificationCount(userId: number, shopId?: number): Promise<number> {
    const rows = await this.getUserNotifications(userId, shopId);
    return rows[0]?.unreadCount ?? 0;
  }

  async deleteNotification(id: number, userId: number): Promise<boolean> {
    const [notification] = await db.select().from(notifications).where(eq(notifications.id, id));
    if (!notification) return false;

    if (notification.userId && notification.userId !== userId) {
      throw new Error("Not allowed to delete this notification");
    }

    if (notification.userId === null) {
      await this.markNotificationReadForUser(id, userId);
      return true;
    }

    await db.delete(notificationReads).where(eq(notificationReads.notificationId, id));
    await db.delete(notifications).where(eq(notifications.id, id));
    return true;
  }

  // ============================================
  // ACTIVITY LOG MANAGEMENT
  // ============================================
  
  async getAllActivityLogs(options?: { includeBackDesk?: boolean }): Promise<(ActivityLog & { userName: string })[]> {
    const includeBackDesk = options?.includeBackDesk ?? false;

    const logs = await db
      .select({
        log: activityLogs,
        firstName: users.firstName,
        lastName: users.lastName,
        role: users.role,
      })
      .from(activityLogs)
      .leftJoin(users, eq(activityLogs.userId, users.id))
      .where(includeBackDesk ? undefined : sql`coalesce(${users.role}::text, '') not in ('back_desk', 'developer') and ${activityLogs.action} not ilike 'back desk%' and ${activityLogs.action} not ilike '%developer%'`)
      .orderBy(desc(activityLogs.createdAt))
      .limit(200);

    return logs.map((l) => ({
      ...l.log,
      userName: l.firstName && l.lastName ? `${l.firstName} ${l.lastName}` : "System",
    }));
  }

  async createActivityLog(data: InsertActivityLog): Promise<ActivityLog> {
    const [log] = await db.insert(activityLogs).values(data).returning();
    return log;
  }

  async getUserActivityLogs(userId: number): Promise<ActivityLog[]> {
    return db
      .select()
      .from(activityLogs)
      .where(eq(activityLogs.userId, userId))
      .orderBy(desc(activityLogs.createdAt))
      .limit(100);
  }

  // ============================================
  // CURRENCY RATES MANAGEMENT
  // ============================================
  
  async getAllCurrencyRates(): Promise<CurrencyRate[]> {
    return db.select().from(currencyRates).orderBy(asc(currencyRates.fromCurrency));
  }

  async upsertCurrencyRate(data: InsertCurrencyRate): Promise<CurrencyRate> {
    const existing = await db.select().from(currencyRates)
      .where(and(
        eq(currencyRates.fromCurrency, data.fromCurrency),
        eq(currencyRates.toCurrency, data.toCurrency || "XOF")
      ));

    if (existing.length > 0) {
      const [rate] = await db.update(currencyRates)
        .set({ rate: data.rate, lastUpdated: new Date() })
        .where(eq(currencyRates.id, existing[0].id))
        .returning();
      return rate;
    } else {
      const [rate] = await db.insert(currencyRates).values(data).returning();
      return rate;
    }
  }

  // ============================================
  // SETTINGS MANAGEMENT
  // ============================================
  
  async getSetting(key: string): Promise<Setting | undefined> {
    const [setting] = await db.select().from(settings).where(eq(settings.key, key));
    return setting;
  }

  async getAllSettings(): Promise<Setting[]> {
    return db.select().from(settings);
  }

  async upsertSetting(data: InsertSetting): Promise<Setting> {
    const existing = await this.getSetting(data.key);
    if (existing) {
      const [setting] = await db.update(settings)
        .set({ value: data.value, updatedAt: new Date() })
        .where(eq(settings.key, data.key))
        .returning();
      return setting;
    } else {
      const [setting] = await db.insert(settings).values(data).returning();
      return setting;
    }
  }

  // ============================================
  // EXPENSE MANAGEMENT
  // ============================================
  
  async getExpense(id: number): Promise<Expense | undefined> {
    const [expense] = await db.select().from(expenses).where(eq(expenses.id, id));
    return expense;
  }

  async getAllExpenses(shopId?: number): Promise<(Expense & { createdByName: string })[]> {
    const expenseQuery = db
      .select({
        expense: expenses,
        firstName: users.firstName,
        lastName: users.lastName,
      })
      .from(expenses)
      .leftJoin(users, eq(expenses.createdBy, users.id));

    const results = shopId
      ? await expenseQuery.where(eq(expenses.shopId, shopId)).orderBy(desc(expenses.expenseDate))
      : await expenseQuery.orderBy(desc(expenses.expenseDate));

    return results.map((r) => ({
      ...r.expense,
      createdByName: r.firstName && r.lastName ? `${r.firstName} ${r.lastName}` : "Unknown",
    }));
  }

  async getUserExpenses(userId: number): Promise<Expense[]> {
    return db
      .select()
      .from(expenses)
      .where(eq(expenses.createdBy, userId))
      .orderBy(desc(expenses.expenseDate));
  }

  /** An approved settlement freezes the cash records it was based on. */
  async settlementLocks(shopId: number | null, userId: number | null, day: Date): Promise<boolean> {
    if (!shopId) return false;
    const date = new Date(day).toISOString().slice(0, 10);
    const [locked] = await db.select({ id: cashSettlements.id }).from(cashSettlements).where(and(
      eq(cashSettlements.shopId, shopId), eq(cashSettlements.lockedPeriod, true),
      or(sql`${cashSettlements.userId} is null`, eq(cashSettlements.userId, userId ?? -1)),
      sql`${date}::date between ${cashSettlements.periodFrom}::date and ${cashSettlements.periodTo}::date`,
    )).limit(1);
    return !!locked;
  }

  async createExpense(data: InsertExpense): Promise<Expense> {
    const [expense] = await db.insert(expenses).values(data).returning();
    return expense;
  }

  async updateExpense(id: number, data: Partial<InsertExpense>): Promise<Expense | undefined> {
    const [expense] = await db
      .update(expenses)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(expenses.id, id))
      .returning();
    return expense;
  }

  async deleteExpense(id: number): Promise<boolean> {
    await db.delete(expenses).where(eq(expenses.id, id));
    return true;
  }

  async approveExpense(id: number, approvedBy: number): Promise<Expense | undefined> {
    const [expense] = await db
      .update(expenses)
      .set({
        isApproved: true,
        approvedBy,
        approvedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(expenses.id, id))
      .returning();
    return expense;
  }

  // ============================================
  // DASHBOARD STATS
  // ============================================
  
  async getDashboardStats(options?: { includeBackDesk?: boolean; shopId?: number }): Promise<any> {
    const shopId = options?.shopId;
    const totalSalesResult = shopId ? await db.select({ count: sql<number>`COUNT(*)` }).from(sales).where(and(activeSale,eq(sales.shopId, shopId))) : await db.select({ count: sql<number>`COUNT(*)` }).from(sales).where(activeSale);
    const totalRevenueResult = shopId ? await db.select({ total: sql<string>`COALESCE(SUM(${sales.total}), 0)` }).from(sales).where(and(activeSale,eq(sales.shopId, shopId))) : await db.select({ total: sql<string>`COALESCE(SUM(${sales.total}), 0)` }).from(sales).where(activeSale);
    const totalCustomersResult = shopId ? await db.select({ count: sql<number>`COUNT(*)` }).from(customers).where(eq(customers.shopId, shopId)) : await db.select({ count: sql<number>`COUNT(*)` }).from(customers);
    const totalProductsResult = shopId ? await db.select({ count: sql<number>`COUNT(*)` }).from(products).where(eq(products.shopId, shopId)) : await db.select({ count: sql<number>`COUNT(*)` }).from(products);

    const productsList = await this.getAllProducts(shopId);
    const lowStockProducts = productsList.filter((p) => p.isActive && p.currentStock <= p.lowStockThreshold).length;

    const pendingConditions: any[] = [activeSale,gt(sales.balance,"0")];
    if (shopId) pendingConditions.push(eq(sales.shopId, shopId));
    const pendingPaymentsResult = await db
      .select({ total: sql<string>`COALESCE(SUM(${sales.balance}), 0)` })
      .from(sales)
      .where(and(...pendingConditions));

    const recentSalesQuery = db
      .select({
        id: sales.id,
        invoiceNumber: sales.invoiceNumber,
        customerName: customers.name,
        total: sales.total,
        paymentStatus: sales.paymentStatus,
        createdAt: sales.createdAt,
      })
      .from(sales)
      .leftJoin(customers, eq(sales.customerId, customers.id));
    const recentSalesResult = shopId
      ? await recentSalesQuery.where(and(activeSale,eq(sales.shopId, shopId))).orderBy(desc(sales.createdAt)).limit(5)
      : await recentSalesQuery.where(activeSale).orderBy(desc(sales.createdAt)).limit(5);

    const lowStockItems = productsList
      .filter((p) => p.isActive && p.currentStock <= p.lowStockThreshold)
      .slice(0, 5)
      .map((p) => ({
        id: p.id,
        name: p.name,
        sku: p.sku,
        currentStock: p.currentStock,
        threshold: p.lowStockThreshold,
      }));

    const includeBackDesk = options?.includeBackDesk ?? false;

    const recentActivity = await db
      .select({
        id: activityLogs.id,
        action: activityLogs.action,
        entityType: activityLogs.entityType,
        firstName: users.firstName,
        lastName: users.lastName,
        createdAt: activityLogs.createdAt,
      })
      .from(activityLogs)
      .leftJoin(users, eq(activityLogs.userId, users.id))
      .where(and(shopId ? eq(users.shopId,shopId) : undefined,
        includeBackDesk ? undefined : sql`coalesce(${users.role}::text, '') not in ('back_desk', 'developer') and ${activityLogs.action} not ilike 'back desk%' and ${activityLogs.action} not ilike '%developer%'`))
      .orderBy(desc(activityLogs.createdAt))
      .limit(8);

    const totalOrdersResult = shopId ? await db.select({ count: sql<number>`COUNT(*)` }).from(orders).where(eq(orders.shopId, shopId)) : await db.select({ count: sql<number>`COUNT(*)` }).from(orders);
    const orderPendingConditions: any[] = [or(eq(orders.status, "pending"), eq(orders.status, "confirmed"), eq(orders.status, "processing"))];
    if (shopId) orderPendingConditions.push(eq(orders.shopId, shopId));
    const pendingOrdersResult = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(orders)
      .where(and(...orderPendingConditions));

    const recentOrdersQuery = db
      .select({
        id: orders.id,
        orderNumber: orders.orderNumber,
        customerName: customers.name,
        totalAmount: orders.totalAmount,
        status: orders.status,
        createdAt: orders.createdAt,
      })
      .from(orders)
      .leftJoin(customers, eq(orders.customerId, customers.id));
    const recentOrdersResult = shopId
      ? await recentOrdersQuery.where(eq(orders.shopId, shopId)).orderBy(desc(orders.createdAt)).limit(5)
      : await recentOrdersQuery.orderBy(desc(orders.createdAt)).limit(5);

    return {
      totalSales: Number(totalSalesResult[0]?.count) || 0,
      totalRevenue: totalRevenueResult[0]?.total || "0",
      totalCustomers: Number(totalCustomersResult[0]?.count) || 0,
      totalProducts: Number(totalProductsResult[0]?.count) || 0,
      lowStockProducts,
      pendingPayments: pendingPaymentsResult[0]?.total || "0",
      totalOrders: Number(totalOrdersResult[0]?.count) || 0,
      pendingOrders: Number(pendingOrdersResult[0]?.count) || 0,
      recentSales: recentSalesResult.map((s: any) => ({
        ...s,
        customerName: s.customerName || "Unknown",
      })),
      recentOrders: recentOrdersResult.map((o: any) => ({
        ...o,
        customerName: o.customerName || "Unknown",
      })),
      lowStockItems,
      recentActivity: recentActivity.map((a: any) => ({
        id: a.id,
        action: a.action,
        entityType: a.entityType,
        userName: a.firstName && a.lastName ? `${a.firstName} ${a.lastName}` : "System",
        createdAt: a.createdAt,
      })),
    };
  }

  // ============================================
  // FOLLOW-UP MANAGEMENT
  // ============================================
  
  async getFollowUp(id: number): Promise<FollowUp | undefined> {
    const [followUp] = await db.select().from(followUps).where(eq(followUps.id, id));
    return followUp;
  }

  async getAllFollowUps(shopId?: number): Promise<(FollowUp & { customerName: string; assignedToName?: string })[]> {
    const followUpQuery = db
      .select({
        followUp: followUps,
        customerName: customers.name,
        assignedFirstName: users.firstName,
        assignedLastName: users.lastName,
      })
      .from(followUps)
      .leftJoin(customers, eq(followUps.customerId, customers.id))
      .leftJoin(users, eq(followUps.assignedTo, users.id));

    const result = shopId
      ? await followUpQuery.where(eq(followUps.shopId, shopId)).orderBy(desc(followUps.dueDate))
      : await followUpQuery.orderBy(desc(followUps.dueDate));

    return result.map((r) => ({
      ...r.followUp,
      customerName: r.customerName || "Unknown",
      assignedToName: r.assignedFirstName && r.assignedLastName
        ? `${r.assignedFirstName} ${r.assignedLastName}`
        : undefined,
    }));
  }

  async getCustomerFollowUps(customerId: number): Promise<FollowUp[]> {
    return db.select().from(followUps).where(eq(followUps.customerId, customerId)).orderBy(desc(followUps.dueDate));
  }

  async createFollowUp(data: InsertFollowUp): Promise<FollowUp> {
    const [followUp] = await db.insert(followUps).values(data).returning();
    return followUp;
  }

  async updateFollowUp(id: number, data: Partial<InsertFollowUp>): Promise<FollowUp | undefined> {
    const [followUp] = await db
      .update(followUps)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(followUps.id, id))
      .returning();
    return followUp;
  }

  async completeFollowUp(id: number, completedBy: number): Promise<FollowUp | undefined> {
    const [followUp] = await db
      .update(followUps)
      .set({
        status: "completed",
        completedAt: new Date(),
        completedBy,
        updatedAt: new Date(),
      })
      .where(eq(followUps.id, id))
      .returning();
    return followUp;
  }

  async deleteFollowUp(id: number): Promise<boolean> {
    await db.delete(followUps).where(eq(followUps.id, id));
    return true;
  }

  // ============================================
  // APPOINTMENT MANAGEMENT
  // ============================================
  
  async getAppointment(id: number): Promise<Appointment | undefined> {
    const [appointment] = await db.select().from(appointments).where(eq(appointments.id, id));
    return appointment;
  }

  async getAllAppointments(shopId?: number): Promise<(Appointment & { customerName?: string; assignedToName?: string })[]> {
    const result = await db
      .select({
        appointment: appointments,
        customerName: customers.name,
        assignedFirstName: users.firstName,
        assignedLastName: users.lastName,
      })
      .from(appointments)
      .leftJoin(customers, eq(appointments.customerId, customers.id))
      .leftJoin(users, eq(appointments.assignedTo, users.id))
      .where(shopId ? sql`coalesce(${customers.shopId}, (select author.shop_id from users author where author.id = ${appointments.createdBy})) = ${shopId}` : undefined)
      .orderBy(desc(appointments.startTime));

    return result.map((r) => ({
      ...r.appointment,
      customerName: r.customerName || undefined,
      assignedToName: r.assignedFirstName && r.assignedLastName
        ? `${r.assignedFirstName} ${r.assignedLastName}`
        : undefined,
    }));
  }

  async getCustomerAppointments(customerId: number): Promise<Appointment[]> {
    return db.select().from(appointments).where(eq(appointments.customerId, customerId)).orderBy(desc(appointments.startTime));
  }

  async createAppointment(data: InsertAppointment): Promise<Appointment> {
    const [appointment] = await db.insert(appointments).values(data).returning();
    return appointment;
  }

  async updateAppointment(id: number, data: Partial<InsertAppointment>): Promise<Appointment | undefined> {
    const [appointment] = await db
      .update(appointments)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(appointments.id, id))
      .returning();
    return appointment;
  }

  async deleteAppointment(id: number): Promise<boolean> {
    await db.delete(appointments).where(eq(appointments.id, id));
    return true;
  }

  // ============================================
  // CUSTOM PAGE MANAGEMENT
  // ============================================
  
  async getCustomPage(id: number): Promise<CustomPage | undefined> {
    const [page] = await db.select().from(customPages).where(eq(customPages.id, id));
    return page;
  }

  async getCustomPageBySlug(slug: string): Promise<CustomPage | undefined> {
    const [page] = await db.select().from(customPages).where(eq(customPages.slug, slug));
    return page;
  }

  async getAllCustomPages(): Promise<CustomPage[]> {
    return db.select().from(customPages).orderBy(asc(customPages.sortOrder), asc(customPages.title));
  }

  async getPublishedCustomPages(): Promise<CustomPage[]> {
    return db.select().from(customPages)
      .where(eq(customPages.isPublished, true))
      .orderBy(asc(customPages.sortOrder), asc(customPages.title));
  }

  async createCustomPage(data: InsertCustomPage): Promise<CustomPage> {
    const [page] = await db.insert(customPages).values(data).returning();
    return page;
  }

  async updateCustomPage(id: number, data: Partial<InsertCustomPage>): Promise<CustomPage | undefined> {
    const [page] = await db
      .update(customPages)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(customPages.id, id))
      .returning();
    return page;
  }

  async deleteCustomPage(id: number): Promise<boolean> {
    await db.delete(customPages).where(eq(customPages.id, id));
    return true;
  }

  // ============================================
  // PAGE PERMISSIONS MANAGEMENT
  // ============================================
  
  async getUserPagePermissions(userId: number): Promise<PagePermission[]> {
    return db.select().from(pagePermissions).where(eq(pagePermissions.userId, userId));
  }

  async setUserPagePermissions(userId: number, permissions: { pagePath: string; canAccess: boolean }[]): Promise<void> {
    await db.delete(pagePermissions).where(eq(pagePermissions.userId, userId));
    if (permissions.length > 0) {
      await db.insert(pagePermissions).values(
        permissions.map(p => ({ userId, pagePath: p.pagePath, canAccess: p.canAccess }))
      );
    }
  }

  async getAllPagePermissions(): Promise<(PagePermission & { userName: string })[]> {
    const result = await db
      .select({
        permission: pagePermissions,
        firstName: users.firstName,
        lastName: users.lastName,
      })
      .from(pagePermissions)
      .leftJoin(users, eq(pagePermissions.userId, users.id))
      .orderBy(asc(users.firstName), asc(users.lastName));

    return result.map(r => ({
      ...r.permission,
      userName: `${r.firstName || ''} ${r.lastName || ''}`.trim(),
    }));
  }

  async getUserActionPermissions(userId: number): Promise<ActionPermission[]> {
    return db.select().from(actionPermissions).where(eq(actionPermissions.userId, userId));
  }

  async setUserActionPermissions(
    userId: number,
    permissions: { actionKey: string; canAccess: boolean }[],
    grantedBy?: number
  ): Promise<void> {
    await db.delete(actionPermissions).where(eq(actionPermissions.userId, userId));
    if (permissions.length > 0) {
      await db.insert(actionPermissions).values(
        permissions.map((p) => ({
          userId,
          actionKey: p.actionKey,
          canAccess: p.canAccess,
          grantedBy: grantedBy || null,
        }))
      );
    }
  }

  async getUserActionPermissionValue(userId: number, actionKey: string): Promise<boolean | null> {
    const [row] = await db
      .select({ canAccess: actionPermissions.canAccess })
      .from(actionPermissions)
      .where(and(eq(actionPermissions.userId, userId), eq(actionPermissions.actionKey, actionKey)))
      .limit(1);
    return row ? Boolean(row.canAccess) : null;
  }

  async userCanPerformAction(userId: number, actionKey: string): Promise<boolean> {
    return Boolean(await this.getUserActionPermissionValue(userId, actionKey));
  }

  // ============================================
  // CUSTOMER CUSTOM FIELDS MANAGEMENT
  // ============================================
  
  async getAllCustomerCustomFields(): Promise<CustomerCustomField[]> {
    return db.select().from(customerCustomFields).orderBy(asc(customerCustomFields.sortOrder));
  }

  async getActiveCustomerCustomFields(): Promise<CustomerCustomField[]> {
    return db.select().from(customerCustomFields)
      .where(eq(customerCustomFields.isActive, true))
      .orderBy(asc(customerCustomFields.sortOrder));
  }

  async getCustomerCustomField(id: number): Promise<CustomerCustomField | undefined> {
    const [field] = await db.select().from(customerCustomFields).where(eq(customerCustomFields.id, id));
    return field;
  }

  async createCustomerCustomField(data: InsertCustomerCustomField): Promise<CustomerCustomField> {
    const [field] = await db.insert(customerCustomFields).values(data).returning();
    return field;
  }

  async updateCustomerCustomField(id: number, data: Partial<InsertCustomerCustomField>): Promise<CustomerCustomField | undefined> {
    const [field] = await db.update(customerCustomFields)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(customerCustomFields.id, id))
      .returning();
    return field;
  }

  async deleteCustomerCustomField(id: number): Promise<boolean> {
    await db.delete(customerCustomFields).where(eq(customerCustomFields.id, id));
    return true;
  }

  // ============================================
  // CUSTOMER CUSTOM FIELD VALUES MANAGEMENT
  // ============================================
  
  async getCustomerCustomFieldValues(customerId: number): Promise<CustomerCustomFieldValue[]> {
    return db.select().from(customerCustomFieldValues)
      .where(eq(customerCustomFieldValues.customerId, customerId));
  }

  async setCustomerCustomFieldValues(customerId: number, values: { fieldId: number; value: string }[]): Promise<void> {
    for (const { fieldId, value } of values) {
      const existing = await db.select().from(customerCustomFieldValues)
        .where(and(
          eq(customerCustomFieldValues.customerId, customerId),
          eq(customerCustomFieldValues.fieldId, fieldId)
        ));

      if (existing.length > 0) {
        await db.update(customerCustomFieldValues)
          .set({ value, updatedAt: new Date() })
          .where(and(
            eq(customerCustomFieldValues.customerId, customerId),
            eq(customerCustomFieldValues.fieldId, fieldId)
          ));
      } else {
        await db.insert(customerCustomFieldValues).values({ customerId, fieldId, value });
      }
    }
  }

  // ============================================
  // CUSTOMER DEFAULTS
  // ============================================
  
  async ensureDefaultCustomersExist(): Promise<void> {
    const retailCustomer = await db
      .select()
      .from(customers)
      .where(and(eq(customers.isDefault, true), eq(customers.defaultKind, "retail")))
      .limit(1);

    if (!retailCustomer.length) {
      await db.insert(customers).values({
        name: "Client comptoir",
        type: "retail",
        contactPerson: "System Default",
        email: null,
        phone: "0000000",
        address: "System Generated",
        creditLimit: "0",
        currentBalance: "0",
        notes: "Default customer for unnamed retail sales",
        isActive: true,
        isDefault: true,
        isSystem: true,
        defaultKind: "retail",
        updatedAt: new Date(),
      });
    }

    const wholesaleCustomer = await db
      .select()
      .from(customers)
      .where(and(eq(customers.isDefault, true), eq(customers.defaultKind, "wholesale")))
      .limit(1);

    if (!wholesaleCustomer.length) {
      await db.insert(customers).values({
        name: "Client grossiste",
        type: "wholesale",
        contactPerson: "System Default",
        email: null,
        phone: "0000001",
        address: "System Generated",
        creditLimit: "0",
        currentBalance: "0",
        notes: "Default customer for unnamed wholesale sales",
        isActive: true,
        isDefault: true,
        isSystem: true,
        defaultKind: "wholesale",
        updatedAt: new Date(),
      });
    }
  }

  async getDefaultCustomerByType(type: "retail" | "wholesale") {
    const rows = await db
      .select()
      .from(customers)
      .where(and(eq(customers.isDefault, true), eq(customers.defaultKind, type), eq(customers.isActive, true)))
      .limit(1);

    if (rows.length) return rows[0];

    await this.ensureDefaultCustomersExist();

    const retry = await db
      .select()
      .from(customers)
      .where(and(eq(customers.isDefault, true), eq(customers.defaultKind, type), eq(customers.isActive, true)))
      .limit(1);

    if (!retry.length) throw new Error(`Default ${type} customer not found`);
    return retry[0];
  }

  async getProductsByIds(ids: number[]) {
    if (!ids.length) return [];
    return db.select({ id: products.id, name: products.name }).from(products).where(inArray(products.id, ids));
  }

  generateWalkInSaleLabel(productNames: string[], saleType: "retail" | "wholesale", saleDate: Date = new Date()) {
    const prefix = saleType === "wholesale" ? "Walk-inWholesaleSale" : "Walk-inRetailSale";
    const shortProducts = productNames
      .slice(0, 3)
      .map((name) => {
        const clean = String(name || "").replace(/[^a-zA-Z0-9 ]/g, "").trim();
        return clean.substring(0, 3);
      })
      .filter(Boolean)
      .join("-");

    const yyyy = saleDate.getFullYear();
    const mm = String(saleDate.getMonth() + 1).padStart(2, "0");
    const dd = String(saleDate.getDate()).padStart(2, "0");
    const hh = String(saleDate.getHours()).padStart(2, "0");
    const mi = String(saleDate.getMinutes()).padStart(2, "0");
    const stamp = `${yyyy}${mm}${dd}${hh}${mi}`;

    return `${prefix} - ${shortProducts || "GEN"} -${stamp}`;
  }

  // ============================================
  // REPORT METHODS (Delegated to ReportService)
  // ============================================
  
  async getSalesReportStats(period: string, shopId?: number): Promise<ReportStats> {
    return this.reportService.getSalesReportStats(period, shopId);
  }

  async getChartData(period: string, shopId?: number): Promise<ChartData> {
    return this.reportService.getChartData(period, shopId);
  }

  async getOrdersReportStats(period: string, shopId?: number): Promise<OrdersReportStats> {
    return this.reportService.getOrdersReportStats(period, shopId);
  }

  async getOrderConversionStats(period: string, shopId?: number): Promise<OrderConversionStats> {
    return this.reportService.getOrderConversionStats(period, shopId);
  }

  async getProductPerformanceStats(period: string, shopId?: number): Promise<ProductPerformanceStats[]> {
    return this.reportService.getProductPerformanceStats(period, shopId);
  }

  async exportReportData(type: "sales" | "customers" | "inventory" | "payments" | "orders" | "products", format: "csv" | "pdf", period: string, shopId?: number): Promise<any> {
    return this.reportService.exportReportData(type, format, period, shopId);
  }

  // ============================================
  // STOCK MOVEMENT METHODS
  // ============================================
  
  async getStockMovements(productId?: number, movementType?: string, shopId?: number): Promise<any[]> {
    const conditions: any[] = [];
    if (productId) conditions.push(eq(stockMovements.productId, productId));
    if (movementType) conditions.push(eq(stockMovements.movementType, movementType as any));
    if (shopId) conditions.push(eq(stockMovements.shopId, shopId));

    const query = db
      .select({
        id: stockMovements.id,
        productId: stockMovements.productId,
        batchId: stockMovements.batchId,
        batchNumber: inventoryBatches.batchNumber,
        movementType: stockMovements.movementType,
        quantity: stockMovements.quantity,
        unitCost: stockMovements.unitCost,
        totalValue: stockMovements.totalValue,
        referenceNumber: stockMovements.referenceNumber,
        referenceType: stockMovements.referenceType,
        reason: stockMovements.reason,
        notes: stockMovements.notes,
        createdBy: stockMovements.createdBy,
        createdAt: stockMovements.createdAt,
        productName: products.name,
        productUnit: products.unit,
        createdByName: sql<string>`trim(coalesce(${users.firstName}, '') || ' ' || coalesce(${users.lastName}, ''))`,
      })
      .from(stockMovements)
      .leftJoin(products, eq(stockMovements.productId, products.id))
      .leftJoin(inventoryBatches, eq(stockMovements.batchId, inventoryBatches.id))
      .leftJoin(users, eq(stockMovements.createdBy, users.id));

    if (conditions.length > 0) {
      return query.where(and(...conditions)).orderBy(desc(stockMovements.createdAt));
    }
    return query.orderBy(desc(stockMovements.createdAt));
  }

  async createStockMovement(data: InsertStockMovement): Promise<any> {
    return this.transactionManager.execute(async (tx) => {
      const qty = Number(scaled(data.quantity))/100;
      const cost = Number(scaled(data.unitCost))/100;
      const shopId = data.shopId ?? null;
      const preferredBatchId = data.batchId ?? null;

      if (!qty || qty <= 0) throw new Error("Quantity must be greater than 0");
      if (!Number.isFinite(cost) || cost < 0) throw new Error("Unit cost must be 0 or greater");

      const [product] = await tx.select().from(products).where(eq(products.id,data.productId)).for("update");
      if (!product) throw new Error("Product not found");

      if (!shopId || product.shopId !== shopId) {
        throw new Error("Product does not belong to the selected shop");
      }

      let movementBatchId: number | null = preferredBatchId;
      let movementUnitCost = cost;

      if(data.movementType === "transfer") throw Error("Use the dedicated branch transfer workflow");
      if (["out", "damage"].includes(data.movementType)) {
        const currentStock = await this.getProductStock(data.productId, shopId ?? undefined);
        if (currentStock < qty) {
          throw new Error(`Insufficient stock for ${product.name}. Available: ${currentStock.toFixed(2)}, Requested: ${qty.toFixed(2)}`);
        }
        const deduction = await deductInventoryBatchesFIFO(tx, data.productId, qty, preferredBatchId, shopId);
        const allocations = deduction.allocations;
        const records: StockMovement[] = [];
        for(const allocation of allocations){
          const [movement]=await tx.insert(stockMovements).values({...data,batchId:allocation.batchId,quantity:allocation.quantity,unitCost:allocation.unitCost,totalValue:allocation.totalValue}).returning();
          records.push(movement);
        }
        return records[0];
      } else if (["in", "return", "adjustment"].includes(data.movementType)) {
        if (preferredBatchId) {
          const [batch] = await tx.select().from(inventoryBatches).where(eq(inventoryBatches.id, preferredBatchId)).for("update");
          if (!batch) throw new Error("Selected batch was not found");
          if (batch.productId !== data.productId) throw new Error("Selected batch does not belong to this product");
          if (batch.shopId !== shopId) throw new Error("Selected batch does not belong to the selected shop");

          // Purchase batches retain their posted cost and liability. Additions/adjustments use a new batch.
          if(data.movementType!=="return")throw Error("Create a separate stock batch for an addition or adjustment");
          if(scaled(batch.remainingQuantity)+scaled(data.quantity)>scaled(batch.quantity))throw Error("Return exceeds quantity previously removed from this batch");
          movementUnitCost = Number(batch.costPrice);
          await tx.update(inventoryBatches).set({remainingQuantity:fixed(scaled(batch.remainingQuantity)+scaled(data.quantity))}).where(eq(inventoryBatches.id, preferredBatchId));
        } else {
          const batchNumber = `MOV-${data.productId}-${Date.now()}`;
          const [createdBatch] = await tx.insert(inventoryBatches).values({
            productId: data.productId,
            supplierId: null,
            batchNumber,
            quantity: qty.toFixed(2),
            remainingQuantity: qty.toFixed(2),
            costPrice: movementUnitCost.toFixed(2),
            totalCost: fixed(lineAmount(String(qty),String(movementUnitCost))),
            amountPaid: fixed(lineAmount(String(qty),String(movementUnitCost))),
            remainingBalance: "0.00",
            paymentStatus: "paid",
            notes: data.reason || data.notes || `${data.movementType} stock movement`,
            createdBy: data.createdBy ?? null,
            shopId,
          } as any).returning();
          movementBatchId = createdBatch.id;
        }
      } else {
        throw new Error("Invalid stock movement type");
      }

      const [movement] = await tx.insert(stockMovements).values({
        ...data,
        batchId: movementBatchId,
        quantity: qty.toFixed(2),
        unitCost: movementUnitCost.toFixed(2),
        totalValue: fixed(lineAmount(String(qty),String(movementUnitCost))),
      }).returning();

      return movement;
    });
  }

  async getStockMovementsByDateRange(from: Date, to: Date, productId?: number, movementType?: string, shopId?: number): Promise<any[]> {
    const conditions: any[] = [gte(stockMovements.createdAt, from), lte(stockMovements.createdAt, to)];
    if (productId) conditions.push(eq(stockMovements.productId, productId));
    if (movementType) conditions.push(eq(stockMovements.movementType, movementType as any));
    if (shopId) conditions.push(eq(stockMovements.shopId, shopId));

    return db
      .select({
        id: stockMovements.id,
        productId: stockMovements.productId,
        batchId: stockMovements.batchId,
        batchNumber: inventoryBatches.batchNumber,
        movementType: stockMovements.movementType,
        quantity: stockMovements.quantity,
        unitCost: stockMovements.unitCost,
        totalValue: stockMovements.totalValue,
        referenceNumber: stockMovements.referenceNumber,
        referenceType: stockMovements.referenceType,
        reason: stockMovements.reason,
        notes: stockMovements.notes,
        createdBy: stockMovements.createdBy,
        createdAt: stockMovements.createdAt,
        productName: products.name,
        productUnit: products.unit,
        createdByName: sql<string>`trim(coalesce(${users.firstName}, '') || ' ' || coalesce(${users.lastName}, ''))`,
      })
      .from(stockMovements)
      .leftJoin(products, eq(stockMovements.productId, products.id))
      .leftJoin(inventoryBatches, eq(stockMovements.batchId, inventoryBatches.id))
      .leftJoin(users, eq(stockMovements.createdBy, users.id))
      .where(and(...conditions))
      .orderBy(desc(stockMovements.createdAt));
  }

  // ============================================
  // SUPPLIER PAYMENTS
  // ============================================
  
  async getSupplierPayments(supplierId?: number, shopId?: number): Promise<SupplierPayment[]> {
    const conditions: any[] = [];
    if (supplierId) conditions.push(eq(supplierPayments.supplierId, supplierId));
    if (shopId) conditions.push(eq(supplierPayments.shopId, shopId));
    if (conditions.length) {
      return db.select().from(supplierPayments)
        .where(and(...conditions))
        .orderBy(desc(supplierPayments.createdAt));
    }
    return db.select().from(supplierPayments).orderBy(desc(supplierPayments.createdAt));
  }

  async createSupplierPayment(data: InsertSupplierPayment): Promise<SupplierPayment> {
    return db.transaction(async tx=>{
      const amount=scaled(data.amount);
      if(amount<=0n||amount>MAX_AMOUNT_MINOR)throw Error("Invalid supplier payment amount");
      const [supplier]=await tx.select().from(suppliers).where(eq(suppliers.id,data.supplierId)).for("update");
      if(!supplier||!data.shopId||supplier.shopId!==data.shopId)throw Error("Supplier not found in branch");
      const balance=scaled(supplier.currentBalance||"0");
      if(amount>balance)throw Error("Payment exceeds supplier balance");
      // Without a selected batch allocate oldest outstanding purchase first. Never silently lose an overpayment.
      const batches=await tx.select().from(inventoryBatches).where(and(eq(inventoryBatches.supplierId,data.supplierId),eq(inventoryBatches.shopId,data.shopId),gt(inventoryBatches.remainingBalance,"0"),...(data.batchId?[eq(inventoryBatches.id,data.batchId)]:[]))).orderBy(asc(inventoryBatches.receivedDate),asc(inventoryBatches.id)).for("update");
      const available=batches.reduce((sum,b)=>sum+scaled(b.remainingBalance),0n);
      if(amount>available)throw Error("Payment exceeds outstanding purchase balances; reconcile legacy supplier records first");
      let left=amount;
      for(const batch of batches){
        if(left===0n)break;const due=scaled(batch.remainingBalance);const applied=left<due?left:due;
        const paid=scaled(batch.amountPaid);if(paid+due!==scaled(batch.totalCost))throw Error("Purchase balance mismatch; reconcile first");
        await tx.update(inventoryBatches).set({amountPaid:fixed(paid+applied),remainingBalance:fixed(due-applied),paymentStatus:due===applied?"paid":"partial"}).where(eq(inventoryBatches.id,batch.id));left-=applied;
      }
      const [payment]=await tx.insert(supplierPayments).values({...data,amount:fixed(amount)}).returning();
      await tx.update(suppliers).set({currentBalance:fixed(balance-amount),updatedAt:new Date()}).where(eq(suppliers.id,supplier.id));
      return payment;
    });
  }

  // ============================================
  // CREDITORS
  // ============================================
  
  async getCreditors(): Promise<Supplier[]> {
    return db.select().from(suppliers).where(gt(suppliers.currentBalance, "0")).orderBy(desc(suppliers.currentBalance));
  }

  async getTotalCreditorsBalance(): Promise<string> {
    const result = await db.select({
      total: sql<string>`COALESCE(SUM(${suppliers.currentBalance}), 0)`
    }).from(suppliers).where(gt(suppliers.currentBalance, "0"));
    return result[0]?.total || "0";
  }

  async getCreditorsDetailed(shopId?: number) {
    try {
      const creditorList = await db
        .select({
          id: suppliers.id,
          name: suppliers.name,
          contactPerson: suppliers.contactPerson,
          email: suppliers.email,
          phone: suppliers.phone,
          currentBalance: suppliers.currentBalance,
          shopId: suppliers.shopId,
        })
        .from(suppliers)
        .where(shopId ? and(sql`${suppliers.currentBalance}::decimal > 0`, eq(suppliers.shopId, shopId)) : sql`${suppliers.currentBalance}::decimal > 0`)
        .orderBy(sql`${suppliers.currentBalance}::decimal DESC`);

      return Promise.all(
        creditorList.map(async (supplier) => {
          const unpaidBatches = await db
            .select({ count: sql<number>`COUNT(*)` })
            .from(inventoryBatches)
            .where(and(eq(inventoryBatches.supplierId, supplier.id), sql`${inventoryBatches.remainingBalance}::decimal > 0`));

          const totalCreditSupplied = await db
            .select({ total: sql<string>`COALESCE(SUM(${inventoryBatches.totalCost}::decimal), 0)` })
            .from(inventoryBatches)
            .where(eq(inventoryBatches.supplierId, supplier.id));

          const totalPaid = await db
            .select({ total: sql<string>`COALESCE(SUM(${supplierPayments.amount}::decimal), 0)` })
            .from(supplierPayments)
            .where(eq(supplierPayments.supplierId, supplier.id));

          const lastPayment = await db
            .select()
            .from(supplierPayments)
            .where(eq(supplierPayments.supplierId, supplier.id))
            .orderBy(desc(supplierPayments.createdAt))
            .limit(1);

          return {
            ...supplier,
            unpaidBatches: parseInt(unpaidBatches[0]?.count?.toString() || "0"),
            totalCreditSupplied: totalCreditSupplied[0]?.total || "0",
            totalPaid: totalPaid[0]?.total || "0",
            lastPaymentDate: lastPayment[0]?.createdAt || null,
          };
        })
      );
    } catch (error) {
      console.error("Error in getCreditorsDetailed:", error);
      throw error;
    }
  }

  async getCreditorSummary(shopId?: number) {
    try {
      const creditorWhere = shopId ? and(sql`${suppliers.currentBalance}::decimal > 0`, eq(suppliers.shopId, shopId)) : sql`${suppliers.currentBalance}::decimal > 0`;
      const batchCreditWhere = shopId ? and(sql`${inventoryBatches.remainingBalance}::decimal > 0`, eq(inventoryBatches.shopId, shopId)) : sql`${inventoryBatches.remainingBalance}::decimal > 0`;
      const batchFullCreditWhere = shopId ? and(eq(inventoryBatches.paymentStatus, "credit"), eq(inventoryBatches.shopId, shopId)) : eq(inventoryBatches.paymentStatus, "credit");
      const totalBalanceResult = await db
        .select({ total: sql<string>`COALESCE(SUM(${suppliers.currentBalance}::decimal), 0)` })
        .from(suppliers)
        .where(creditorWhere);

      const creditorsCountResult = await db
        .select({ count: sql<number>`COUNT(*)` })
        .from(suppliers)
        .where(creditorWhere);

      const unpaidBatchCountResult = await db
        .select({ count: sql<number>`COUNT(*)` })
        .from(inventoryBatches)
        .where(batchCreditWhere);

      const fullCreditBatchCountResult = await db
        .select({ count: sql<number>`COUNT(*)` })
        .from(inventoryBatches)
        .where(batchFullCreditWhere);

      return {
        count: parseInt(creditorsCountResult[0]?.count?.toString() || "0"),
        totalBalance: totalBalanceResult[0]?.total || "0",
        unpaidBatchCount: parseInt(unpaidBatchCountResult[0]?.count?.toString() || "0"),
        fullCreditBatchCount: parseInt(fullCreditBatchCountResult[0]?.count?.toString() || "0"),
      };
    } catch (error) {
      console.error("Error in getCreditorSummary:", error);
      throw error;
    }
  }

  // ============================================
  // DEBTORS
  // ============================================
  
  async getDebtorsDetailed(shopId?: number) {
    try {
      const debtorList = await db
        .select({
          id: customers.id,
          name: customers.name,
          type: customers.type,
          contactPerson: customers.contactPerson,
          email: customers.email,
          phone: customers.phone,
          currentBalance: customers.currentBalance,
          creditLimit: customers.creditLimit,
          shopId: customers.shopId,
        })
        .from(customers)
        .where(shopId ? and(sql`${customers.currentBalance}::decimal > 0`, eq(customers.shopId, shopId)) : sql`${customers.currentBalance}::decimal > 0`)
        .orderBy(sql`${customers.currentBalance}::decimal DESC`);

      return Promise.all(
        debtorList.map(async (customer) => {
          const outstandingInvoices = await db
            .select({ count: sql<number>`COUNT(*)` })
            .from(sales)
            .where(and(activeSale,shopId ? and(eq(sales.customerId, customer.id), sql`${sales.balance}::decimal > 0`, eq(sales.shopId, shopId)) : and(eq(sales.customerId, customer.id), sql`${sales.balance}::decimal > 0`)));

          const totalSalesOnCredit = await db
            .select({ total: sql<string>`COALESCE(SUM(${sales.total}::decimal), 0)` })
            .from(sales)
            .where(and(activeSale,shopId ? and(eq(sales.customerId, customer.id), eq(sales.shopId, shopId)) : eq(sales.customerId, customer.id)));

          const totalPaid = await db
            .select({ total: sql<string>`COALESCE(SUM(${payments.amount}::decimal), 0)` })
            .from(payments)
            .where(shopId ? and(eq(payments.customerId, customer.id), eq(payments.shopId, shopId)) : eq(payments.customerId, customer.id));

          const lastSale = await db
            .select()
            .from(sales)
            .where(and(activeSale,shopId ? and(eq(sales.customerId, customer.id), eq(sales.shopId, shopId)) : eq(sales.customerId, customer.id)))
            .orderBy(desc(sales.createdAt))
            .limit(1);

          return {
            ...customer,
            outstandingInvoices: parseInt(outstandingInvoices[0]?.count?.toString() || "0"),
            totalSalesOnCredit: totalSalesOnCredit[0]?.total || "0",
            totalPaid: totalPaid[0]?.total || "0",
            lastSaleDate: lastSale[0]?.createdAt || null,
          };
        })
      );
    } catch (error) {
      console.error("Error in getDebtorsDetailed:", error);
      throw error;
    }
  }

  async getDebtorSummary(shopId?: number) {
    try {
      const debtorWhere = shopId ? and(sql`${customers.currentBalance}::decimal > 0`, eq(customers.shopId, shopId)) : sql`${customers.currentBalance}::decimal > 0`;
      const openInvoiceWhere = shopId ? and(sql`${sales.balance}::decimal > 0`, eq(sales.shopId, shopId)) : sql`${sales.balance}::decimal > 0`;
      const partialInvoiceWhere = shopId ? and(eq(sales.paymentStatus, "partial"), eq(sales.shopId, shopId)) : eq(sales.paymentStatus, "partial");
      const totalBalanceResult = await db
        .select({ total: sql<string>`COALESCE(SUM(${customers.currentBalance}::decimal), 0)` })
        .from(customers)
        .where(debtorWhere);

      const debtorsCountResult = await db
        .select({ count: sql<number>`COUNT(*)` })
        .from(customers)
        .where(debtorWhere);

      const openInvoicesResult = await db
        .select({ count: sql<number>`COUNT(*)` })
        .from(sales)
        .where(and(activeSale,openInvoiceWhere));

      const partialInvoicesResult = await db
        .select({ count: sql<number>`COUNT(*)` })
        .from(sales)
        .where(and(activeSale,partialInvoiceWhere));

      return {
        count: parseInt(debtorsCountResult[0]?.count?.toString() || "0"),
        totalBalance: totalBalanceResult[0]?.total || "0",
        openInvoices: parseInt(openInvoicesResult[0]?.count?.toString() || "0"),
        partialInvoices: parseInt(partialInvoicesResult[0]?.count?.toString() || "0"),
      };
    } catch (error) {
      console.error("Error in getDebtorSummary:", error);
      throw error;
    }
  }

  async getCustomerOutstandingSales(customerId: number) {
    return db
      .select({
        id: sales.id,
        invoiceNumber: sales.invoiceNumber,
        customerId: sales.customerId,
        total: sales.total,
        amountPaid: sales.amountPaid,
        balance: sales.balance,
        paymentStatus: sales.paymentStatus,
        notes: sales.notes,
        createdAt: sales.createdAt,
        updatedAt: sales.updatedAt,
      })
      .from(sales)
      .where(and(activeSale,eq(sales.customerId, customerId), sql`${sales.balance}::decimal > 0`))
      .orderBy(desc(sales.createdAt));
  }

  async getCustomerPayments(customerId?: number, shopId?: number) {
    const query = db
      .select({
        id: payments.id,
        saleId: payments.saleId,
        customerId: payments.customerId,
        amount: payments.amount,
        paymentMethod: payments.paymentMethod,
        referenceNumber: payments.referenceNumber,
        notes: payments.notes,
        receivedBy: payments.receivedBy,
        createdAt: payments.createdAt,
        customerName: customers.name,
        invoiceNumber: sales.invoiceNumber,
      })
      .from(payments)
      .leftJoin(customers, eq(payments.customerId, customers.id))
      .leftJoin(sales, eq(payments.saleId, sales.id));

    const conditions: any[] = [];
    if (customerId) conditions.push(eq(payments.customerId, customerId));
    if (shopId) conditions.push(eq(payments.shopId, shopId));
    if (conditions.length) return query.where(and(...conditions)).orderBy(desc(payments.createdAt));
    return query.orderBy(desc(payments.createdAt));
  }

  // ============================================
  // MANUAL DEBTS
  // ============================================
  
  async createManualDebt(data: any) {
    return this.transactionManager.execute(async (tx) => {
      const normalizedData = {
        ...data,
        amount: data.amount != null ? String(data.amount) : "0",
        dueDate: data.dueDate ? new Date(data.dueDate) : null,
      };

      const parsed = insertManualDebtSchema.parse(normalizedData);
      const amount = debtAmount(parsed.amount);
      if (parsed.customerId != null) {
        const [customer] = await tx.select().from(customers).where(eq(customers.id,parsed.customerId)).for("update");
        if (!customer?.isActive || customer.isDefault || (customer.shopId && customer.shopId!==parsed.shopId))
          throw Error("Select an active customer in this branch");
        if (exceedsCreditLimit(customer.currentBalance||"0", customer.creditLimit||"0", scaled(amount)))
          throw Error("Customer credit limit exceeded");
      }

      const [created] = await tx.insert(manualDebts).values({
        ...parsed,
        amount,
        amountPaid: "0.00",
        balance: amount,
        isActive: true,
        status: "unpaid",
        updatedAt: new Date(),
      }).returning();

      if (created.customerId) {
        await tx.update(customers)
          .set({
            currentBalance: sql`COALESCE(${customers.currentBalance}, 0) + ${amount}::decimal`,
            updatedAt: new Date(),
          })
          .where(eq(customers.id, created.customerId));
      }

      return created;
    });
  }

  async getManualDebts(shopId?: number) {
    const baseQuery = db
      .select({
        id: manualDebts.id,
        customerId: manualDebts.customerId,
        debtorName: manualDebts.debtorName,
        debtType: manualDebts.debtType,
        amount: manualDebts.amount,
        amountPaid: manualDebts.amountPaid,
        balance: manualDebts.balance,
        description: manualDebts.description,
        referenceNumber: manualDebts.referenceNumber,
        dueDate: manualDebts.dueDate,
        status: manualDebts.status,
        isActive: manualDebts.isActive,
        createdBy: manualDebts.createdBy,
        shopId: manualDebts.shopId,
        createdAt: manualDebts.createdAt,
        updatedAt: manualDebts.updatedAt,
        customerName: customers.name,
        customerPhone: customers.phone,
      })
      .from(manualDebts)
      .leftJoin(customers, eq(manualDebts.customerId, customers.id));
    return shopId
      ? baseQuery.where(eq(manualDebts.shopId, shopId)).orderBy(desc(manualDebts.createdAt))
      : baseQuery.orderBy(desc(manualDebts.createdAt));
  }

  async getManualDebtById(id: number) {
    const rows = await db
      .select({
        shopId: manualDebts.shopId,
        id: manualDebts.id,
        customerId: manualDebts.customerId,
        debtorName: manualDebts.debtorName,
        debtType: manualDebts.debtType,
        amount: manualDebts.amount,
        amountPaid: manualDebts.amountPaid,
        balance: manualDebts.balance,
        description: manualDebts.description,
        referenceNumber: manualDebts.referenceNumber,
        dueDate: manualDebts.dueDate,
        status: manualDebts.status,
        isActive: manualDebts.isActive,
        createdBy: manualDebts.createdBy,
        createdAt: manualDebts.createdAt,
        updatedAt: manualDebts.updatedAt,
        customerName: customers.name,
        customerPhone: customers.phone,
      })
      .from(manualDebts)
      .leftJoin(customers, eq(manualDebts.customerId, customers.id))
      .where(eq(manualDebts.id, id))
      .limit(1);

    return rows[0];
  }

  async getManualDebtPayments(manualDebtId?: number, shopId?: number) {
    const baseQuery = db
      .select({
        id: manualDebtPayments.id,
        manualDebtId: manualDebtPayments.manualDebtId,
        customerId: manualDebtPayments.customerId,
        amount: manualDebtPayments.amount,
        paymentMethod: manualDebtPayments.paymentMethod,
        referenceNumber: manualDebtPayments.referenceNumber,
        notes: manualDebtPayments.notes,
        receivedBy: manualDebtPayments.receivedBy,
        shopId: manualDebtPayments.shopId,
        createdAt: manualDebtPayments.createdAt,
        customerName: customers.name,
        debtorName: manualDebts.debtorName,
        debtType: manualDebts.debtType,
      })
      .from(manualDebtPayments)
      .leftJoin(customers, eq(manualDebtPayments.customerId, customers.id))
      .leftJoin(manualDebts, eq(manualDebtPayments.manualDebtId, manualDebts.id));

    const conditions: any[] = [];
    if (manualDebtId) conditions.push(eq(manualDebtPayments.manualDebtId, manualDebtId));
    if (shopId) conditions.push(eq(manualDebtPayments.shopId, shopId));
    if (conditions.length) return baseQuery.where(and(...conditions)).orderBy(desc(manualDebtPayments.createdAt));
    return baseQuery.orderBy(desc(manualDebtPayments.createdAt));
  }

  async createManualDebtPayment(data: any) {
    return this.transactionManager.execute(async (tx) => {
      const normalizedData = {
        ...data,
        amount: data.amount != null ? String(data.amount) : "0",
      };

      const parsed = insertManualDebtPaymentSchema.parse(normalizedData);
      const amount = debtAmount(parsed.amount);
      if (!parsed.paymentMethod || !["cash","mobile_money","bank_transfer","cheque"].includes(parsed.paymentMethod))
        throw Error("Invalid payment method");
      if (parsed.paymentMethod!=="cash" && !parsed.referenceNumber?.trim())
        throw Error("Verified payment reference required");
      // Serialize collections against the same row and check the amount seen
      // when the cashier opened the dialog, even for a partial payment.
      const [debt] = await tx.select().from(manualDebts)
        .where(eq(manualDebts.id,parsed.manualDebtId)).for("update");
      if (!debt?.isActive || debt.shopId!==parsed.shopId) throw Error("Manual debt record not found");
      const totals = applyDebtPayment(debt, amount, String(data.expectedBalance ?? ""));

      const [payment] = await tx.insert(manualDebtPayments).values({
        ...parsed, amount, customerId:debt.customerId, shopId:debt.shopId,
      }).returning();
      await tx.update(manualDebts).set({...totals, updatedAt:new Date()})
        .where(eq(manualDebts.id,debt.id));
      if (debt.customerId) {
        await tx.update(customers).set({
          currentBalance: sql`COALESCE(${customers.currentBalance}, 0) - ${amount}::decimal`,
          updatedAt:new Date(),
        }).where(eq(customers.id,debt.customerId));
      }

      return payment;
    });
  }

  // ============================================
  // SETTLEMENT METHODS (Delegated to SettlementService)
  // ============================================
  
  async addSettlementNotes(userId: number, fromDate: string, toDate: string, notes: string, shopId?: number): Promise<void> {
    return this.settlementService.addSettlementNotes(userId, fromDate, toDate, notes, shopId);
  }

  async getSettlementNotes(userId: number, fromDate: string, toDate: string, shopId?: number): Promise<string> {
    return this.settlementService.getSettlementNotes(userId, fromDate, toDate, shopId);
  }

  async getUserSettlementSummary(userId?: number, fromDate?: Date, toDate?: Date, shopId?: number): Promise<any> {
    return this.settlementService.getUserSettlementSummary(userId, fromDate, toDate, shopId);
  }

  async getSettlementDetails(userId?: number, fromDate?: Date, toDate?: Date, shopId?: number): Promise<any[]> {
    return this.settlementService.getSettlementDetails(userId, fromDate, toDate, shopId);
  }

  async getSettlementExportData(userId?: number, fromDate?: Date, toDate?: Date, shopId?: number): Promise<any> {
    return this.settlementService.getSettlementExportData(userId, fromDate, toDate, shopId);
  }

  async reconcileSettlement(userId?: number, fromDate?: Date, toDate?: Date, shopId?: number): Promise<any> {
    return this.settlementService.reconcileSettlement(userId, fromDate, toDate, shopId);
  }

  async bulkApproveExpenses(expenseIds: number[], approvedBy: number): Promise<number> {
    return this.settlementService.bulkApproveExpenses(expenseIds, approvedBy);
  }

  async getSettlementReconciliationSummary(userId?: number, fromDate?: Date, toDate?: Date, shopId?: number): Promise<any> {
    return this.settlementService.getSettlementReconciliationSummary(userId, fromDate, toDate, shopId);
  }

  async getAdvancedSettlementSummary(userId?: number, fromDate?: Date, toDate?: Date, settlementType: "daily" | "weekly" | "monthly" = "daily", openingFloat: number = 0, shopId?: number): Promise<any> {
    return this.settlementService.getAdvancedSettlementSummary(userId, fromDate, toDate, settlementType, openingFloat, shopId);
  }

  async createAdvancedSettlement(data: InsertCashSettlement): Promise<CashSettlement> {
    return this.settlementService.createAdvancedSettlement(data);
  }

  async updateAdvancedSettlementStatus(id: number, status: 'approved' | 'rejected' | 'adjusted', approvedBy: number, approvalNotes?: string): Promise<CashSettlement | undefined> {
    return this.settlementService.updateAdvancedSettlementStatus(id, status, approvedBy, approvalNotes);
  }

  async getAdvancedSettlements(userId?: number, shopId?: number): Promise<CashSettlement[]> {
    return this.settlementService.getAdvancedSettlements(userId, shopId);
  }

  async getAdvancedSettlementById(id: number): Promise<CashSettlement | undefined> {
    return this.settlementService.getAdvancedSettlementById(id);
  }

  // ============================================
  // SETTLEMENT HISTORY
  // ============================================
  
  async getSettlementHistory(): Promise<SettlementHistory[]> {
    return db.select().from(settlementHistory).orderBy(desc(settlementHistory.settlementDate));
  }

  async getSettlementHistoryById(id: number): Promise<SettlementHistory | undefined> {
    const [settlement] = await db.select().from(settlementHistory).where(eq(settlementHistory.id, id));
    return settlement;
  }

  async createSettlementHistory(data: InsertSettlementHistory): Promise<SettlementHistory> {
    const [settlement] = await db.insert(settlementHistory).values(data).returning();
    return settlement;
  }

  async getSettlementHistoryByUser(userId: number): Promise<SettlementHistory[]> {
    return db.select().from(settlementHistory).where(eq(settlementHistory.userId, userId)).orderBy(desc(settlementHistory.settlementDate));
  }

  // ============================================
  // INVENTORY BATCH PAYMENTS
  // ============================================
  
  async updateInventoryBatchPayment(batchId: number, amountPaid: string, paymentStatus: "paid" | "credit" | "partial"): Promise<InventoryBatch | undefined> {
    const [updated] = await db.update(inventoryBatches)
      .set({ amountPaid, paymentStatus })
      .where(eq(inventoryBatches.id, batchId))
      .returning();
    return updated;
  }

  // ============================================
  // PRIVATE HELPER METHODS
  // ============================================
  
  private parseNotificationData(data: any): any {
    if (typeof data === "string" && data) {
      try {
        return JSON.parse(data);
      } catch {
        return data;
      }
    }
    return data || null;
  }

  private stringifyNotificationData(data: any): string | null {
    if (typeof data === "string") return data;
    return data ? JSON.stringify(data) : null;
  }
}

export const storage = new DatabaseStorage();