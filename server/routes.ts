import { parsePolicy, policyKey, defaultPolicy } from "@shared/correction-window";
import { productDirectory, publicOrigin, productionIssues, usableSecret } from "./services/deployment";
import { receiptStyle, saleDocumentTitle } from "@shared/receipt-content";
import { whatsappNumber } from "@shared/receipt-sharing";
import { brandImage, brandManifest, brandVersion, isBrandImage } from "./services/brand-icons";
import { cleanLogo, logoData, receiptFormat } from "./services/receipt-brand";
import { posterPage, posterSvg, publicShopUrl } from "./services/shop-poster";
import { renderShopPosterPng } from "./services/receiptRenderer";
import { calendarDate, cashAmount, cashDifference, settlementMatches } from "@shared/reporting";
import express, { type Express, type Request, type Response, type NextFunction } from "express";
import { createServer, type Server } from "http";
import session from "express-session";
import pgSession from "connect-pg-simple";
import pg from "pg";
import { storage, linkedOrderInvoice, DuplicateCustomerPhone, findOrCreateCustomer } from "./storage";
import { db } from "./db";
import bcrypt from "bcrypt";
import { authenticator } from "otplib";
import QRCode from "qrcode";
import crypto from "crypto";
import { z } from "zod";
import { sql, eq, and, gt, gte, lte, desc, asc, inArray } from "drizzle-orm";
import {
  type InsertSaleItem, type InsertOrderItem, productCategoryEnum, insertCustomerSchema, insertSupplierSchema,
  insertPaymentSchema, insertNotificationSchema, reservedInventory,
  insertExpenseSchema, insertFollowUpSchema, insertAppointmentSchema,
  insertCustomPageSchema, loginSchema,
  inventoryBatches, orderItems, shops, users, sales, saleItems as receiptLines, payments, expenses, orders, supplierPayments, cashSettlements, customers, products, productSalesMethods, settings, stockMovements
} from "@shared/schema";
import fs from "fs";
import { replayChange, exceedsCreditLimit, revisedSaleAmounts, saleAmounts, saleLineSignature, type PaymentMethod } from "@shared/sale-finance";
import { parseOrderScan, orderScheduledDate } from "@shared/order-checkout";
import { fixed, scaled, lineAmount, stockAmount, MAX_AMOUNT_MINOR } from "@shared/guest-order";
import { MAX_IMAGE_BYTES, imageExtension, validImage, isPublicImageName, storeProductImage } from "./services/product-image";
import path from "path";
import { generateReportPDF } from "./services/pdfGenerator";
import { caption, csvTables, reportTables, settlementTables } from "./services/report-export";
import { receiptMessage, type ReceiptData } from "./services/receipt-layout";
import { generateReceiptImage, generateReceiptPDF, missingReceiptPage, renderReceiptHTML } from "./services/receiptRenderer";
import { sendWhatsAppReceipt } from "./services/whatsapp";
import { resolveMethodFactorFromProduct } from "@shared/unit-config";
import { isAdminLikeRole, isBackDeskRole, isDeveloperRole, canRoleAssignTarget, canUserManageTarget, filterVisibleUsersForRole, getBackDeskAccessibleModules } from "./backdesk";
import { registerBackDeskConsoleRoutes } from "./backdesk-console";
import { inexactMethods } from "@shared/exact-units";
import { loginDelay, loginFailed, loginSucceeded } from "./services/login-guard";

declare module "express-session" {
  interface SessionData {
    userId: number;
    user?: {
      id: number;
      role: string;
    };
    pendingTwoFactor?: {
      expiresAt: number;
      failures?: number;
      userId: number;
      email: string;
    };
  }
}

function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.session.userId) {
    return res.status(401).json({ message: "Unauthorized" });
  }
  next();
}

async function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.session.userId) {
    return res.status(401).json({ message: "Unauthorized" });
  }
  const user = await storage.getUser(req.session.userId);
  if (!user?.isActive || !isAdminLikeRole(user.role)) {
    return res.status(403).json({ message: "Access denied. You do not have permission to open this area." });
  }
  next();
}


async function logActivity(userId: number | undefined, action: string, entityType: string, entityId?: number, details?: string, ipAddress?: string) {
  try {
    await storage.createActivityLog({
      userId: userId || null,
      action,
      entityType,
      entityId: entityId || null,
      details: details || null,
      ipAddress: ipAddress || null,
    });
  } catch (error) {
    console.error("Failed to log activity:", error);
  }
}


const PAGE_PERMISSION_PATHS = new Set([
  "/dashboard", "/products", "/inventory", "/warehouse", "/suppliers", "/customers",
  "/follow-ups", "/orders", "/sales", "/payments", "/expenses", "/settlements",
  "/creditors", "/debtors", "/reports", "/currency", "/appointments", "/notifications",
  "/help", "/profile", "/users", "/branches", "/page-permissions", "/activity-log",
  "/settings", "/custom-pages", "/backdesk-console", "/developer-studio"
]);

const EMPLOYEE_BLOCKED_PERMISSION_PATHS = new Set([
  "/suppliers", "/creditors", "/users", "/branches", "/page-permissions",
  "/activity-log", "/settings", "/custom-pages", "/backdesk-console", "/developer-studio"
]);

const ALWAYS_ALLOWED_PERMISSION_PATHS = new Set(["/dashboard", "/profile", "/help"]);

const ACTION_PERMISSION_KEYS = new Set([
  "sales.create", "sales.edit", "sales.undo",
  "payments.create", "payments.edit", "payments.undo",
  "orders.create", "orders.edit", "orders.convert", "orders.cancel",
  "stock.create_movement", "stock.adjust", "stock.undo",
  "products.edit", "suppliers.manage",
  "expenses.create", "expenses.edit", "expenses.delete", "expenses.approve",
  "settlements.create", "settlements.approve",
  "reports.export", "reports.finance",
  "system.audit",
]);

// Important: employee business actions are deny-by-default.
// Admin/Back Desk must explicitly grant each action from Page Permissions.
// This avoids the old problem where turning an action off in the UI could still allow
// the employee to perform the backend operation because it was treated as a default.
const DEFAULT_EMPLOYEE_ACTION_KEYS = new Set<string>();

// Migration 0021 installs action_permissions and its indexes. Ordinary requests
// must work with the application role, which does not own the schema.
function normalizeActionPermissionEntries(permissions: unknown): { actionKey: string; canAccess: boolean }[] {
  if (!Array.isArray(permissions)) {
    throw new Error("Action permissions must be an array");
  }

  const permissionSchema = z.object({
    actionKey: z.string().min(1),
    canAccess: z.boolean(),
  });

  const seen = new Map<string, boolean>();
  for (const permission of permissions) {
    const result = permissionSchema.safeParse(permission);
    if (!result.success) {
      throw new Error(`Invalid action permission entry: ${result.error.message}`);
    }
    const actionKey = result.data.actionKey.trim();
    if (!ACTION_PERMISSION_KEYS.has(actionKey)) {
      throw new Error(`Unknown action permission key: ${actionKey}`);
    }
    seen.set(actionKey, result.data.canAccess);
  }

  return Array.from(seen.entries()).map(([actionKey, canAccess]) => ({ actionKey, canAccess }));
}

async function requireActionPermission(req: Request, res: Response, actionKey: string): Promise<boolean> {
  const currentUser = await storage.getUser(req.session.userId!);
  if (!currentUser || !currentUser.isActive) {
    res.status(401).json({ message: "Unauthorized" });
    return false;
  }
  if (!ACTION_PERMISSION_KEYS.has(actionKey)) {
    res.status(500).json({ message: `Unknown server action permission '${actionKey}'.` });
    return false;
  }
  if (currentUser.role === "admin" || currentUser.role === "back_desk") return true;
  if (currentUser.role === "developer") {
    res.status(403).json({ message: "Developer accounts cannot perform business data actions." });
    return false;
  }

  const explicitAccess = await storage.getUserActionPermissionValue(currentUser.id, actionKey);
  const allowed = explicitAccess ?? DEFAULT_EMPLOYEE_ACTION_KEYS.has(actionKey);
  if (!allowed) {
    res.status(403).json({
      message: `Action denied. Ask Admin or Back Desk to grant '${actionKey}' access.`,
      code: "ACTION_PERMISSION_DENIED",
      actionKey,
    });
    return false;
  }
  return true;
}

const EMPLOYEE_DEFAULT_PAGE_ACCESS = new Map<string, boolean>([
  ["/dashboard", true], ["/products", true], ["/inventory", true], ["/warehouse", true],
  ["/suppliers", false], ["/customers", true], ["/follow-ups", true], ["/orders", true],
  ["/sales", true], ["/payments", true], ["/expenses", true], ["/settlements", true],
  ["/creditors", false], ["/debtors", true], ["/reports", true], ["/currency", true],
  ["/notifications", true], ["/help", true], ["/profile", true],
  ["/users", false], ["/branches", false], ["/page-permissions", false], ["/activity-log", false],
  ["/settings", false], ["/custom-pages", false], ["/backdesk-console", false], ["/developer-studio", false],
]);

async function requirePageAccessForApi(req: Request, res: Response, pagePath: string): Promise<boolean> {
  const currentUser = await storage.getUser(req.session.userId!);
  if (!currentUser || !currentUser.isActive) {
    res.status(401).json({ message: "Unauthorized" });
    return false;
  }

  if (currentUser.role === "back_desk") return true;
  if (currentUser.role === "admin") {
    const blockedForAdmin = pagePath === "/backdesk-console" || pagePath === "/developer-studio";
    if (!blockedForAdmin) return true;
  }
  if (currentUser.role === "developer") {
    res.status(403).json({ message: "Developer accounts cannot access business operation APIs.", code: "PAGE_PERMISSION_DENIED", pagePath });
    return false;
  }

  if (!isAdminLikeRole(currentUser.role) && !ALWAYS_ALLOWED_PERMISSION_PATHS.has(pagePath) && !await getActiveShopOrNull(currentUser.shopId ?? undefined)) {
    res.status(403).json({message:"No active branch assigned"}); return false;
  }
  if (ALWAYS_ALLOWED_PERMISSION_PATHS.has(pagePath)) return true;
  const permissions = await storage.getUserPagePermissions(currentUser.id);
  const explicit = permissions.find((permission) => permission.pagePath === pagePath)?.canAccess;
  const allowed = explicit ?? EMPLOYEE_DEFAULT_PAGE_ACCESS.get(pagePath) ?? false;
  if (!allowed) {
    res.status(403).json({
      message: `Page access denied. Ask Admin or Back Desk to grant '${pagePath}' page access.`,
      code: "PAGE_PERMISSION_DENIED",
      pagePath,
    });
    return false;
  }
  return true;
}

function requireApiPageAccess(pagePath: string) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (!(await requirePageAccessForApi(req, res, pagePath))) return;
    next();
  };
}

function normalizeReportPeriod(req: Request): string {
  const startDate = String(req.query.startDate || "").trim();
  const endDate = String(req.query.endDate || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(startDate) && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    return `range:${startDate}:${endDate}`;
  }
  return String(req.query.period || "this_month");
}

function normalizePagePermissionEntries(permissions: unknown): { pagePath: string; canAccess: boolean }[] {
  if (!Array.isArray(permissions)) {
    throw new Error("Permissions must be an array");
  }

  const permissionSchema = z.object({
    pagePath: z.string().min(1),
    canAccess: z.boolean(),
  });

  const seen = new Map<string, boolean>();
  for (const permission of permissions) {
    const result = permissionSchema.safeParse(permission);
    if (!result.success) {
      throw new Error(`Invalid permission entry: ${result.error.message}`);
    }

    const pagePath = result.data.pagePath.trim();
    if (!PAGE_PERMISSION_PATHS.has(pagePath)) {
      throw new Error(`Unknown page permission path: ${pagePath}`);
    }

    const safeCanAccess = ALWAYS_ALLOWED_PERMISSION_PATHS.has(pagePath) ? true : EMPLOYEE_BLOCKED_PERMISSION_PATHS.has(pagePath) ? false : result.data.canAccess;
    seen.set(pagePath, safeCanAccess);
  }

  return Array.from(seen.entries()).map(([pagePath, canAccess]) => ({ pagePath, canAccess }));
}

const unknownAccountHash = bcrypt.hashSync(crypto.randomBytes(16).toString("hex"), 10);

// PostgreSQL refuses to delete a row that other records still reference.
function hasHistory(error: unknown) {
  const e = error as { code?: string; cause?: { code?: string } };
  return e?.code === "23503" || e?.cause?.code === "23503";
}

function generateInvoiceNumber(): string {
  const date = new Date();
  const year = date.getFullYear().toString().slice(-2);
  const month = (date.getMonth() + 1).toString().padStart(2, "0");
  // Six digits, and the storage layer draws again if a number is already taken.
  return `INV-${year}${month}-${crypto.randomInt(1_000_000).toString().padStart(6, "0")}`;
}

// Backup codes open an account, so only their fingerprint is kept.
const hashBackupCode = (code: string) => crypto.createHash("sha256").update(code.trim().toUpperCase()).digest("hex");

// Helper function to remove sensitive fields from user objects
function sanitizeUser(user: any) {
  const { password, twoFactorSecret, twoFactorBackupCodes, ...sanitized } = user;
  return sanitized;
}

// Helper function to create notifications - ADDED THIS FUNCTION
async function createNotification(type: string, title: string, message: string, userId?: number, shopId?: number | null, data?: unknown) {
  try {
    await storage.createNotification({
      type: type as any,
      title,
      message,
      userId: userId || null,
      shopId: shopId ?? null,
      data: data ? JSON.stringify(data) : null,
    } as any);
  } catch (error) {
    console.error("Failed to create notification:", error);
  }
}

// Helper function get stock quantity from sales method
function getStockQuantityFromFactor(
  factor: number,
  saleQuantity: number
): number {
  if (!saleQuantity || saleQuantity <= 0) return 0;
  if (!factor || factor <= 0) return 0;
  return saleQuantity * factor;
}

function normalizeMethodLabel(method?: string): string {
  return (method || "unit").trim();
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeMoney(value: unknown): number {
  const parsed = Number.parseFloat(String(value ?? "0"));
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : 0;
}

function formatMoney(value: unknown): string {
  return safeMoney(value).toFixed(2);
}

function normalizeShopCode(value: string) {
  return String(value || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
}

async function getDefaultShopId(): Promise<number | null> {
  const existing = await db.select().from(shops).where(eq(shops.isDefault, true)).limit(1);
  if (existing[0]) return existing[0].id;

  const [created] = await db.insert(shops).values({
    name: "Boutique principale",
    code: "MAIN",
    location: "Sangalkam",
    isDefault: true,
    isActive: true,
    notes: "Automatically created default branch for old records.",
  }).returning();
  return created?.id ?? null;
}


async function getSettingValue(key: string, fallback: string): Promise<string> {
  const setting = await storage.getSetting(key);
  return setting?.value ?? fallback;
}

async function getBranchControlState(currentRole?: string | null) {
  await getDefaultShopId();
  const nonDefaultRows = await db.select({ id: shops.id }).from(shops).where(eq(shops.isDefault, false));
  const branchesCreated = nonDefaultRows.length;
  const rawEnabled = await getSettingValue("branch_management_enabled_for_admin", "false");
  const enabledByBackDesk = rawEnabled === "true";
  return {
    branchesCreated,
    enabledByBackDesk,
    enabledForAdmin: isBackDeskRole(currentRole) || (enabledByBackDesk && branchesCreated > 0),
  };
}

async function getAdminUserCreationLimit(): Promise<number> {
  const raw = await getSettingValue("admin_user_creation_limit", "5");
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return 5;
  return Math.max(0, Math.floor(parsed));
}

async function getAdminCanCreateAdmins(): Promise<boolean> {
  const raw = await getSettingValue("admin_can_create_admins", "false");
  return raw === "true";
}

async function getAdminAdminCreationLimit(): Promise<number> {
  const raw = await getSettingValue("admin_admin_creation_limit", "0");
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.floor(parsed));
}

async function countAdminAccountsCreatedByAdmin(adminId: number): Promise<number> {
  const result = await db.execute(sql`select count(*)::int as count from users where created_by = ${adminId} and role = 'admin'`);
  return Number((result as any).rows?.[0]?.count ?? 0);
}

async function countUsersCreatedByAdmin(adminId: number): Promise<number> {
  const result = await db.execute(sql`select count(*)::int as count from users where created_by = ${adminId} and role <> 'back_desk'`);
  return Number((result as any).rows?.[0]?.count ?? 0);
}

function parseRequestedShopId(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === "" || raw === "all") return undefined;
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

async function getActiveShopOrNull(shopId: number | undefined): Promise<number | undefined> {
  if (!shopId) return undefined;
  const [shop] = await db
    .select({ id: shops.id })
    .from(shops)
    .where(and(eq(shops.id, shopId), eq(shops.isActive, true)))
    .limit(1);
  return shop?.id;
}

async function resolveRequestedShopId(req: Request, currentUser: any): Promise<number | undefined> {
  const raw = (req.query.shopId ?? req.body?.shopId) as string | number | undefined;
  if (isAdminLikeRole(currentUser.role)) {
    const control = await getBranchControlState(currentUser.role);
    if (!control.enabledForAdmin) return undefined;
    return await getActiveShopOrNull(parseRequestedShopId(raw));
  }
  return await getActiveShopOrNull(currentUser.shopId ?? undefined);
}

// Writes always belong to a real active branch; never silently create orphan records.
async function resolveWriteShopId(req: Request, currentUser: any): Promise<number> {
  if (!currentUser?.isActive) throw Object.assign(new Error("Access denied"), {status:403});
  if (!isAdminLikeRole(currentUser.role)) {
    const assigned=await getActiveShopOrNull(currentUser.shopId ?? undefined);
    if(!assigned) throw Object.assign(new Error("No active branch assigned"),{status:403});
    return assigned;
  }
  const control=await getBranchControlState(currentUser.role);
  if (!control.enabledForAdmin) {
    const main=await getActiveShopOrNull((await getDefaultShopId())??undefined);
    if(!main) throw Object.assign(new Error("Default branch is not active"),{status:409});
    return main;
  }
  const raw=req.body?.shopId ?? req.query.shopId;
  if(raw!==undefined&&raw!==null&&raw!==''&&raw!=='all'){
    const chosen=await getActiveShopOrNull(parseRequestedShopId(raw as string|number));
    if(!chosen) throw Object.assign(new Error("Select an active branch"),{status:400});
    return chosen;
  }
  const active=await db.select({id:shops.id}).from(shops).where(eq(shops.isActive,true)).limit(2);
  if(active.length===1)return active[0].id;
  throw Object.assign(new Error("Choisissez une boutique active / Select an active branch"),{status:400});
}

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {

  const isProduction = process.env.NODE_ENV === "production";

  await storage.ensureDefaultCustomersExist();

  // Session secret with fallback only for development
  const sessionSecret = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
  if (!isProduction && !process.env.SESSION_SECRET) {
    console.warn("SESSION_SECRET is not set. Using an in-memory development secret; set SESSION_SECRET to keep sessions across restarts.");
  }

  // Validate and parse sameSite policy
  const validSameSiteValues = ["lax", "strict", "none"] as const;
  const rawSameSite = process.env.SESSION_SAMESITE || "lax";
  if (!validSameSiteValues.includes(rawSameSite as typeof validSameSiteValues[number])) {
    console.warn(`Invalid SESSION_SAMESITE value "${rawSameSite}", using "lax" as default`);
  }
  const sameSitePolicy: "lax" | "strict" | "none" = validSameSiteValues.includes(rawSameSite as typeof validSameSiteValues[number]) 
    ? (rawSameSite as "lax" | "strict" | "none") 
    : "lax";

  // PostgreSQL session store with dedicated pg.Pool (compatible with connect-pg-simple)
  const PgStore = pgSession(session);
  
  // Create a dedicated node-pg pool for session storage (separate from Neon serverless)
  const sessionPool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    max: 5,
    connectionTimeoutMillis:5000,
    options: "-c timezone=Africa/Dakar",
  });

  // Handle pool errors gracefully
  sessionPool.on("error", (err) => {
    console.error("Session store pool error", (err as NodeJS.ErrnoException).code || "unknown");
  });

  const trustProxy = process.env.TRUST_PROXY === "true";
  const cookieSecure = isProduction || process.env.COOKIE_SECURE === "true";
  const resolvedSameSitePolicy: "lax" | "strict" | "none" = !cookieSecure && sameSitePolicy === "none" ? "lax" : sameSitePolicy;

  if (trustProxy) {
    app.set("trust proxy", 1);
  }

  // Session middleware with PostgreSQL store.
  // COOKIE_SECURE controls HTTPS-only cookies so local server checks on http://127.0.0.1:5000 can still persist sessions.
  app.use(
    session({
      name: "diallo.sid",
      store: new PgStore({
        pool: sessionPool,
        tableName: "session",
        createTableIfMissing: !isProduction,
      }),
      secret: sessionSecret,
      resave: false,
      saveUninitialized: false,
      proxy: trustProxy,
      cookie: {
        secure: cookieSecure,
        httpOnly: true,
        maxAge: 24 * 60 * 60 * 1000,
        sameSite: resolvedSameSitePolicy,
      },
    })
  );

  // An existing session must not outlive a disabled account. Keep guest
  // traffic independent of a staff cookie and allow a fresh sign-in.
  app.use("/api", async (req,res,next)=>{
    const id=req.session.userId;
    if (!id || req.path.startsWith("/guest/") || ["/auth/logout","/auth/login"].includes(req.path)) return next();
    try {
      const [account]=await db.select({active:users.isActive}).from(users).where(eq(users.id,id));
      if (account?.active) return next();
      req.session.destroy(error=>{
        if(error) console.error("Session revocation failed");
        res.clearCookie("diallo.sid",{path:"/"});
        res.status(401).json({message:"Sign in again"});
      });
    } catch (error) {next(error);}
  });

  // A mistyped or closed branch must never silently widen the view to every branch.
  app.use("/api", async (req,res,next)=>{
    const raw=req.query.shopId;
    if (raw === undefined || raw === "" || raw === "all" || !req.session.userId) return next();
    if (!/^[1-9]\d{0,9}$/.test(String(raw)) || !await getActiveShopOrNull(parseRequestedShopId(raw)))
      return res.status(400).json({message:"Choisissez une boutique active / Select an active branch"});
    next();
  });
  // Identifiers in the address are PostgreSQL integers.
  for (const name of ["id","userId","customerId"]) app.param(name, (_req,res,next,value)=>{
    if (!/^[1-9]\d{0,9}$/.test(value) || Number(value) > 2147483647) return res.status(400).json({message:"Invalid identifier"});
    next();
  });

  async function saveSession(req: Request): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      req.session.save((err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  async function invalidateOtherSessionsForUser(userId: number, currentSessionId: string): Promise<void> {
    try {
      await sessionPool.query(
        `DELETE FROM "session"
         WHERE sid <> $1
           AND (
             (sess->>'userId')::int = $2
             OR (sess->'user'->>'id')::int = $2
           )`,
        [currentSessionId, userId],
      );
    } catch (error) {
      console.error("Failed to invalidate old user sessions:", error);
    }
  }

  // The owner decides on how many devices an account may stay signed in. One unless changed.
  const maxDevices = 5;
  async function deviceLimits() {
    const [all, each] = await Promise.all([storage.getSetting("session_limit"), storage.getSetting("session_limits")]);
    const valid = (value: unknown) => Number.isInteger(value) && Number(value) >= 1 && Number(value) <= maxDevices;
    let users: Record<string, number> = {};
    try { users = Object.fromEntries(Object.entries(JSON.parse(each?.value || "{}")).filter(([, limit]) => valid(limit))) as Record<string, number>; } catch { /* keep the general limit */ }
    return { all: valid(Number(all?.value)) ? Number(all!.value) : 1, users };
  }

  /** Signs out the oldest devices above the limit. The current one always stays. */
  async function keepAllowedSessions(userId: number, currentSessionId = ""): Promise<number> {
    const limits = await deviceLimits(), limit = limits.users[userId] ?? limits.all;
    await sessionPool.query(
      `DELETE FROM "session" WHERE sid IN (
         SELECT sid FROM "session" WHERE (sess->>'userId')::int = $1 ORDER BY (sid = $2) DESC, expire DESC OFFSET $3)`,
      [userId, currentSessionId, limit],
    );
    return limit;
  }

  async function activateSingleDeviceSession(req: Request, user: any, actionLabel = "logged in") {
    await new Promise<void>((resolve, reject) => {
      req.session.regenerate((err) => {
        if (err) reject(err);
        else resolve();
      });
    });

    req.session.userId = user.id;
    req.session.user = sanitizeUser(user);
    await saveSession(req);
    const limit = await keepAllowedSessions(user.id, req.sessionID);
    await storage.updateUser(user.id, { lastLogin: new Date() } as any);
    await logActivity(user.id, actionLabel, "auth", undefined, limit === 1 ? "Single-device session activated" : "Session opened on this device", req.ip);
    return limit;
  }

  // Auth Routes
  app.post("/api/auth/login", async (req, res) => {
    try {
      const result = loginSchema.safeParse(req.body);
      if (!result.success) {
        return res.status(400).json({ message: "Invalid credentials" });
      }

      const { email, password } = result.data;
      const address = req.ip || "unknown";
      const wait = loginDelay(email, address);
      if (wait > 0) {
        res.setHeader("Retry-After", String(Math.ceil(wait / 1000)));
        return res.status(429).json({ message: "Trop de tentatives. Réessayez dans quelques minutes. / Too many attempts. Try again in a few minutes." });
      }
      const user = await storage.getUserByEmail(email);

      // Compare against a dummy hash too, so the response time does not reveal which accounts exist.
      const passwordMatch = await bcrypt.compare(password, user?.password ?? unknownAccountHash);
      if (!user || !passwordMatch) {
        loginFailed(email, address);
        return res.status(401).json({ message: "Invalid email or password" });
      }

      if (!user.isActive) {
        return res.status(403).json({ message: "Account is disabled" });
      }
      loginSucceeded(email, address);

      // Check if 2FA is enabled
      if (user.twoFactorEnabled && user.twoFactorSecret) {
        // Do not carry an earlier user's privileges through a pending login.
        await new Promise<void>((resolve,reject)=>req.session.regenerate(error=>error?reject(error):resolve()));
        req.session.pendingTwoFactor = {
          expiresAt: Date.now()+5*60_000,
          userId: user.id,
          email: user.email,
        };
        return res.json({ 
          requiresTwoFactor: true,
          message: "Two-factor authentication required" 
        });
      }

      const devices = await activateSingleDeviceSession(req, user, "logged in");

      res.json({
        ...sanitizeUser(user),
        sessionPolicy: devices === 1 ? "single_device" : "several_devices",
        message: devices === 1 ? "Login successful. Any previous session for this account has been signed out." : "Login successful",
      });
    } catch (error) {
      console.error("Login error:", error);
      res.status(500).json({ message: "Login failed" });
    }
  });

  // Verify 2FA code during login
  app.post("/api/auth/verify-2fa", async (req, res) => {
    try {
      const code = String(req.body?.code ?? "").trim();

      if (!req.session.pendingTwoFactor?.expiresAt || Date.now() >= req.session.pendingTwoFactor.expiresAt) {
        delete req.session.pendingTwoFactor;
        return res.status(400).json({ message: "No pending two-factor authentication" });
      }

      const user = await storage.getUser(req.session.pendingTwoFactor.userId);
      if (!user?.isActive || !user.twoFactorEnabled || !user.twoFactorSecret) {
        delete req.session.pendingTwoFactor;
        return res.status(400).json({ message: "Invalid session" });
      }

      // Check if it's a TOTP code
      let isValid = authenticator.check(code, user.twoFactorSecret);

      // Check backup codes if TOTP failed
      if (!isValid && user.twoFactorBackupCodes) {
        const backupCodes = user.twoFactorBackupCodes;
        // Codes issued before this version were stored as written; they keep working until used.
        const codeIndex = backupCodes.findIndex(stored => stored === hashBackupCode(code) || stored === code.toUpperCase());
        if (codeIndex !== -1) {
          isValid = true;
          // Remove used backup code
          const updatedCodes = backupCodes.filter((_, i) => i !== codeIndex);
          await storage.updateUser(user.id, { twoFactorBackupCodes: updatedCodes } as any);
        }
      }

      if (!isValid) {
        // Five wrong codes send the visitor back to the password step.
        const pending = req.session.pendingTwoFactor;
        pending.failures = (pending.failures ?? 0) + 1;
        if (pending.failures >= 5) { delete req.session.pendingTwoFactor; loginFailed(user.email, req.ip || "unknown"); }
        return res.status(401).json({ message: "Invalid verification code" });
      }

      // Clear pending 2FA and activate a single-device session.
      delete req.session.pendingTwoFactor;
      const devices = await activateSingleDeviceSession(req, user, "logged in with 2FA");

      res.json({
        ...sanitizeUser(user),
        sessionPolicy: devices === 1 ? "single_device" : "several_devices",
        message: "Login successful. Any previous session for this account has been signed out.",
      });
    } catch (error) {
      console.error("2FA verify error:", error);
      res.status(500).json({ message: "Verification failed" });
    }
  });

  app.post("/api/auth/logout", (req, res) => {
    const userId = req.session.userId;
    req.session.destroy((err) => {
      if (err) {
        return res.status(500).json({ message: "Logout failed" });
      }
      if (userId) {
        logActivity(userId, "logged out", "auth", undefined, undefined, req.ip);
      }
      res.json({ message: "Logged out" });
    });
  });

  app.get("/api/auth/me", requireAuth, async (req, res) => {
    try {
      const user = await storage.getUser(req.session.userId!);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }
      res.json(sanitizeUser(user));
    } catch (error) {
      res.status(500).json({ message: "Failed to get user" });
    }
  });

  app.patch("/api/auth/profile", requireAuth, async (req, res) => {
    try {
      const current = await storage.getUser(req.session.userId!);
      // Staff identities are managed by an administrator, as on the profile page.
      if (!current || !isAdminLikeRole(current.role)) return res.status(403).json({ message: "Ask an administrator to change your details" });
      const parsed = z.object({
        firstName: z.string().trim().min(1).max(100), lastName: z.string().trim().min(1).max(100),
        email: z.string().trim().email().max(200), phone: z.string().trim().max(40).nullable().optional(),
      }).safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Invalid profile data" });
      const taken = await storage.getUserByEmail(parsed.data.email);
      if (taken && taken.id !== current.id) return res.status(400).json({ message: "Email already in use" });
      const user = await storage.updateUser(current.id, parsed.data);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }
      await logActivity(current.id, "updated profile", "user", current.id, undefined, req.ip);
      res.json(sanitizeUser(user));
    } catch (error) {
      res.status(500).json({ message: "Failed to update profile" });
    }
  });

  app.patch("/api/auth/password", requireAuth, async (req, res) => {
    try {
      const parsed = z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(8).max(72) }).safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Le nouveau mot de passe doit contenir au moins 8 caractères / Use at least 8 characters" });
      const { currentPassword, newPassword } = parsed.data;
      const user = await storage.getUser(req.session.userId!);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      const passwordMatch = await bcrypt.compare(currentPassword, user.password);
      if (!passwordMatch) {
        return res.status(400).json({ message: "Current password is incorrect" });
      }

      await storage.updateUser(user.id, { password: newPassword });
      await invalidateOtherSessionsForUser(user.id, req.sessionID);
      await logActivity(user.id, "changed password", "auth", undefined, undefined, req.ip);
      res.json({ message: "Password updated" });
    } catch (error) {
      res.status(500).json({ message: "Failed to update password" });
    }
  });

  // Two-Factor Authentication Setup
  app.post("/api/auth/2fa/setup", requireAuth, async (req, res) => {
    try {
      const user = await storage.getUser(req.session.userId!);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      if (user.twoFactorEnabled) {
        return res.status(400).json({ message: "Two-factor authentication is already enabled" });
      }

      // Generate secret
      const secret = authenticator.generateSecret();

      // Generate QR code URI
      const otpauth = authenticator.keyuri(user.email, "Diallo & Frères", secret);

      // Generate QR code as data URL
      const qrCodeUrl = await QRCode.toDataURL(otpauth);

      // Generate backup codes
      const backupCodes = Array.from({ length: 8 }, () => 
        crypto.randomBytes(4).toString("hex").toUpperCase()
      );

      // Temporarily store the secret (not enabled yet)
      await storage.updateUser(user.id, { 
        twoFactorSecret: secret,
        twoFactorBackupCodes: backupCodes.map(hashBackupCode),
      } as any);

      res.json({
        secret,
        qrCodeUrl,
        backupCodes,
      });
    } catch (error) {
      console.error("2FA setup error:", error);
      res.status(500).json({ message: "Failed to setup two-factor authentication" });
    }
  });

  // Verify and enable 2FA
  app.post("/api/auth/2fa/verify", requireAuth, async (req, res) => {
    try {
      const { code } = req.body;
      const user = await storage.getUser(req.session.userId!);

      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      if (!user.twoFactorSecret) {
        return res.status(400).json({ message: "Two-factor authentication setup not started" });
      }

      if (user.twoFactorEnabled) {
        return res.status(400).json({ message: "Two-factor authentication is already enabled" });
      }

      // Verify the code
      const isValid = authenticator.check(String(code ?? ""), user.twoFactorSecret);
      if (!isValid) {
        return res.status(400).json({ message: "Invalid verification code" });
      }

      // Enable 2FA
      await storage.updateUser(user.id, { twoFactorEnabled: true } as any);
      await logActivity(user.id, "enabled two-factor authentication", "auth", undefined, undefined, req.ip);

      res.json({ message: "Two-factor authentication enabled successfully" });
    } catch (error) {
      console.error("2FA verify error:", error);
      res.status(500).json({ message: "Failed to verify code" });
    }
  });

  // Disable 2FA
  app.post("/api/auth/2fa/disable", requireAuth, async (req, res) => {
    try {
      const { password, code } = req.body;
      const user = await storage.getUser(req.session.userId!);

      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      if (!user.twoFactorEnabled) {
        return res.status(400).json({ message: "Two-factor authentication is not enabled" });
      }

      // Verify password
      const passwordMatch = await bcrypt.compare(String(password ?? ""), user.password);
      if (!passwordMatch) {
        return res.status(400).json({ message: "Password is incorrect" });
      }

      // Verify 2FA code
      if (user.twoFactorSecret) {
        const isValid = authenticator.check(String(code ?? ""), user.twoFactorSecret);
        if (!isValid) {
          return res.status(400).json({ message: "Invalid verification code" });
        }
      }

      // Disable 2FA
      await storage.updateUser(user.id, { 
        twoFactorEnabled: false,
        twoFactorSecret: null,
        twoFactorBackupCodes: null,
      } as any);
      await logActivity(user.id, "disabled two-factor authentication", "auth", undefined, undefined, req.ip);

      res.json({ message: "Two-factor authentication disabled successfully" });
    } catch (error) {
      console.error("2FA disable error:", error);
      res.status(500).json({ message: "Failed to disable two-factor authentication" });
    }
  });

  // Get 2FA status
  app.get("/api/auth/2fa/status", requireAuth, async (req, res) => {
    try {
      const user = await storage.getUser(req.session.userId!);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      res.json({
        enabled: user.twoFactorEnabled,
        hasBackupCodes: Boolean(user.twoFactorBackupCodes && user.twoFactorBackupCodes.length > 0),
        backupCodesRemaining: user.twoFactorBackupCodes?.length || 0,
      });
    } catch (error) {
      res.status(500).json({ message: "Failed to get 2FA status" });
    }
  });

  // Regenerate backup codes
  app.post("/api/auth/2fa/backup-codes", requireAuth, async (req, res) => {
    try {
      const { password } = req.body;
      const user = await storage.getUser(req.session.userId!);

      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      if (!user.twoFactorEnabled) {
        return res.status(400).json({ message: "Two-factor authentication is not enabled" });
      }

      // Verify password
      const passwordMatch = await bcrypt.compare(String(password ?? ""), user.password);
      if (!passwordMatch) {
        return res.status(400).json({ message: "Password is incorrect" });
      }

      // Generate new backup codes
      const backupCodes = Array.from({ length: 8 }, () => 
        crypto.randomBytes(4).toString("hex").toUpperCase()
      );

      await storage.updateUser(user.id, { twoFactorBackupCodes: backupCodes.map(hashBackupCode) } as any);
      await logActivity(user.id, "regenerated 2FA backup codes", "auth", undefined, undefined, req.ip);

      res.json({ backupCodes });
    } catch (error) {
      console.error("Backup codes error:", error);
      res.status(500).json({ message: "Failed to regenerate backup codes" });
    }
  });

  // Dashboard
  app.get("/api/dashboard/stats", requireAuth, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const shopScope = await resolveRequestedShopId(req, currentUser);
      if(!currentUser?.isActive)return res.status(403).json({message:"Access denied"});
      const admin=isAdminLikeRole(currentUser.role);
      if(!admin && !shopScope)return res.status(403).json({message:"No active branch assigned"});
      res.set("Cache-Control","private, no-store");
      const where=and(sql`${sales.cancelledAt} is null`,shopScope?eq(sales.shopId,shopScope):undefined,
        admin?undefined:eq(sales.createdBy,currentUser.id));
      // The business day is UTC in Dakar. Use a half-open date range at midnight.
      const day=sql`date_trunc('day', now() at time zone 'UTC')`;
      const totals=await db.select({
        date:sql<string>`to_char(${sales.createdAt},'YYYY-MM-DD')`,
        revenue:sql<string>`sum(${sales.total})`
      }).from(sales).where(and(where,sql`${sales.createdAt} >= ${day}-interval '29 days' and ${sales.createdAt}<${day}+interval '1 day'`))
        .groupBy(sql`to_char(${sales.createdAt},'YYYY-MM-DD')`);
      const dailyRevenue=Array.from({length:30},(_,i)=>{
        const date=new Date(Date.now()-(29-i)*86400000).toISOString().slice(0,10);
        return {date,revenue:totals.find(row=>row.date===date)?.revenue||"0"};
      });
      if(!admin){
        const [personal]=await db.select({totalRevenue:sql<string>`coalesce(sum(${sales.total}),0)`}).from(sales).where(where);
        return res.json({scope:"personal",totalRevenue:personal.totalRevenue,dailyRevenue});
      }
      const stats = await storage.getDashboardStats({ shopId: shopScope });
      res.json({...stats,scope:"business",dailyRevenue});
    } catch (error) {
      console.error("Dashboard stats error:", error);
      res.status(500).json({ message: "Failed to get dashboard stats" });
    }
  });


  // Shops / Branches - Back Desk owns branch setup. Admin only sees it after Back Desk enables it and creates branches.
  app.get("/api/shops", requireAdmin, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const control = await getBranchControlState(currentUser?.role);
      const rows = await db.select().from(shops).orderBy(desc(shops.isDefault), shops.name);
      if (!isBackDeskRole(currentUser?.role) && !control.enabledForAdmin) {
        return res.json(rows.filter((shop) => shop.isDefault));
      }
      res.json(rows);
    } catch (error) {
      console.error("Shops list error:", error);
      res.status(500).json({ message: "Failed to load shops/branches" });
    }
  });

  app.get("/api/shops/access-control", requireAdmin, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const control = await getBranchControlState(currentUser?.role);
      const adminLimit = await getAdminUserCreationLimit();
      const adminCreatedUsers = currentUser ? await countUsersCreatedByAdmin(currentUser.id) : 0;
      res.json({
        ...control,
        isBackDesk: isBackDeskRole(currentUser?.role),
        adminUserCreationLimit: adminLimit,
        adminCreatedUsers,
        adminRemainingUserSlots: isBackDeskRole(currentUser?.role) ? null : Math.max(0, adminLimit - adminCreatedUsers),
      });
    } catch (error) {
      console.error("Branch access control error:", error);
      res.status(500).json({ message: "Failed to load branch access control" });
    }
  });

  app.post("/api/shops", requireAdmin, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      if (!currentUser || !isBackDeskRole(currentUser.role)) {
        return res.status(403).json({ message: "Access denied. This account cannot create shops/branches." });
      }

      const name = String(req.body.name || "").trim();
      if (!name) return res.status(400).json({ message: "Branch name is required" });

      const code = normalizeShopCode(req.body.code || name);
      if (!code) return res.status(400).json({ message: "Branch code is required" });

      const openingFloat = Number(req.body.openingFloat || 0);
      if (!Number.isFinite(openingFloat) || openingFloat < 0) {
        return res.status(400).json({ message: "Opening float must be a valid positive amount" });
      }

      const [shop] = await db.insert(shops).values({
        name,
        code,
        location: String(req.body.location || "").trim() || null,
        phone: String(req.body.phone || "").trim() || null,
        managerName: String(req.body.managerName || "").trim() || null,
        openingFloat: String(openingFloat),
        isDefault: false,
        isActive: req.body.isActive !== false,
        notes: String(req.body.notes || "").trim() || null,
        createdBy: req.session.userId!,
      }).returning();

      await logActivity(req.session.userId!, "created branch", "shop", shop.id, `${shop.name} (${shop.code})`, req.ip);
      res.status(201).json(shop);
    } catch (error: any) {
      console.error("Create shop error:", error);
      if (error?.code === "23505") return res.status(400).json({ message: "Branch code already exists" });
      res.status(500).json({ message: "Failed to create branch" });
    }
  });

  app.patch("/api/shops/:id", requireAdmin, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      if (!currentUser || !isBackDeskRole(currentUser.role)) {
        return res.status(403).json({ message: "Access denied. This account cannot update shops/branches." });
      }

      const id = Number(req.params.id);
      if (!Number.isFinite(id)) return res.status(400).json({ message: "Invalid branch id" });

      const existing = await db.select().from(shops).where(eq(shops.id, id)).limit(1);
      if (!existing[0]) return res.status(404).json({ message: "Branch not found" });

      const updateData: any = { updatedAt: new Date() };
      if (req.body.name !== undefined) {
        const name = String(req.body.name || "").trim();
        if (!name) return res.status(400).json({ message: "Branch name is required" });
        updateData.name = name;
      }
      for (const field of ["location", "phone", "managerName", "notes"]) {
        if (req.body[field] !== undefined) updateData[field] = String(req.body[field] || "").trim() || null;
      }
      if (req.body.code !== undefined) {
        const code = normalizeShopCode(req.body.code);
        if (!code) return res.status(400).json({ message: "Branch code is required" });
        updateData.code = code;
      }
      if (req.body.openingFloat !== undefined) {
        const openingFloat = Number(req.body.openingFloat || 0);
        if (!Number.isFinite(openingFloat) || openingFloat < 0) {
          return res.status(400).json({ message: "Opening float must be a valid positive amount" });
        }
        updateData.openingFloat = String(openingFloat);
      }
      if (req.body.isActive !== undefined) {
        if (existing[0].isDefault && req.body.isActive === false) {
          return res.status(400).json({ message: "The default branch cannot be deactivated" });
        }
        updateData.isActive = !!req.body.isActive;
      }

      const [shop] = await db.update(shops).set(updateData).where(eq(shops.id, id)).returning();
      if (!shop) return res.status(404).json({ message: "Branch not found" });
      await logActivity(req.session.userId!, "updated branch", "shop", shop.id, shop.name, req.ip);
      res.json(shop);
    } catch (error: any) {
      console.error("Update shop error:", error);
      if (error?.code === "23505") return res.status(400).json({ message: "Branch code already exists" });
      res.status(500).json({ message: "Failed to update branch" });
    }
  });

  app.get("/api/shops/performance", requireAdmin, async (req, res) => {
    try {
      await getDefaultShopId();
      const from = req.query.from ? new Date(String(req.query.from)) : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      const to = req.query.to ? new Date(String(req.query.to)) : new Date();
      if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || from > to) return res.status(400).json({ message: "Invalid date range" });
      from.setHours(0, 0, 0, 0);
      to.setHours(23, 59, 59, 999);

      const result: any = await db.execute(sql`
        WITH sale_rollup AS (
          SELECT COALESCE(s.shop_id, u.shop_id) AS shop_id,
                 COUNT(s.id)::int AS sales_count,
                 COALESCE(SUM(s.total::decimal), 0) AS revenue,
                 COALESCE(SUM(s.amount_paid::decimal), 0) AS collected,
                 COALESCE(SUM(s.balance::decimal), 0) AS outstanding
          FROM sales s
          LEFT JOIN users u ON u.id = s.created_by
          WHERE s.cancelled_at IS NULL AND s.created_at BETWEEN ${from} AND ${to}
          GROUP BY COALESCE(s.shop_id, u.shop_id)
        ), cost_rollup AS (
          SELECT s.shop_id, COALESCE(SUM(m.total_value), 0) AS cost_of_goods
          FROM stock_movements m JOIN sales s ON s.invoice_number = m.reference_number
          WHERE m.reference_type = 'sale' AND m.movement_type = 'out'
            AND s.cancelled_at IS NULL AND s.created_at BETWEEN ${from} AND ${to}
          GROUP BY s.shop_id
        ), expense_rollup AS (
          SELECT COALESCE(e.shop_id, u.shop_id) AS shop_id,
                 COUNT(e.id)::int AS expense_count,
                 COALESCE(SUM(e.amount::decimal), 0) AS expenses
          FROM expenses e
          LEFT JOIN users u ON u.id = e.created_by
          WHERE e.is_approved AND e.expense_date BETWEEN ${from} AND ${to}
          GROUP BY COALESCE(e.shop_id, u.shop_id)
        ), order_rollup AS (
          SELECT COALESCE(o.shop_id, u.shop_id) AS shop_id,
                 COUNT(o.id)::int AS order_count,
                 COALESCE(SUM(o.total_amount::decimal), 0) AS order_value
          FROM orders o
          LEFT JOIN users u ON u.id = o.created_by
          WHERE o.status <> 'cancelled' AND o.created_at BETWEEN ${from} AND ${to}
          GROUP BY COALESCE(o.shop_id, u.shop_id)
        ), user_rollup AS (
          SELECT shop_id, COUNT(id)::int AS user_count
          FROM users
          WHERE is_active = true
          GROUP BY shop_id
        ), product_rollup AS (
          SELECT shop_id, COUNT(id)::int AS product_count
          FROM products
          GROUP BY shop_id
        ), customer_rollup AS (
          SELECT shop_id, COUNT(id)::int AS customer_count
          FROM customers
          GROUP BY shop_id
        ), supplier_rollup AS (
          SELECT shop_id, COUNT(id)::int AS supplier_count
          FROM suppliers
          GROUP BY shop_id
        ), notification_rollup AS (
          SELECT shop_id, COUNT(id)::int AS notification_count
          FROM notifications
          WHERE created_at BETWEEN ${from} AND ${to}
          GROUP BY shop_id
        ), inventory_rollup AS (
          SELECT COALESCE(ib.shop_id, p.shop_id) AS shop_id,
                 COALESCE(SUM(ib.remaining_quantity::decimal * ib.cost_price::decimal), 0) AS inventory_value
          FROM inventory_batches ib
          LEFT JOIN products p ON p.id = ib.product_id
          GROUP BY COALESCE(ib.shop_id, p.shop_id)
        )
        SELECT sh.id, sh.name, sh.code, sh.location, sh.phone, sh.manager_name AS "managerName", sh.opening_float AS "openingFloat", sh.is_default AS "isDefault", sh.is_active AS "isActive", sh.notes, sh.created_at AS "createdAt", sh.updated_at AS "updatedAt",
               COALESCE(sr.sales_count, 0) AS "salesCount",
               COALESCE(sr.revenue, 0) AS revenue,
               COALESCE(sr.collected, 0) AS collected,
               COALESCE(sr.outstanding, 0) AS outstanding,
               COALESCE(er.expense_count, 0) AS "expenseCount",
               COALESCE(er.expenses, 0) AS expenses,
               COALESCE(orx.order_count, 0) AS "orderCount",
               COALESCE(orx.order_value, 0) AS "orderValue",
               COALESCE(ur.user_count, 0) AS "userCount",
               COALESCE(pr.product_count, 0) AS "productCount",
               COALESCE(cr.customer_count, 0) AS "customerCount",
               COALESCE(supr.supplier_count, 0) AS "supplierCount",
               COALESCE(nr.notification_count, 0) AS "notificationCount",
               COALESCE(ir.inventory_value, 0) AS "inventoryValue",
               COALESCE(cg.cost_of_goods, 0) AS "costOfGoods",
               COALESCE(sr.revenue, 0) - COALESCE(cg.cost_of_goods, 0) - COALESCE(er.expenses, 0) AS profit
        FROM shops sh
        LEFT JOIN sale_rollup sr ON sr.shop_id = sh.id
        LEFT JOIN cost_rollup cg ON cg.shop_id = sh.id
        LEFT JOIN expense_rollup er ON er.shop_id = sh.id
        LEFT JOIN order_rollup orx ON orx.shop_id = sh.id
        LEFT JOIN user_rollup ur ON ur.shop_id = sh.id
        LEFT JOIN product_rollup pr ON pr.shop_id = sh.id
        LEFT JOIN customer_rollup cr ON cr.shop_id = sh.id
        LEFT JOIN supplier_rollup supr ON supr.shop_id = sh.id
        LEFT JOIN notification_rollup nr ON nr.shop_id = sh.id
        LEFT JOIN inventory_rollup ir ON ir.shop_id = sh.id
        ORDER BY profit DESC, sh.name ASC
      `);
      res.json({ from, to, branches: result.rows || result });
    } catch (error) {
      console.error("Branch performance error:", error);
      res.status(500).json({ message: "Failed to load branch performance" });
    }
  });

  // Server-side page permission protection for API modules.
  // UI hiding is not enough: employees must also be blocked if they call the API directly.
  app.use("/api/products", requireAuth, requireApiPageAccess("/products"));
  app.use("/api/inventory", requireAuth, requireApiPageAccess("/inventory"));
  app.use("/api/stock-movements", requireAuth, requireApiPageAccess("/warehouse"));
  app.use("/api/suppliers", requireAuth, requireApiPageAccess("/suppliers"));
  app.use("/api/customers", requireAuth, requireApiPageAccess("/customers"));
  app.use("/api/orders", requireAuth, requireApiPageAccess("/orders"));
  app.use("/api/sales", requireAuth, requireApiPageAccess("/sales"));
  app.use("/api/payments", requireAuth, requireApiPageAccess("/payments"));
  app.use("/api/expenses", requireAuth, requireApiPageAccess("/expenses"));
  app.use("/api/settlements", requireAuth, requireApiPageAccess("/settlements"));
  app.use("/api/reports", requireAuth, requireApiPageAccess("/reports"));

  // Do not let a missing assignment or mistyped branch widen a financial query.
  app.use(["/api/reports", "/api/settlements"], async (req, res, next) => {
    try {
      const actor = await storage.getUser(req.session.userId!);
      if (!actor?.isActive) return res.status(403).json({ message: "Access denied" });
      if (!isAdminLikeRole(actor.role) && !await getActiveShopOrNull(actor.shopId ?? undefined)) {
        return res.status(403).json({ message: "No active branch assigned" });
      }
      for (const source of [req.query, req.body ?? {}]) {
        for (const key of ["shopId", "userId"]) {
          const raw = source[key];
          if (raw == null || raw === "all") continue;
          if (!["number","string"].includes(typeof raw) || !/^[1-9]\d*$/.test(String(raw)) || Number(raw) > 2147483647) {
            return res.status(400).json({ message: "Invalid branch or staff selection" });
          }
          if (key === "shopId" && !await getActiveShopOrNull(Number(raw))) {
            return res.status(400).json({ message: "Select an active branch" });
          }
        }
      }
      const reports = req.baseUrl === "/api/reports";
      // The combined reports expose payment, revenue and inventory values.
      if (reports && !(await requireActionPermission(req, res, "reports.finance"))) return;
      const source = req.method === "GET" ? req.query : req.body ?? {};
      const from = reports ? source.startDate : source.from;
      const to = reports ? source.endDate : source.to;
      if (from !== undefined || to !== undefined) {
        if (!calendarDate(from) || !calendarDate(to) || from > to) {
          return res.status(400).json({ message: "Invalid date range" });
        }
      }
      if (reports && req.query.period !== undefined && !["today","this_week","this_month","last_month","this_year"].includes(String(req.query.period))) {
        return res.status(400).json({ message: "Invalid date range" });
      }
      next();
    } catch (error) { next(error); }
  });
  app.use("/api/follow-ups", requireAuth, requireApiPageAccess("/follow-ups"));
  app.use("/api/appointments", requireAuth, requireApiPageAccess("/appointments"));
  app.use("/api/settlement-history", requireAuth, requireApiPageAccess("/settlements"));
  app.use("/api/creditors", requireAuth, requireApiPageAccess("/creditors"));
  app.use("/api/debtors", requireAuth, requireApiPageAccess("/debtors"));
  app.use("/api/supplier-payments", requireAuth, requireApiPageAccess("/creditors"));
  app.use("/api/customer-payments", requireAuth, requireApiPageAccess("/debtors"));
  app.use("/api/manual-debts", requireAuth, requireApiPageAccess("/debtors"));
  app.use("/api/manual-debt-payments", requireAuth, requireApiPageAccess("/debtors"));

  const productMoney = z.string().regex(/^\d{1,8}(\.\d{1,2})?$/);
  const productQuantity = productMoney.refine(v => Number(v) > 0);
  const optionalText = z.string().nullable().optional();
  const editableProduct = z.object({
    category: z.enum(productCategoryEnum.enumValues),
    description: optionalText, variety: optionalText, origin: optionalText,
    subUnitName: optionalText, weightUnit: optionalText, imageUrl: optionalText,
    isActive: z.boolean().optional(),
    name: z.string().trim().min(1).max(250), sku: z.string().trim().min(1).max(100), barcode: z.string().trim().max(64).nullable().optional().transform(v => v === undefined ? undefined : v || null), unit: z.string().trim().min(1).max(80),
    retailPrice: productMoney, wholesalePrice: productMoney, costPrice: productMoney,
    subUnitsPerUnit: productQuantity.nullable().optional(), weightPerUnit: productQuantity.nullable().optional(), weightPerSubUnit: productQuantity.nullable().optional(),
    lowStockThreshold: z.number().int().min(0).max(2147483647).optional(),
  });
  const productMethodsSchema = z.array(z.object({ methodName: z.string().trim().min(1).max(80), factor: z.coerce.number().finite().min(0.000001).max(99999999), retailPrice: productMoney, wholesalePrice: productMoney, isDefault: z.boolean().optional() })).min(1).max(100).superRefine((methods, ctx) => {
    if (new Set(methods.map(m => m.methodName.toLowerCase())).size !== methods.length || methods.filter(m => m.isDefault).length > 1) ctx.addIssue({ code: 'custom', message: 'Duplicate methods or multiple default methods' });
  });
  const duplicateBarcode = { code: "DUPLICATE_BARCODE", message: "Ce code-barres est déjà utilisé par un autre article. / This barcode already belongs to another product." };
  const barcodeTaken = (error: any) => [error, error?.cause].some(e => e?.code === "23505" && /barcode/.test(e.constraint ?? ""));
  type UnitInput = Partial<z.infer<typeof editableProduct>>;
  function unitProblem(product: UnitInput, methods?: z.infer<typeof productMethodsSchema>) {
    const names = inexactMethods((methods ?? []).map(m => ({ methodName: m.methodName, factor: resolveMethodFactorFromProduct(product, m.methodName, m.factor) }))).map(m => m.methodName);
    if (!names.length) return null;
    return { code: "UNIT_NOT_EXACT", methods: names, message:
      `Unité impossible à déduire exactement du stock : ${names.join(", ")}. Gérez le stock dans la plus petite unité vendue (ex. pièce) et ajoutez la boîte avec un facteur de 12. / Cannot be deducted exactly from stock: ${names.join(", ")}. Count stock in the smallest unit sold (e.g. piece) and add the box with a factor of 12.` };
  }
  async function scopedProduct(req: Request, res: Response) {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) { res.status(400).json({ message: 'Invalid product ID' }); return; }
    const user = await storage.getUser(req.session.userId!);
    const product = await storage.getProduct(id);
    if (!user || !product || (!isAdminLikeRole(user.role) && (!user.shopId || user.shopId !== product.shopId))) {
      res.status(404).json({ message: 'Product not found' }); return;
    }
    return product;
  }
  // Products
  app.get("/api/products", requireAuth, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      if (!currentUser) return res.status(401).json({ message: "User not found" });
      const shopScope = await resolveRequestedShopId(req, currentUser);
      if (!isAdminLikeRole(currentUser.role) && !shopScope) return res.status(403).json({ message: "No active branch assigned" });
      const products = await storage.getAllProducts(shopScope);
      res.json(products);
    } catch (error) {
      res.status(500).json({ message: "Failed to get products" });
    }
  });

  app.get("/api/products/:id", requireAuth, async (req, res) => {
    try {
      const product = await scopedProduct(req, res);
      if (!product) return;
      const visibility=await storage.getSetting(`storefront_product_visible_${product.id}`);
      res.json({...product,publicVisible:visibility?.value!=="false"});
    } catch (error) {
      res.status(500).json({ message: "Failed to get product" });
    }
  });

  app.post("/api/products", requireAuth, async (req, res) => {
    try {
      if (!(await requireActionPermission(req, res, "products.edit"))) return;
      if(req.body.publicVisible!==undefined&&typeof req.body.publicVisible!=="boolean")return res.status(400).json({message:"Invalid public visibility"});
      const result = editableProduct.safeParse(req.body);
      const methods = productMethodsSchema.optional().safeParse(req.body.pricingMethods);
      if (!methods.success) return res.status(400).json({ message: "Invalid pricing methods", errors: methods.error.issues });
      if (!result.success) {
        return res.status(400).json({ message: "Invalid product data", errors: result.error.issues });
      }
      const problem = unitProblem(result.data, methods.data);
      if (problem) return res.status(400).json(problem);
      const currentUser = await storage.getUser(req.session.userId!);
      const product = await storage.createProduct({ ...result.data, createdBy: req.session.userId, shopId: await resolveWriteShopId(req, currentUser) } as any, methods.data, req.body.publicVisible);
      await logActivity(req.session.userId, "created", "product", product.id, product.name, req.ip);
      
      // Create notification for new product
      await createNotification(
        "system",
        "New Product Added",
        `New product added: ${product.name} (${product.sku})`,
        undefined,
        (product as any).shopId ?? null,
        { entity: "product", id: product.id }
      );
      
      res.status(201).json(product);
    } catch (error: any) {
      if (barcodeTaken(error)) return res.status(409).json(duplicateBarcode);
      if (error.code === "23505" || error.message === "DUPLICATE_PRODUCT_SKU") {
        return res.status(400).json({ message: "SKU already exists" });
      }
      res.status(error.status || 500).json({ message: error.status ? error.message : "Failed to create product" });
    }
  });

  app.patch("/api/products/:id", requireAuth, async (req, res) => {
    try {
      if (!(await requireActionPermission(req, res, "products.edit"))) return;
      const existing = await scopedProduct(req, res);
      if (!existing) return;
      if(req.body.publicVisible!==undefined&&typeof req.body.publicVisible!=="boolean")return res.status(400).json({message:"Invalid public visibility"});
      const result = editableProduct.partial().safeParse(req.body);
      const methods = productMethodsSchema.optional().safeParse(req.body.pricingMethods);
      if (!result.success || !methods.success) return res.status(400).json({ message: "Invalid product or pricing data", errors: [...(!result.success ? result.error.issues : []), ...(!methods.success ? methods.error.issues : [])] });
      const problem = unitProblem({ ...existing, ...result.data } as UnitInput, methods.data);
      if (problem) return res.status(400).json(problem);
      // 10 boxes must not silently become 10 pieces.
      if (result.data.unit !== undefined && result.data.unit.toLowerCase() !== existing.unit.toLowerCase() && req.body.confirmUnitChange !== true) {
        const inStock = await storage.getProductStock(existing.id);
        if (inStock > 0) return res.status(409).json({ code: "UNIT_CHANGE", message:
          `Il reste ${inStock} ${existing.unit} en stock. Changer l’unité ne convertit pas ce stock. / ${inStock} ${existing.unit} are still in stock. Changing the unit does not convert them.` });
      }
      const product = await storage.updateProduct(existing.id, result.data, methods.data, req.body.publicVisible);
      if (!product) {
        return res.status(404).json({ message: "Product not found" });
      }
      await logActivity(req.session.userId, "updated", "product", product.id, product.name, req.ip);
      res.json(product);
    } catch (error: any) {
      if (barcodeTaken(error)) return res.status(409).json(duplicateBarcode);
      if (error.code === "23505" || error.message === "DUPLICATE_PRODUCT_SKU") return res.status(409).json({ message: "SKU already exists" });
      console.error("Product update failed", error.code || error.name);
      res.status(500).json({ message: "Failed to update product" });
    }
  });

  app.delete("/api/products/:id", requireAuth, async (req, res) => {
    try {
      if (!(await requireActionPermission(req, res, "products.edit"))) return;
      const product = await scopedProduct(req, res);
      if (!product) return;
      await storage.updateProduct(product.id, { isActive: false });
      await logActivity(req.session.userId, "archived", "product", parseInt(req.params.id), undefined, req.ip);
      res.json({ message: "Product archived" });
    } catch (error) {
      res.status(500).json({ message: "Failed to delete product" });
    }
  });

  app.get("/api/products/:id/sales-methods", requireAuth, async (req, res) => {
  try {
    const product = await scopedProduct(req, res);
    if (!product) return;
    const methods = await storage.getProductSalesMethods(product.id);
    res.json(methods);
  } catch (error) {
    console.error("Get product sales methods error:", error);
    res.status(500).json({ message: "Failed to fetch product sales methods" });
  }
});

app.put("/api/products/:id/sales-methods", requireAuth, async (req, res) => {
  try {
    if (!(await requireActionPermission(req, res, "products.edit"))) return;
    const product = await scopedProduct(req, res);
    if (!product) return;
    const productId = product.id;
    const result = productMethodsSchema.safeParse(req.body.methods);
    if (!result.success) return res.status(400).json({ message: "Invalid pricing methods", errors: result.error.issues });
    const problem = unitProblem(product as UnitInput, result.data);
    if (problem) return res.status(400).json(problem);
    const saved = await storage.replaceProductSalesMethods(productId, result.data);

    await logActivity(
      req.session.userId,
      "updated",
      "product_sales_methods",
      productId,
      `Updated pricing methods for ${product.name}`,
      req.ip
    );

    res.json(saved);
  } catch (error) {
    console.error("Update product sales methods error:", error);
    const message = error instanceof Error ? error.message : "Failed to update product sales methods";
    res.status(500).json({ message });
  }
});

  // Inventory Batches
  app.get("/api/inventory/batches", requireAuth, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const shopScope = await resolveRequestedShopId(req, currentUser);
      const batches = await storage.getAllBatches(shopScope);
      res.json(batches);
    } catch (error) {
      res.status(500).json({ message: "Failed to get inventory" });
    }
  });

  app.post("/api/inventory/batches", requireAuth, async (req, res) => {
  try {
    if (!(await requireActionPermission(req, res, "stock.create_movement"))) return;
    const productId = parseInt(req.body.productId);
    const supplierId = req.body.supplierId ? parseInt(req.body.supplierId) : null;

    const quantity = parseFloat(req.body.quantity || "0");
    const remainingQuantity = quantity;
    const costPrice = parseFloat(req.body.costPrice || "0");

    let totalCost:number;
    try { totalCost=Number(lineAmount(String(req.body.quantity),String(req.body.costPrice??0)))/100; }catch{return res.status(400).json({message:"Invalid quantity or cost precision"});}

    const amountPaid =
      req.body.amountPaid !== undefined && req.body.amountPaid !== null && req.body.amountPaid !== ""
        ? parseFloat(req.body.amountPaid)
        : 0;

    if (!productId || isNaN(productId)) {
      return res.status(400).json({ message: "Valid product is required" });
    }

    if (!quantity || isNaN(quantity) || quantity <= 0) {
      return res.status(400).json({ message: "Quantity must be greater than 0" });
    }

    if (isNaN(costPrice) || costPrice < 0) {
      return res.status(400).json({ message: "Cost price must be a valid number" });
    }

    if (isNaN(totalCost) || totalCost < 0) {
      return res.status(400).json({ message: "Total cost must be a valid number" });
    }

    if (!Number.isFinite(amountPaid) || amountPaid < 0 || !/^\d{1,8}(?:\.\d{1,2})?$/.test(String(req.body.amountPaid??0) || "0")) {
      return res.status(400).json({ message: "Amount paid must be a valid number" });
    }

    if (amountPaid > totalCost) {
      return res.status(400).json({ message: "Amount paid cannot exceed total cost" });
    }

    const remainingBalance = Number(scaled(totalCost.toFixed(2))-scaled(amountPaid.toFixed(2)))/100;

    if (remainingBalance > 0 && !supplierId) return res.status(400).json({ code: "SUPPLIER_REQUIRED", message:
      "Choisissez le fournisseur à payer, ou indiquez le montant total comme payé. / Choose the supplier who is owed, or enter the full amount as paid." });

    const paymentStatus =
      remainingBalance <= 0
        ? "paid"
        : amountPaid > 0
        ? "partial"
        : "credit";

    const actor=await storage.getUser(req.session.userId!);
    if(!actor||(!isAdminLikeRole(actor.role)&&!await getActiveShopOrNull(actor.shopId??undefined)))return res.status(403).json({message:"No active branch assigned"});
    const branch=await resolveWriteShopId(req,actor);
    const selectedProduct=await storage.getProduct(productId);
    if(!branch||!selectedProduct?.isActive||selectedProduct.shopId!==branch)return res.status(403).json({message:"Product not in active branch"});
    if(supplierId){const supplier=await storage.getSupplier(supplierId);if(!supplier||supplier.shopId!==branch)return res.status(403).json({message:"Supplier not in active branch"});}
    const batchData = {
      productId,
      supplierId,
      batchNumber: req.body.batchNumber,
      quantity: quantity.toString(),
      remainingQuantity: remainingQuantity.toString(),
      costPrice: costPrice.toString(),
      totalCost: totalCost.toString(),
      amountPaid: amountPaid.toString(),
      remainingBalance: remainingBalance.toString(),
      paymentStatus,
      expiryDate: req.body.expiryDate ? new Date(req.body.expiryDate) : undefined,
      notes: req.body.notes || undefined,
      createdBy: req.session.userId,
      shopId: branch,
    } as any;

    const batch = await storage.createBatch(batchData);

    await logActivity(
      req.session.userId,
      "added stock",
      "inventory",
      batch.id,
      `Batch ${batch.batchNumber}`,
      req.ip
    );

    const product = await storage.getProduct(batch.productId);

    await createNotification(
      "inventory",
      "New Stock Added",
      `New stock batch added for ${product?.name || "Product"}: ${batch.quantity} ${product?.unit || "units"}`,
      undefined,
      (batch as any).shopId ?? null,
      { entity: "inventory_batch", id: batch.id, productId: batch.productId }
    );

    res.status(201).json(batch);
  } catch (error) {
    console.error("Create batch error:", error);
    res.status((error as any).status || 500).json({ message: (error as any).status ? (error as Error).message : "Failed to add inventory" });
  }
});

app.patch("/api/inventory/batches/:id", requireAuth, async (req, res) => {
  try {
    if (!(await requireActionPermission(req, res, "stock.adjust"))) return;
    const batchId = parseInt(req.params.id);

    const batch = await storage.getBatch(batchId);
    if (!batch) {
      return res.status(404).json({ message: "Batch not found" });
    }

    const actor=await storage.getUser(req.session.userId!);
    if(!actor?.isActive||(!isAdminLikeRole(actor.role)&&batch.shopId!==actor.shopId))return res.status(404).json({message:"Batch not found"});
    for(const key of ['costPrice','totalCost','amountPaid'] as const){
      if(req.body[key]!==undefined){
        try{if(scaled(String(req.body[key]))!==scaled(batch[key]))return res.status(409).json({message:"Posted purchase amounts cannot be edited. Use a supplier payment or authorized correction."});}
        catch{return res.status(400).json({message:"Invalid purchase amount"});}
      }
    }
    if(req.body.supplierId!==undefined&&Number(req.body.supplierId||0)!==Number(batch.supplierId||0))return res.status(409).json({message:"Cannot reassign a posted purchase to another supplier"});
    const updatedBatch=await storage.updateBatch(batchId,{notes:typeof req.body.notes==='string'?req.body.notes.slice(0,2000):batch.notes});

    await logActivity(
      req.session.userId,
      "updated",
      "inventory_batch",
      batchId,
      `Updated batch ${batch.batchNumber}`,
      req.ip
    );

    res.json(updatedBatch);

  } catch (error) {
    console.error("Update batch error:", error);
    res.status(500).json({ message: "Failed to update batch" });
  }
});

  // Suppliers. The balance changes only through purchases and payments.
  const supplierFields = insertSupplierSchema.pick({ name:true, contactPerson:true, email:true, phone:true, address:true, country:true, notes:true, isActive:true })
    .extend({ name: z.string().trim().min(1).max(250) });
  app.get("/api/suppliers", requireAuth, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const shopScope = await resolveRequestedShopId(req, currentUser);
      const suppliers = await storage.getAllSuppliers(shopScope);
      res.json(suppliers);
    } catch (error) {
      res.status(500).json({ message: "Failed to get suppliers" });
    }
  });

  app.post("/api/suppliers", requireAdmin, async (req, res) => {
    try {
      const result = supplierFields.safeParse(req.body);
      if (!result.success) {
        return res.status(400).json({ message: "Invalid supplier data" });
      }
      const currentUser = await storage.getUser(req.session.userId!);
      const supplier = await storage.createSupplier({ ...result.data, createdBy: req.session.userId, shopId: await resolveWriteShopId(req, currentUser) } as any);
      await logActivity(req.session.userId, "created", "supplier", supplier.id, supplier.name, req.ip);
      res.status(201).json(supplier);
    } catch (error: any) {
      res.status(error.status || 500).json({ message: error.status ? error.message : "Failed to create supplier" });
    }
  });

  app.patch("/api/suppliers/:id", requireAdmin, async (req, res) => {
    try {
      const supplierId = parseInt(req.params.id, 10);
      const existing = await storage.getSupplier(supplierId);
      if (!existing) {
        return res.status(404).json({ message: "Supplier not found" });
      }
      const currentUser = await storage.getUser(req.session.userId!);
      const writeShopId = await resolveWriteShopId(req, currentUser);
      if (existing.shopId && writeShopId && existing.shopId !== writeShopId && !isBackDeskRole(currentUser?.role)) {
        return res.status(403).json({ message: "You cannot update a supplier from another shop" });
      }

      const result = supplierFields.partial().safeParse(req.body);
      if (!result.success) {
        return res.status(400).json({ message: "Invalid supplier data" });
      }

      const supplier = await storage.updateSupplier(supplierId, result.data as any);
      if (!supplier) {
        return res.status(404).json({ message: "Supplier not found" });
      }
      await logActivity(req.session.userId, "updated", "supplier", supplier.id, supplier.name, req.ip);
      res.json(supplier);
    } catch (error) {
      const status = (error as any).status;
      if (!status) console.error("Supplier update error:", error);
      res.status(status || 500).json({ message: status ? (error as Error).message : "Failed to update supplier" });
    }
  });

  app.delete("/api/suppliers/:id", requireAdmin, async (req, res) => {
    try {
      const supplierId = parseInt(req.params.id, 10);
      const supplier = await storage.getSupplier(supplierId);
      if (!supplier) {
        return res.status(404).json({ message: "Supplier not found" });
      }
      if (Number(supplier.currentBalance || 0) > 0) {
        return res.status(409).json({ message: "Supplier has an outstanding balance. Clear creditor balance before deleting." });
      }
      await storage.deleteSupplier(supplierId);
      await logActivity(req.session.userId, "deleted", "supplier", supplierId, supplier.name, req.ip);
      res.json({ message: "Supplier deleted" });
    } catch (error) {
      if (hasHistory(error)) return res.status(409).json({ code: "HAS_HISTORY", message: "Ce fournisseur a un historique. Désactivez-le au lieu de le supprimer. / This supplier has history. Deactivate it instead." });
      console.error("Supplier delete error:", error);
      res.status(500).json({ message: "Failed to delete supplier" });
    }
  });

  // Supplier Products
  app.get("/api/suppliers/:id/products", requireAuth, async (req, res) => {
    try {
      const products = await storage.getSupplierProducts(parseInt(req.params.id));
      res.json(products);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch supplier products" });
    }
  });

  app.put("/api/suppliers/:id/products", requireAdmin, async (req, res) => {
    try {
      const productIds = Array.isArray(req.body.productIds)
        ? req.body.productIds.map((id: unknown) => Number(id)).filter((id: number) => Number.isInteger(id) && id > 0)
        : [];
      await storage.setSupplierProducts(parseInt(req.params.id), Array.from(new Set(productIds)));
      await logActivity(req.session.userId, "updated supplier products", "supplier", parseInt(req.params.id), `${productIds.length} products`, req.ip);
      res.json({ message: "Supplier products updated" });
    } catch (error) {
      res.status(500).json({ message: "Failed to update supplier products" });
    }
  });

  const customerFields = insertCustomerSchema.pick({
    name:true, phone:true, type:true, contactPerson:true, email:true, address:true,
    creditLimit:true, notes:true, isActive:true,
  }).extend({name:z.string().trim().min(1), phone:z.string().trim(), creditLimit:z.string().regex(/^\d{1,8}(\.\d{1,2})?$/).nullable().optional()});

  // Shared counter customers have no branch. Everything else belongs to one.
  async function scopedCustomer(req: Request, res: Response, id: number) {
    const [user, customer] = await Promise.all([storage.getUser(req.session.userId!), storage.getCustomer(id)]);
    const scope = user && await resolveRequestedShopId(req, user);
    const allowed = customer && user?.isActive && (customer.isDefault || (scope ? customer.shopId === scope : isAdminLikeRole(user.role)));
    if (!allowed) { res.status(404).json({ message: "Customer not found" }); return; }
    return customer;
  }
  async function creditLimitAllowed(req: Request, res: Response, requested: unknown, current: unknown) {
    if (requested === undefined || Number(requested || 0) === Number(current || 0)) return true;
    const user = await storage.getUser(req.session.userId!);
    if (isAdminLikeRole(user?.role)) return true;
    res.status(403).json({ message: "Seul un administrateur peut modifier la limite de crédit / Only an administrator can change a credit limit" });
    return false;
  }
  function customerError(res: Response, error: unknown, fallback: string) {
    if (error instanceof DuplicateCustomerPhone) {
      return res.status(409).json({code:"DUPLICATE_PHONE", message:error.message, customerId:error.existing.id});
    }
    if (error instanceof Error && "status" in error && typeof error.status === "number" && error.status < 500)
      return res.status(error.status).json({message:error.message});
    return res.status(500).json({message:fallback});
  }

  // Customers
  app.get("/api/customers", requireAuth, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const shopScope = await resolveRequestedShopId(req, currentUser);
      const customers = await storage.getAllCustomers(shopScope);
      res.json(customers);
    } catch (error) {
      res.status(500).json({ message: "Failed to get customers" });
    }
  });

  app.get("/api/customers/:id", requireAuth, async (req, res) => {
    try {
      const customer = await scopedCustomer(req, res, Number(req.params.id));
      if (customer) res.json(customer);
    } catch (error) {
      res.status(500).json({ message: "Failed to get customer" });
    }
  });

  app.post("/api/customers", requireAuth, async (req, res) => {
    try {
      const result = customerFields.safeParse(req.body);
      if (!result.success) {
        return res.status(400).json({ message: "Invalid customer data", errors: result.error.issues });
      }
      if (!await creditLimitAllowed(req, res, result.data.creditLimit, 0)) return;
      const currentUser = await storage.getUser(req.session.userId!);
      const customer = await storage.createCustomer({ ...result.data, createdBy:req.session.userId, shopId: await resolveWriteShopId(req, currentUser) });
      await logActivity(req.session.userId, "created", "customer", customer.id, customer.name, req.ip);
      
      // Create notification for new customer
      await createNotification(
        "customer",
        "New Customer Added",
        `New customer added: ${customer.name}`,
        undefined,
        (customer as any).shopId ?? null,
        { entity: "customer", id: customer.id }
      );
      
      res.status(201).json(customer);
    } catch (error) {
      customerError(res, error, "Failed to create customer");
    }
  });

  app.patch("/api/customers/:id", requireAuth, async (req, res) => {
    try {
      const existing = await storage.getCustomer(Number(req.params.id));
      const user = await storage.getUser(req.session.userId!);
      if (!user?.isActive) return res.status(403).json({message:"Access denied"});
      const scope = await resolveRequestedShopId(req,user);
      if (!existing || (scope ? existing.shopId !== scope : !isAdminLikeRole(user.role)))
        return res.status(404).json({message:"Customer not found"});
      if (existing.isSystem || existing.isDefault) return res.status(403).json({message:"System customer"});
      const result = customerFields.partial().safeParse(req.body);
      if (!result.success) return res.status(400).json({message:"Invalid customer data"});
      if (!await creditLimitAllowed(req, res, result.data.creditLimit, existing.creditLimit)) return;
      const customer = await storage.updateCustomer(existing.id, result.data);
      if (!customer) {
        return res.status(404).json({ message: "Customer not found" });
      }
      await logActivity(req.session.userId, "updated", "customer", customer.id, customer.name, req.ip);
      res.json(customer);
    } catch (error) {
      customerError(res, error, "Failed to update customer");
    }
  });

  app.delete("/api/customers/:id", requireAdmin, async (req, res) => {
    try {
      const customer = await scopedCustomer(req, res, Number(req.params.id));
      if (!customer) return;
      if (customer.isSystem || customer.isDefault) return res.status(403).json({message:"System customer"});
      await storage.deleteCustomer(customer.id);
      await logActivity(req.session.userId, "deleted", "customer", parseInt(req.params.id), undefined, req.ip);
      res.json({ message: "Customer deleted" });
    } catch (error) {
      if (hasHistory(error)) return res.status(409).json({ code: "HAS_HISTORY", message: "Ce client a un historique. Désactivez-le au lieu de le supprimer. / This customer has history. Deactivate it instead." });
      res.status(500).json({ message: "Failed to delete customer" });
    }
  });

  // Sales
  app.get("/api/sales", requireAuth, async (req, res) => {
    try {
      if (req.query.unpaid) {
        const currentUser = await storage.getUser(req.session.userId!);
        const shopScope = await resolveRequestedShopId(req, currentUser);
        const sales = await storage.getUnpaidSales(shopScope);
        return res.json(sales);
      }
      const currentUser = await storage.getUser(req.session.userId!);
      const shopScope = await resolveRequestedShopId(req, currentUser);
      const sales = await storage.getAllSales(shopScope);
      res.json(sales);
    } catch (error) {
      res.status(500).json({ message: "Failed to get sales" });
    }
  });

  // Dedicated unpaid sales endpoint (must be before /api/sales/:id)
  app.get("/api/sales/unpaid", requireAuth, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const shopScope = await resolveRequestedShopId(req, currentUser);
      const sales = await storage.getUnpaidSales(shopScope);
      res.json(sales);
    } catch (error) {
      res.status(500).json({ message: "Failed to get unpaid sales" });
    }
  });

  async function needsOrderReview(saleId:number) {
    const links = await db.select({matched:sales.id}).from(orders)
      .leftJoin(sales,linkedOrderInvoice()).where(eq(orders.saleId,saleId)).limit(2);
    return links.length>1 || links.some(link=>link.matched==null);
  }

  app.use('/api/sales/:id',requireAuth,async(req,res,next)=>{
    if(!/^\d+$/.test(req.params.id)) return res.status(400).json({message:'Invalid invoice ID'});
    try{const user=await storage.getUser(req.session.userId!);const sale=await storage.getSale(Number(req.params.id));
      if(!user?.isActive||!sale||(!isAdminLikeRole(user.role)&&(!user.shopId||sale.shopId!==user.shopId)))return res.status(404).json({message:"Invoice not found"});
      const scope=await resolveRequestedShopId(req,user);if(scope&&sale.shopId!==scope)return res.status(404).json({message:"Invoice not found in selected branch"});
      res.locals.needsOrderReview=await needsOrderReview(sale.id);
      if (res.locals.needsOrderReview && /^\/(receipt|share|invoice)(\/|$)/i.test(req.path))
        return res.status(409).json({message:"Vérifiez la commande associée / Check the linked order"});
      next();
    }catch(e){next(e);}
  });
  app.get("/api/sales/:id", requireAuth, async (req, res) => {
    try {
      const sale = await storage.getSale(parseInt(req.params.id));
      if (!sale) {
        return res.status(404).json({ message: "Sale not found" });
      }
      res.json(sale);
    } catch (error) {
      res.status(500).json({ message: "Failed to get sale" });
    }
  });

 // All legacy invoice links now resolve to the same receipt renderer.
app.get("/api/sales/:id/invoice", requireAuth, (req,res)=>{
  const query=new URLSearchParams();if(req.query.lang==="en")query.set("lang","en");if(req.query.paper==='88mm')query.set('paper','88mm');if(req.query.autoprint==='1')query.set('autoprint','1');if(typeof req.query.shopId==='string')query.set('shopId',req.query.shopId);
  res.redirect(302,`/api/sales/${req.params.id}/receipt/print${query.size?'?'+query.toString():''}`);
});

const RECEIPT_SHARE_TOKEN_TTL_DAYS = Number.parseInt(process.env.RECEIPT_SHARE_TOKEN_TTL_DAYS || "30", 10);
const RECEIPT_SHARE_TOKEN_TTL_MS = Math.max(1, RECEIPT_SHARE_TOKEN_TTL_DAYS) * 24 * 60 * 60 * 1000;

function getReceiptShareSecret(): string {
  const secret = process.env.RECEIPT_SHARE_SECRET || process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("RECEIPT_SHARE_SECRET or SESSION_SECRET must be set to at least 32 characters for public receipt sharing.");
  }
  return secret;
}

function base64UrlEncode(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

function base64UrlDecode(value: string): string {
  return Buffer.from(value, "base64url").toString("utf8");
}

function signReceiptTokenPayload(encodedPayload: string): string {
  return crypto.createHmac("sha256", getReceiptShareSecret()).update(encodedPayload).digest("base64url");
}

function createReceiptShareToken(saleId: number, order = false): string {
  const payload = base64UrlEncode(JSON.stringify({ s: saleId, order, e: Date.now() + RECEIPT_SHARE_TOKEN_TTL_MS }));
  const signature = signReceiptTokenPayload(payload);
  return `${payload}.${signature}`;
}

function verifyReceiptShareToken(token: string): { saleId: number; order: boolean } | null {
  if (token.split(".").length !== 2) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;

  const expected = signReceiptTokenPayload(payload);
  const expectedBuffer = Buffer.from(expected);
  const signatureBuffer = Buffer.from(signature);
  if (expectedBuffer.length !== signatureBuffer.length || !crypto.timingSafeEqual(expectedBuffer, signatureBuffer)) {
    return null;
  }

  const parsed = JSON.parse(base64UrlDecode(payload)) as { s?: unknown; e?: unknown; order?: boolean };
  const saleId = Number(parsed.s);
  const expiresAt = Number(parsed.e);
  if (!Number.isInteger(saleId) || saleId <= 0 || !Number.isFinite(expiresAt) || expiresAt < Date.now()) {
    return null;
  }

  return { saleId, order: parsed.order === true };
}

function getPublicBaseUrl(_req: Request): string {
  const origin=publicOrigin(process.env.PUBLIC_APP_URL);
  if(!origin)throw Error("Configure the shop HTTPS origin before sharing public links");
  return origin;
}

function buildPublicReceiptUrl(req: Request, saleId: number, order = false): string {
  return `${getPublicBaseUrl(req)}/receipt/share/${createReceiptShareToken(saleId, order)}${req.query.lang === "en" ? "?lang=en" : ""}`;
}

function cleanLegacyReceiptSetting(value: string | undefined, fallback: string, legacyPattern = /oceanbrown/i) {
  const normalized = (value || "").trim();
  if (!normalized || legacyPattern.test(normalized)) return fallback;
  return normalized;
}

function buildReceiptBusinessProfile(settings: Array<{ key: string; value: string }>) {
  const map = new Map(settings.map((item) => [item.key, item.value]));
  return {
    logoUrl: logoData(map.get("business_logo")),
    receiptFormat: receiptFormat(map.get("receipt_format")),
    receiptStyle: receiptStyle(map.get("receipt_style")),
    name: cleanLegacyReceiptSetting(map.get("business_name"), "Diallo & Frères"),
    phone: cleanLegacyReceiptSetting(map.get("business_phone"), "+221 70 836 56 57", /^$/),
    phoneSecondary: cleanLegacyReceiptSetting(map.get("business_phone_secondary"), "77 721 55 17 / 76 265 44 34", /^$/),
    email: cleanLegacyReceiptSetting(map.get("business_email"), "", /^$/),
    address: cleanLegacyReceiptSetting(map.get("business_address"), "Sangalkam, Sénégal", /^$/),
    tagline: cleanLegacyReceiptSetting(map.get("business_tagline"), "Matériaux de construction"),
    legalRegistration: (map.get("business_legal_registration") || "").slice(0,160),
    footerLine1: cleanLegacyReceiptSetting(map.get("receipt_footer_line1"), "Merci pour votre confiance !"),
    footerLine2: cleanLegacyReceiptSetting(map.get("receipt_footer_line2"), "Quincaillerie générale"),
  };
}

function normalizeReceiptRouteSaleId(rawId: string): number | null {
  const saleId = /^\d+$/.test(rawId)?Number(rawId):NaN;
  return Number.isInteger(saleId) && saleId > 0 ? saleId : null;
}

function formatReceiptUserName(user: { firstName?: string | null; lastName?: string | null; email?: string | null; id?: number } | null | undefined): string | null {
  if (!user) return null;
  const fullName = `${user.firstName || ""} ${user.lastName || ""}`.trim();
  return fullName || null;
}

async function resolveReceiptEmployee(sale: any): Promise<{ name: string } | null> {
  const candidateUserIds: number[] = [];

  const addCandidate = (value: unknown) => {
    const id = Number(value);
    if (Number.isInteger(id) && id > 0 && !candidateUserIds.includes(id)) {
      candidateUserIds.push(id);
    }
  };

  // Normal POS sales store the cashier/server on sales.created_by.
  addCandidate(sale.createdBy);

  // Some older/converted sales may not have created_by, but their payment does.
  // Use the first recorded payment receiver as a safe fallback so receipts still show "Served by".
  const salePayments = await db
    .select({ receivedBy: payments.receivedBy })
    .from(payments)
    .where(eq(payments.saleId, sale.id))
    .orderBy(payments.createdAt)
    .limit(3);

  for (const payment of salePayments) {
    addCandidate(payment.receivedBy);
  }

  for (const userId of candidateUserIds) {
    const user = await storage.getUser(userId);
    const name = formatReceiptUserName(user);
    if (name) return { name };
  }

  return null;
}

async function invoiceItems(saleId: number) {
  const rows = await db.select({item:receiptLines, productName:products.name, productSku:products.sku})
    .from(receiptLines).leftJoin(products,eq(receiptLines.productId,products.id))
    .where(eq(receiptLines.saleId, saleId)).orderBy(asc(receiptLines.id));
  return rows.map(({item,productName,productSku}) => ({...item, productSku, productName:productName?.trim() || productSku?.trim() || `#${item.productId}`}));
}

async function receiptSettings() {
  try { return await storage.getAllSettings(); }
  catch {
    console.warn("Receipt settings unavailable, using store defaults");
    return [];
  }
}

async function buildReceiptPayload(saleId: number) {
  const sale = await storage.getSale(saleId);
  if (!sale) {
    return null;
  }

  const [customer, items, settings, employee] = await Promise.all([
    storage.getCustomer(sale.customerId),
    invoiceItems(sale.id),
    receiptSettings(),
    resolveReceiptEmployee(sale).catch(() => null),
  ]);


  return { sale, customer: customer ?? null, items, employee, businessProfile: buildReceiptBusinessProfile(settings) };
}

async function orderReceiptPayload(id: number): Promise<ReceiptData | null> {
  const order = await storage.getOrderWithDetails(id);
  if (!order) return null;
  if (order.saleId) {
    if (order.balance == null) return null;
    const payload = await buildReceiptPayload(order.saleId);
    if (!payload || payload.sale.shopId !== order.shopId || payload.sale.customerId !== order.customerId) return null;
    return { ...payload, order };
  }
  const items = order.items.map(item => ({...item, productName: item.productName || "—"}));
  return {
    order, items,
    sale: { invoiceNumber: order.orderNumber, createdAt: order.createdAt, walkInLabel: null,
      subtotal: order.totalAmount, discount: "0", total: order.totalAmount, amountPaid: "0",
      balance: order.totalAmount, paymentStatus: "pending" },
    customer: {name: order.customerName, phone: order.customerPhone || ""},
    businessProfile: buildReceiptBusinessProfile(await receiptSettings()),
  };
}

function sendReceiptPage(req: Request, res: Response, data: ReceiptData, publicLink?: string) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.type("html").send(renderReceiptHTML(data, {
    lang: req.query.lang === "en" ? "en" : "fr",
    paperWidth: req.query.paper === "standard" ? "standard" : data.businessProfile?.receiptFormat || "88mm",
    autoPrint: req.query.embedded !== "1" && req.query.autoprint === "1", controls: req.query.embedded !== "1", publicLink,
  }));
}

// Mount after the corresponding sale or order scope check.
function receiptAction(order: boolean, action: "print" | "pdf" | "share" | "image" | "whatsapp") {
  return async (req: Request, res: Response) => {
    try {
      const id = normalizeReceiptRouteSaleId(req.params.id);
      if (!id) return res.status(400).json({message:"Invalid document number"});
      const data = order ? await orderReceiptPayload(id) : await buildReceiptPayload(id);
      if (!data) return res.status(404).json({message:"Document unavailable"});
      const lang = req.query.lang === "en" ? "en" : "fr";
      if (action === "print") {
        if (req.query.embedded === "1") res.setHeader("X-Frame-Options","SAMEORIGIN");
        return sendReceiptPage(req, res, data);
      }
      if (action === "image") {
        const filename = data.sale.invoiceNumber.replace(/[^A-Za-z0-9_-]/g, "_");
        const image = await generateReceiptImage(data,lang);
        return res.attachment(filename + ".png").type("image/png").send(image);
      }
      if (action === "pdf") {
        const filename = data.sale.invoiceNumber.replace(/[^A-Za-z0-9_-]/g, "_");
        const pdf = await generateReceiptPDF(data, lang);
        return res.attachment(filename + ".pdf").type("application/pdf").send(pdf);
      }
      let link: string | undefined;
      try { link = buildPublicReceiptUrl(req, id, order); }
      catch { /* A local installation can still share the ticket as text or a file. */ }
      const text = receiptMessage(data, lang, link);
      const cloud=Boolean(process.env.WHATSAPP_ACCESS_TOKEN?.trim() && process.env.WHATSAPP_PHONE_NUMBER_ID?.trim());
      if(action==="whatsapp"){
        if(!cloud)return res.status(503).json({sent:false,attached:false,message:"WhatsApp media delivery is not configured"});
        const phone=typeof req.body?.to==="string" && whatsappNumber(req.body.to);
        if(!phone)return res.status(400).json({message:"Check the WhatsApp number"});
        const mediaType=req.body?.format==="pdf"?"pdf":"image";
        const fileBuffer=mediaType==="pdf"?await generateReceiptPDF(data,lang):await generateReceiptImage(data,lang);
        await sendWhatsAppReceipt({to:phone,invoiceNumber:data.sale.invoiceNumber,message:text,mediaType,fileBuffer});
        return res.json({sent:true,attached:true,mode:"whatsapp_cloud_api"});
      }
      return res.json({
        cloud,
        number: data.sale.invoiceNumber, phone: data.customer?.phone ?? "", text,
        mode: link ? "link" : text.includes(" × ") ? "items" : "summary",
      });
    } catch (error) {
      console.error("Receipt generation failed", action, error instanceof Error ? error.name : "error");
      return res.status(500).json({message:"Could not prepare document"});
    }
  };
}

app.get("/api/sales/:id/receipt/print", requireAuth, receiptAction(false, "print"));
app.get("/api/sales/:id/receipt/image", requireAuth, receiptAction(false, "image"));
app.get("/api/sales/:id/receipt/pdf", requireAuth, receiptAction(false, "pdf"));
app.post("/api/sales/:id/receipt/share", requireAuth, receiptAction(false, "share"));

// Secure public token receipt. This is the only receipt URL that should be shared externally.
async function sharedReceipt(token: string) {
  const verified = verifyReceiptShareToken(token);
  if (!verified || (!verified.order && await needsOrderReview(verified.saleId))) return null;
  return verified.order ? orderReceiptPayload(verified.saleId) : buildReceiptPayload(verified.saleId);
}

app.get("/receipt/share/:token", async (req, res) => {
  try {
    const data = await sharedReceipt(req.params.token);
    if (!data) return res.status(404).type("html").send(missingReceiptPage());
    // Absolute addresses let WhatsApp show the receipt itself in the conversation.
    const origin = publicOrigin(process.env.PUBLIC_APP_URL) ?? "";
    sendReceiptPage(req, res, data, `${origin}/receipt/share/${req.params.token}`);
  } catch (error) {
    console.error("Public receipt error:", error);
    res.status(500).send("Failed to open receipt.");
  }
});

// The same receipt as a file, with the same private token.
app.get("/receipt/share/:token/:file", async (req, res) => {
  try {
    const { file } = req.params, lang = req.query.lang === "en" ? "en" : "fr";
    if (file !== "image.png" && file !== "receipt.pdf") return res.sendStatus(404);
    const data = await sharedReceipt(req.params.token);
    if (!data) return res.sendStatus(404);
    const name = data.sale.invoiceNumber.replace(/[^A-Za-z0-9_-]/g, "_");
    res.set({ "Cache-Control": "private, max-age=300", "X-Robots-Tag": "noindex, nofollow", "Content-Disposition": `${req.query.download === "1" ? "attachment" : "inline"}; filename="${name}.${file.slice(-3)}"` });
    if (file === "image.png") res.type("png").send(await generateReceiptImage(data, lang));
    else res.type("pdf").send(await generateReceiptPDF(data, lang));
  } catch (error) {
    console.error("Public receipt file error:", error instanceof Error ? error.name : "error");
    res.sendStatus(500);
  }
});

// DOWNLOAD HTML - logged-in staff only.
app.get("/api/sales/:id/receipt/download", requireAuth, async (req, res) => {
  try {
    const saleId = normalizeReceiptRouteSaleId(req.params.id);
    if (!saleId) return res.status(400).json({ message: "Invalid sale ID" });

    const payload = await buildReceiptPayload(saleId);
    if (!payload) return res.status(404).json({ message: "Sale not found" });

    const html = renderReceiptHTML(payload);

    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    res.setHeader("Content-Disposition", `attachment; filename=receipt-${payload.sale.invoiceNumber || saleId}.html`);

    res.send(html);
  } catch (error) {
    console.error("Receipt download error:", error);
    res.status(500).json({ message: "Download failed" });
  }
});

// Generate a secure public receipt link. Requires login so sale IDs are never exposed to customers.
app.post("/api/sales/:id/receipt/share-link", requireAuth, async (req, res) => {
  try {
    const saleId = normalizeReceiptRouteSaleId(req.params.id);
    if (!saleId) return res.status(400).json({ message: "Invalid sale ID" });

    const sale = await storage.getSale(saleId);
    if (!sale) return res.status(404).json({ message: "Sale not found" });

    const link = buildPublicReceiptUrl(req, saleId);
    res.json({ link, expiresInDays: RECEIPT_SHARE_TOKEN_TTL_DAYS });
  } catch (error: any) {
    console.error("Receipt share link error:", error);
    res.status(500).json({ message: error?.message || "Failed to create secure receipt link" });
  }
});

// Authenticated, branch-scoped media delivery. Never silently switch to text.
app.post("/api/sales/:id/share/whatsapp", requireAuth, receiptAction(false,"whatsapp"));

  // Share receipt via email
  app.post("/api/sales/:id/share/email", requireAuth, async (req, res) => {
    try {
      const { to } = req.body;
      if (!to || typeof to !== "string") {
        return res.status(400).json({ message: "Email address is required" });
      }

      const sale = await storage.getSale(parseInt(req.params.id));
      if (!sale) {
        return res.status(404).json({ message: "Sale not found" });
      }

      // Check if email integration is configured
      const resendApiKey = process.env.RESEND_API_KEY;
      if (!resendApiKey) {
        return res.status(503).json({ 
          message: "Email service not configured. Please set up the Resend integration to enable email sharing." 
        });
      }

      // Email would be sent here using Resend
      // For now, return a message indicating the integration needs to be set up
      return res.status(503).json({ 
        message: "Email integration is available but not yet implemented. Contact administrator." 
      });
    } catch (error) {
      console.error("Email share error:", error);
      res.status(500).json({ message: "Failed to send email" });
    }
  });

  // Share receipt via SMS
  app.post("/api/sales/:id/share/sms", requireAuth, async (req, res) => {
    try {
      const { to } = req.body;
      if (!to || typeof to !== "string") {
        return res.status(400).json({ message: "Phone number is required" });
      }

      const sale = await storage.getSale(parseInt(req.params.id));
      if (!sale) {
        return res.status(404).json({ message: "Sale not found" });
      }

      // Check if SMS integration is configured
      const twilioAccountSid = process.env.TWILIO_ACCOUNT_SID;
      const twilioAuthToken = process.env.TWILIO_AUTH_TOKEN;
      if (!twilioAccountSid || !twilioAuthToken) {
        return res.status(503).json({ 
          message: "SMS service not configured. Please set up the Twilio integration to enable SMS sharing." 
        });
      }

      // SMS would be sent here using Twilio
      // For now, return a message indicating the integration needs to be set up
      return res.status(503).json({ 
        message: "SMS integration is available but not yet implemented. Contact administrator." 
      });
    } catch (error) {
      console.error("SMS share error:", error);
      res.status(500).json({ message: "Failed to send SMS" });
    }
  });

 app.post("/api/sales", requireAuth, async (req, res) => {
  let requestId: string | undefined;
  let scopedShopId: number | undefined;
  // Do not silently treat a different cart or branch as the same transaction.
  async function replyToReplay(previous: Awaited<ReturnType<typeof storage.getSaleByRequestId>>) {
    if(!previous)return false;
    try{
      if(previous.cancelledAt||previous.shopId!==scopedShopId || req.body.expectedTotal==null || scaled(String(req.body.expectedTotal))!==scaled(previous.total) || (req.body.customerId&&Number(req.body.customerId)!==previous.customerId) || scaled(String(req.body.discount||'0'))!==scaled(previous.discount||'0') || saleLineSignature(req.body.items)!==saleLineSignature(await storage.getSaleItems(previous.id))) throw Error('Replay mismatch');
      if (!req.body.customerId) {
        const customer = await storage.getCustomer(previous.customerId);
        const kind = req.body.saleType || req.body.customerType || req.body.pricingType || "retail";
        if (!customer?.isDefault || customer.defaultKind !== kind ||
            (req.body.customerName?.trim() && req.body.customerName.trim().slice(0,100)!==previous.walkInLabel))
          throw Error("Replay customer mismatch");
      }
      // Both created_at defaults use PostgreSQL's transaction timestamp. Compare
      // inside SQL to keep microsecond precision even after subsequent payments.
      const initial = await db.select({amount:payments.amount,paymentMethod:payments.paymentMethod,
        referenceNumber:payments.referenceNumber,notes:payments.notes}).from(payments)
        .innerJoin(sales,eq(payments.saleId,sales.id))
        .where(and(eq(sales.id,previous.id),eq(payments.createdAt,sales.createdAt))).limit(2);
      if (initial.length>1) throw Error("Ambiguous payment");
      const change=replayChange(previous.total,req.body.payment,initial[0]);
      res.status(200).json({...previous,replayed:true,change});
    }catch{res.status(409).json({message:'Référence déjà utilisée. Vérifiez la facture existante avant toute nouvelle vente.'});}
    return true;
  }
  try {
    if (!(await requireActionPermission(req, res, "sales.create"))) return;
    const payload = { ...req.body };
    const { discount, items, payment } = payload;
    const currentUser = await storage.getUser(req.session.userId!);
    if (!currentUser) return res.status(401).json({ message: "User not found" });
    const requestedSaleShop = await resolveWriteShopId(req, currentUser);
    if (payload.checkoutRequestId && !requestedSaleShop && isAdminLikeRole(currentUser.role)) {
      const activeShops = await db.select({id:shops.id}).from(shops).where(eq(shops.isActive,true));
      if (activeShops.length > 1) return res.status(400).json({message:"Choisissez une boutique active avant de vendre."});
    }
    const saleShopId = requestedSaleShop ?? await getDefaultShopId();
    scopedShopId=saleShopId??undefined;
    if(typeof payload.checkoutRequestId!=="string"||!z.string().uuid().safeParse(payload.checkoutRequestId).success||payload.expectedTotal==null)return res.status(400).json({message:"Actualisez le POS : référence et total de caisse requis."});
    requestId=`${currentUser.id}:${payload.checkoutRequestId.toLowerCase()}`;
    if (payment && !["cash","mobile_money","bank_transfer","cheque"].includes(payment.paymentMethod || "cash")) return res.status(400).json({message:"Mode de paiement invalide"});
    if (payment && !(await requireActionPermission(req,res,"payments.create"))) return;
    if(payment && (payment.paymentMethod||"cash")!=="cash" && (typeof payment.referenceNumber!=="string"||!payment.referenceNumber.trim()||payment.referenceNumber.length>100))return res.status(400).json({message:"Référence de paiement vérifiée requise"});
    if (discount != null && (!Number.isFinite(Number(discount)) || Number(discount)<0)) return res.status(400).json({message:"Remise invalide"});
    if (Number(discount)>0 && !(await requireActionPermission(req,res,"sales.edit"))) return;

    if (!Array.isArray(items) || items.length === 0 || items.length>100) {
      return res.status(400).json({ message: "At least one sale item is required" });
    }

    if(await replyToReplay(await storage.getSaleByRequestId(requestId)))return;
    const rawSaleType =
      payload.saleType ||
      payload.customerType ||
      payload.pricingType ||
      "retail";

    const saleType: "retail" | "wholesale" =
      rawSaleType === "wholesale" ? "wholesale" : "retail";

    const hasCustomer =
      payload.customerId !== undefined &&
      payload.customerId !== null &&
      payload.customerId !== "" &&
      !Number.isNaN(Number(payload.customerId));

    if (!hasCustomer) {
      const defaultCustomer = await storage.getDefaultCustomerByType(saleType);

      const productIds = Array.isArray(payload.items)
        ? payload.items
            .map((item: any) => Number(item.productId))
            .filter((id: number) => !Number.isNaN(id))
        : [];

      const saleProducts = await storage.getProductsByIds(productIds);

      payload.customerId = defaultCustomer.id;
      payload.walkInLabel = (typeof payload.customerName === "string" && payload.customerName.trim().slice(0,100)) || storage.generateWalkInSaleLabel(
        saleProducts.map((p: any) => p.name),
        saleType,
        new Date()
      );

      if (!payload.notes) {
        payload.notes = `Unnamed ${saleType} walk-in sale`;
      }
    } else {
      payload.customerId = Number(payload.customerId);
      payload.walkInLabel = null;
    }

    // Validate customer AFTER assigning default if needed
    const customer = await storage.getCustomer(payload.customerId);
    if (!customer) {
      return res.status(404).json({ message: "Customer not found" });
    }
    if (!customer.isActive) return res.status(400).json({ message: "Ce client est désactivé. / This customer is deactivated." });

    const creditLimit = customer.creditLimit || "0";
    const currentBalance = customer.currentBalance || "0";

    let subtotalMinor = 0n;
    const requestedStock = new Map<number,bigint>();
    const saleItems: Omit<InsertSaleItem, "saleId">[] = [];

    for (const item of items) {
      const productId = Number(item.productId);
      const saleQuantity = Number(item.saleQuantity);
      const salesMethodId = Number(item.salesMethodId);

      if (!Number.isSafeInteger(productId) || productId<=0) {
        return res.status(400).json({ message: "Invalid productId in sale items" });
      }

      if (!Number.isSafeInteger(salesMethodId) || salesMethodId<=0) {
        return res.status(400).json({ message: `Invalid sales method for product ${productId}` });
      }

      if (!Number.isFinite(saleQuantity) || saleQuantity <= 0 || saleQuantity>1000000) {
        return res.status(400).json({
          message: `Invalid sale quantity for product ${productId}`,
        });
      }

      const product = await storage.getProduct(productId);
      if (!product || product.isActive === false || (saleShopId && product.shopId && product.shopId !== saleShopId)) {
        return res.status(404).json({
          message: `Product with ID ${productId} not found`,
        });
      }

      const salesMethod = await storage.getProductSalesMethodById(salesMethodId);
      if (!salesMethod || !salesMethod.isActive || salesMethod.productId !== productId) {
        return res.status(400).json({
          message: `Invalid pricing method for ${product.name}`,
        });
      }

      if (salesMethod.isActive === false) {
        return res.status(400).json({
          message: `Selected pricing method for ${product.name} is inactive`,
        });
      }

      const factor = resolveMethodFactorFromProduct(product, salesMethod.methodName, salesMethod.factor);
      if (!factor || isNaN(factor) || factor <= 0) {
        return res.status(400).json({
          message: `Invalid factor for pricing method ${salesMethod.methodName}`,
        });
      }

      let baseQuantity:bigint;try{baseQuantity=stockAmount(saleQuantity,factor.toFixed(6));}catch{return res.status(400).json({message:"Unsupported stock quantity precision"});}
      const quantity = Number(baseQuantity)/100;
      if (!Number.isFinite(quantity) || Math.abs(quantity*100-Math.round(quantity*100))>0.00001 || Math.abs(saleQuantity*100-Math.round(saleQuantity*100))>0.00001) return res.status(400).json({message:"Quantité non prise en charge : précision maximale de 0,01 unité"});

      if (!quantity || isNaN(quantity) || quantity <= 0) {
        return res.status(400).json({
          message: `Invalid converted stock quantity for ${product.name}`,
        });
      }

      const currentStock = await storage.getProductStock(productId,saleShopId ?? undefined);
      const cumulative = (requestedStock.get(productId)||0n)+baseQuantity;
      requestedStock.set(productId,cumulative);
      if (currentStock < 0 || scaled(currentStock) < cumulative) {
        return res.status(400).json({
          message: `Insufficient stock for ${product.name}. Available: ${currentStock} ${product.unit}, Requested: ${fixed(cumulative)} ${product.unit}`,
        });
      }

      // IMPORTANT: use selected customer type after fallback/default assignment
      const unitPrice = ["wholesale", "restaurant", "hotel"].includes(customer.type)
        ? parseFloat(salesMethod.wholesalePrice || "0")
        : parseFloat(salesMethod.retailPrice || "0");

      if (isNaN(unitPrice) || unitPrice < 0) {
        return res.status(400).json({
          message: `Invalid price for ${product.name} (${salesMethod.methodName})`,
        });
      }

      let lineMinor:bigint;try{lineMinor=lineAmount(saleQuantity,unitPrice);}catch{return res.status(400).json({message:"Unsupported line amount"});}
      subtotalMinor += lineMinor;
      if(subtotalMinor>MAX_AMOUNT_MINOR)return res.status(400).json({message:"Sale total exceeds limit"});

      saleItems.push({
        productId,
        quantity: fixed(baseQuantity),
        saleQuantity: saleQuantity.toString(),
        salesMethodId: salesMethod.id,
        salesMethodName: salesMethod.methodName,
        salesMethodFactor: factor.toString(),
        unitPrice: unitPrice.toString(),
        totalPrice: fixed(lineMinor),
        batchId: null,
      });
    }

    let amounts:ReturnType<typeof saleAmounts>;
    try{
      const discountText=String(discount||'0');
      const defaultTender=fixed(subtotalMinor-scaled(discountText));
      const pay=payment?{amount:payment.amount===undefined||payment.amount===null||String(payment.amount).trim()===''?defaultTender:String(payment.amount),method:(payment.paymentMethod||'cash') as PaymentMethod}:undefined;
      amounts=saleAmounts(subtotalMinor,discountText,pay,String(payload.expectedTotal));
    }catch(error){return res.status(error instanceof Error&&error.message==='SALE_TOTAL_CHANGED'?409:400).json({message:error instanceof Error&&error.message==='SALE_TOTAL_CHANGED'?"Le prix a changé. Actualisez le panier avant de payer.":"Montant ou remise invalide"});}
    const {change}=amounts;
    const balance=Number(amounts.balance);
    if (balance > 0 && customer.isDefault) return res.status(400).json({message:"Sélectionnez un client identifié pour une vente à crédit."});
    if (saleShopId && customer.shopId && customer.shopId !== saleShopId && !customer.isDefault) return res.status(400).json({message:"Client hors de la boutique active."});

    if (exceedsCreditLimit(currentBalance,creditLimit,scaled(amounts.balance))) {
      return res.status(400).json({
        message: `Credit limit exceeded. Limit: ${creditLimit}, Current Balance: ${currentBalance}, Requested credit: ${amounts.balance}`,
      });
    }

    const sale = await storage.createSale(
      {
        invoiceNumber: generateInvoiceNumber,
        checkoutRequestId: requestId,
        customerId: payload.customerId,
        walkInLabel: payload.walkInLabel || null,
        subtotal: amounts.subtotal,
        discount: amounts.discount,
        total: amounts.total,
        amountPaid: amounts.amountPaid,
        balance: amounts.balance,
        paymentStatus: amounts.paymentStatus,
        notes: payload.notes || null,
        createdBy: req.session.userId,
        shopId: saleShopId,
      },
      saleItems, { method:payment?.paymentMethod || "cash", reference:payment?.referenceNumber, notes:payment?`Tender ${amounts.tender} XOF; change ${change} XOF`:null, recordLedger:true }
    );

    try {
    await logActivity(
      req.session.userId,
      "created",
      "sale",
      sale.id,
      sale.invoiceNumber,
      req.ip
    );

    await storage.createNotification({
      type: "sale",
      title: "New Sale Created",
      message: `${saleDocumentTitle(sale,"en")} ${sale.invoiceNumber} created for ${payload.walkInLabel || customer.name || "customer"}`,
      userId: null,
      shopId: (sale as any).shopId ?? saleShopId ?? null,
      data: JSON.stringify({ entity: "sale", id: sale.id }),
    } as any);

    } catch (auditError) { console.error("Sale committed; audit notification failed",auditError); }
    res.status(201).json({...sale,change});
  } catch (error) {
    if (requestId) { const previous=await storage.getSaleByRequestId(requestId).catch(()=>undefined); if(await replyToReplay(previous))return; }
    console.error("Create sale error:", error);
    if(error instanceof Error && /Insufficient stock|Limite de crédit/.test(error.message)) return res.status(409).json({message:"Stock insuffisant ou limite de crédit dépassée. Actualisez la vente."});
    res.status((error as any).status || 500).json({ message: (error as any).status ? (error as Error).message : "Failed to create sale" });
  }
});

  // Get single sale with items
  app.get("/api/sales/:id/details", requireAuth, async (req, res) => {
    try {
      const sale = await storage.getSale(parseInt(req.params.id));
      if (!sale) {
        return res.status(404).json({ message: "Sale not found" });
      }
      const items = await invoiceItems(sale.id);
      const customer = await storage.getCustomer(sale.customerId);
      const [linked]=await db.select({id:orders.id}).from(orders).where(eq(orders.saleId,sale.id)).limit(1);
      res.json({
        ...sale, linkedOrderId:linked?.id, needsOrderReview:res.locals.needsOrderReview,
        items,
        customerName: sale.walkInLabel || customer?.name || "",
        customerIsDefault: !!customer?.isDefault,
        actualCustomerName: customer?.name || "",
        customerPhone: customer?.phone || "",
        customerType: customer?.type || ""
      });
    } catch (error) {
      res.status(500).json({ message: "Failed to get sale details" });
    }
  });

  function disabledCorrection(res:Response){
    return res.status(403).json({code:"CORRECTION_DISABLED",message:"Action désactivée par l’administrateur / Disabled by an administrator"});
  }
  app.post("/api/sales/:id/cancel",requireAuth,async(req,res)=>{
    if(!(await requireActionPermission(req,res,"sales.undo")))return;
    const reason=z.string().trim().min(3).max(300).safeParse(req.body.reason);
    if(!reason.success)return res.status(400).json({message:"Cancellation reason required"});
    const sale=await storage.getSale(Number(req.params.id));
    if(!sale||sale.updatedAt.toISOString()!==req.body.expectedUpdatedAt)
      return res.status(409).json({message:"Reload the sale before cancelling."});
    try {
      res.json(await storage.cancelUnpaidSale(sale,req.session.userId!,reason.data));
    }catch(e){
      const code=e instanceof Error?e.message:"";
      if(code==="CORRECTION_DISABLED")return disabledCorrection(res);
      res.status(409).json({code:code==="CORRECTION_EXPIRED"?code:"LOCKED",message:code==="CORRECTION_EXPIRED"?
        "Délai dépassé / Time limit reached":"Vente verrouillée. Vérifiez les paiements, la clôture et le stock. / Check payments, settlement and stock before cancelling."});
    }
  });

app.put("/api/sales/:id", requireAuth, async (req, res) => {
  try {
    if (!(await requireActionPermission(req, res, "sales.edit"))) return;
    const saleId = parseInt(req.params.id);
    const { customerId, discount, notes, items } = req.body;

    const existingSale = await storage.getSale(saleId);
    if (!existingSale) {
      return res.status(404).json({ message: "Sale not found" });
    }

    const [linkedOrder]=await db.select({id:orders.id}).from(orders).where(eq(orders.saleId,saleId)).limit(1);
    if(linkedOrder)return res.status(409).json({message:"Converted orders are locked"});
    if(existingSale.updatedAt.toISOString()!==req.body.expectedUpdatedAt)
      return res.status(409).json({message:"Rechargez la vente / Reload the sale before editing."});
    const currentUser = await storage.getUser(req.session.userId!);
    if (!currentUser) return res.status(401).json({ message: "User not found" });
    const orderShopId = existingSale.shopId;

    if (!Number.isSafeInteger(customerId) || !Array.isArray(items) || !items.length || items.length > 500)
      return res.status(400).json({message:"Invalid customer or empty sale"});
    if (!orderShopId) return res.sendStatus(409);
    const customer = await storage.getCustomer(customerId);
    if (!customer) {
      return res.status(404).json({ message: "Customer not found" });
    }

    if (!customer.isActive || (!customer.isDefault && customer.shopId !== existingSale.shopId && customerId!==existingSale.customerId)) return res.sendStatus(403);
    let subtotal = 0n;
    const saleItems: Omit<InsertSaleItem, "saleId">[] = [];

    for (const item of items) {
      const productId = Number(item?.productId);
      const saleQuantity = Number(item?.saleQuantity);
      const salesMethodId = Number(item?.salesMethodId);

      if (!productId || isNaN(productId)) {
        return res.status(400).json({ message: "Invalid productId in sale items" });
      }

      if (!salesMethodId || isNaN(salesMethodId)) {
        return res.status(400).json({
          message: `Invalid sales method for product ${productId}`,
        });
      }

      if (!saleQuantity || isNaN(saleQuantity) || saleQuantity <= 0) {
        return res.status(400).json({
          message: `Invalid sale quantity for product ${productId}`,
        });
      }

      const product = await storage.getProduct(productId);
      if (!product || product.shopId!==orderShopId || !product.isActive) {
        return res.status(404).json({
          message: `Product with ID ${productId} not found`,
        });
      }

      const salesMethod = await storage.getProductSalesMethodById(salesMethodId);
      if (!salesMethod || salesMethod.productId !== productId) {
        return res.status(400).json({
          message: `Invalid pricing method for ${product.name}`,
        });
      }

      if (salesMethod.isActive === false) {
        return res.status(400).json({
          message: `Selected pricing method for ${product.name} is inactive`,
        });
      }

      const factor = resolveMethodFactorFromProduct(product,salesMethod.methodName,salesMethod.factor);
      if (!factor || isNaN(factor) || factor <= 0) {
        return res.status(400).json({
          message: `Invalid factor for pricing method ${salesMethod.methodName}`,
        });
      }

      let quantity: bigint;
      try { quantity = stockAmount(String(item.saleQuantity),factor.toFixed(6)); }
      catch { return res.status(400).json({message:"Invalid stock quantity"}); }

      // Price comes directly from selected pricing method
      const unitPrice = ["wholesale", "restaurant", "hotel"].includes(customer.type)
        ? parseFloat(salesMethod.wholesalePrice || "0")
        : parseFloat(salesMethod.retailPrice || "0");

      if (isNaN(unitPrice) || unitPrice < 0) {
        return res.status(400).json({
          message: `Invalid price for ${product.name} (${salesMethod.methodName})`,
        });
      }

      let lineTotal: bigint;
      try { lineTotal = lineAmount(saleQuantity,unitPrice); }
      catch { return res.status(400).json({message:"Invalid line amount"}); }
      subtotal += lineTotal;
      saleItems.push({
        productId, quantity: fixed(quantity), saleQuantity: fixed(scaled(saleQuantity)),
        salesMethodId, salesMethodName: salesMethod.methodName, salesMethodFactor: factor.toString(),
        unitPrice: fixed(scaled(unitPrice)), totalPrice: fixed(lineTotal), batchId: null,
      });
    }

    if(typeof req.body.expectedTotal!=="string")return res.status(400).json({message:"Expected total required"});
    let amounts:ReturnType<typeof revisedSaleAmounts>;
    try {
      amounts = revisedSaleAmounts(subtotal,String(discount ?? "0"),existingSale.amountPaid,req.body.expectedTotal);
    } catch (error) {
      if(error instanceof Error && error.message==="SALE_TOTAL_CHANGED")
        return res.status(409).json({code:"PRICES_CHANGED",message:"Actualisez les prix / Refresh prices before saving."});
      return res.status(400).json({message:"Check discount, prices and payments already recorded"});
    }
    const sale = await storage.reviseSale(currentUser.id, existingSale, saleItems, {
      customerId, notes, subtotal: amounts.subtotal, discount: amounts.discount,
      total: amounts.total, balance: amounts.balance, paymentStatus: amounts.paymentStatus,
    });

    await logActivity(
      req.session.userId,
      "updated",
      "sale",
      saleId,
      existingSale.invoiceNumber,
      req.ip
    );

    await storage.createNotification({
      type: "sale",
      title: "Sale Updated",
      message: `${saleDocumentTitle(sale,"en")} ${existingSale.invoiceNumber} was updated successfully`,
      userId: null,
      shopId: (existingSale as any).shopId ?? null,
      data: JSON.stringify({ entity: "sale", id: saleId }),
    } as any).catch(error=>console.error("Sale saved, notification failed",error));

    res.json(sale);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Insufficient stock")) return res.status(409).json({message:error.message});
    if(error instanceof Error && error.message==="CORRECTION_DISABLED")return disabledCorrection(res);
    if(error instanceof Error && error.message==="CORRECTION_EXPIRED")return res.status(409).json({message:"Délai dépassé / Time limit reached"});
    if(error instanceof Error && /^(SALE_EDIT_|Insufficient stock)/.test(error.message))return res.status(409).json({message:"Vérifiez la clôture, le stock et le solde / Check settlement, stock and balance."});
    console.error("Update sale error:", error);
    res.status(500).json({ message: "Failed to update sale" });
  }
});

  // Payments
  app.get("/api/payments", requireAuth, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const shopScope = await resolveRequestedShopId(req, currentUser);
      const payments = await storage.getAllPayments(shopScope);
      res.json(payments);
    } catch (error) {
      res.status(500).json({ message: "Failed to get payments" });
    }
  });

  app.post("/api/payments", requireAuth, async (req, res) => {
    try {
      if (!(await requireActionPermission(req, res, "payments.create"))) return;
      const { saleId, amount, paymentMethod, referenceNumber, notes, expectedBalance } = req.body;
      if(typeof expectedBalance!=="string" || !/^\d{1,8}(?:\.\d{1,2})?$/.test(expectedBalance))return res.status(400).json({message:"Reload the invoice before recording payment"});
      const currentUser = await storage.getUser(req.session.userId!);
      if (!currentUser) return res.status(401).json({ message: "User not found" });

      const parsedSaleId = Number(saleId);
      if (!Number.isInteger(parsedSaleId) || parsedSaleId <= 0) {
        return res.status(400).json({ message: "A valid sale invoice is required" });
      }

      const parsedAmount=z.union([z.string(),z.number()]).safeParse(amount);
      if(!parsedAmount.success||!/^\d{1,8}(?:\.\d{1,2})?$/.test(String(parsedAmount.data)))return res.status(400).json({message:"Invalid payment amount"});
      const paymentAmount = Number(scaled(String(parsedAmount.data)))/100;
      if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
        return res.status(400).json({ message: "Payment amount must be greater than zero" });
      }

      const allowedPaymentMethods = new Set(["cash", "mobile_money", "bank_transfer", "cheque"]);
      const normalizedPaymentMethod = String(paymentMethod || "cash");
      if (!allowedPaymentMethods.has(normalizedPaymentMethod)) {
        return res.status(400).json({ message: "Invalid payment method" });
      }

      if(normalizedPaymentMethod!=="cash"&&(typeof referenceNumber!=="string"||!referenceNumber.trim()||referenceNumber.length>100))return res.status(400).json({message:"Verified payment reference required"});
      const sale = await storage.getSale(parsedSaleId);
      if (!sale) {
        return res.status(404).json({ message: "Sale not found" });
      }

      if(!isAdminLikeRole(currentUser.role)&&(!currentUser.shopId||sale.shopId!==currentUser.shopId))return res.status(403).json({message:"Invoice outside your branch"});
      if ((sale as any).shopId) {
        const requestedShopId = await resolveRequestedShopId(req, currentUser);
        if ((!isAdminLikeRole(currentUser.role)&&!requestedShopId)||(requestedShopId && requestedShopId !== (sale as any).shopId)) {
          return res.status(403).json({ message: "You cannot record payment for another shop's sale" });
        }
      }

      if (await needsOrderReview(sale.id)) return res.status(409).json({message:"Vérifiez la commande associée / Check the linked order"});
      const outstandingBalance = Math.max(0, safeMoney(sale.balance));
      if (outstandingBalance <= 0 || sale.paymentStatus === "paid") {
        return res.status(400).json({ message: "This invoice is already fully paid" });
      }

      if (paymentAmount - outstandingBalance > 0.005) {
        return res.status(400).json({
          message: `Payment cannot exceed the outstanding balance of XOF ${outstandingBalance.toFixed(2)}`,
        });
      }

      const payment = await storage.createPayment({
        saleId: parsedSaleId,
        customerId: sale.customerId,
        amount: paymentAmount.toFixed(2),
        paymentMethod: normalizedPaymentMethod as any,
        referenceNumber: referenceNumber || null,
        notes: notes || null,
        receivedBy: req.session.userId,
        shopId: (sale as any).shopId || await resolveWriteShopId(req, currentUser),
      }, {expectedBalance});

      try {
      const customer = await storage.getCustomer(sale.customerId);

      await logActivity(
        req.session.userId,
        "recorded payment",
        "payment",
        payment.id,
        `${paymentAmount.toFixed(2)} XOF for ${sale.invoiceNumber}`,
        req.ip
      );

      await storage.createNotification({
        type: "payment",
        title: "Payment Received",
        message: `${paymentAmount.toFixed(2)} XOF received from ${customer?.name || "customer"} for invoice ${sale.invoiceNumber}`,
        userId: null,
        shopId: (payment as any).shopId ?? (sale as any).shopId ?? null,
        data: JSON.stringify({ entity: "payment", id: payment.id, saleId: parsedSaleId }),
      } as any);

      } catch (e) { console.error("Payment committed; audit notification failed"); }
      const updatedSale = await storage.getSale(parsedSaleId);
      res.status(201).json({ payment, sale: updatedSale });
    } catch (error) {
      console.error("Create payment error:", error);
      const message = error instanceof Error ? error.message : "Failed to record payment";
      res.status(message === "INVOICE_BALANCE_CHANGED" ? 409 : 400).json({ message:message === "INVOICE_BALANCE_CHANGED" ? "Invoice balance changed. Check payment history before retrying." : message });
    }
  });

  // Orders
  // Guest catalogue: public fields only, no cost, wholesale price, stock count or internal branch ID.
  const storefrontEnabled = () => process.env.ENABLE_PUBLIC_STOREFRONT === "true" || process.env.ENABLE_GUEST_ORDERS === "true";
  const guestOrdersEnabled = () => process.env.ENABLE_GUEST_ORDERS === "true";
  const deliveryEnabled = () => process.env.ENABLE_GUEST_DELIVERY === "true";
  const orderNumberForToken = (token: string) => "QR-"+crypto.createHash("sha256").update(token.toLowerCase()).digest("hex").slice(0,24).toUpperCase();
  const guestCatalog = async (ids?: number[]) => {
    // GET requests must not create a branch or modify any records.
    const [branch] = await db.select({id:shops.id,location:shops.location}).from(shops).where(and(eq(shops.isDefault,true),eq(shops.isActive,true))).limit(1);
    if (!branch) throw new Error("No active default shop configured");
    const shopId=branch.id;
    const list=await db.select().from(products).where(and(eq(products.shopId,shopId),eq(products.isActive,true),...(ids?[inArray(products.id,ids)]:[]))).orderBy(asc(products.name));
    const visibility=list.length?await db.select({key:settings.key,value:settings.value}).from(settings).where(inArray(settings.key,list.map(p=>`storefront_product_visible_${p.id}`))):[];
    const hidden=new Set(visibility.filter(s=>s.value==="false").map(s=>s.key));
    const visible=list.filter(p=>!hidden.has(`storefront_product_visible_${p.id}`));
    const productIds=visible.map(p=>p.id);
    const balances=productIds.length?await db.select({productId:inventoryBatches.productId,stock:sql<string>`COALESCE(SUM(${inventoryBatches.remainingQuantity}),0)`}).from(inventoryBatches).where(and(eq(inventoryBatches.shopId,shopId),inArray(inventoryBatches.productId,productIds))).groupBy(inventoryBatches.productId):[];
    const methods=productIds.length?await db.select().from(productSalesMethods).where(and(inArray(productSalesMethods.productId,productIds),eq(productSalesMethods.isActive,true))).orderBy(desc(productSalesMethods.isDefault),asc(productSalesMethods.methodName)):[];
    const stockByProduct=new Map(balances.map(b=>[b.productId,b.stock]));
    const methodsByProduct=new Map<number,typeof methods>();
    for(const m of methods){const group=methodsByProduct.get(m.productId)||[];group.push(m);methodsByProduct.set(m.productId,group);}
    return {shopId, items:visible.filter(p=>!['fruit','vegetable'].includes(p.category)).map(p=>({id:p.id,name:p.name,category:p.category,description:p.description,sku:p.sku,imageUrl:p.imageUrl,unit:p.unit,createdAt:p.createdAt,stock:stockByProduct.get(p.id)||'0',methods:(methodsByProduct.get(p.id)||[]).map(m=>({id:m.id,name:m.methodName,price:m.retailPrice,factor:resolveMethodFactorFromProduct(p,m.methodName,m.factor).toFixed(6)}))}))};
  };
  function publicImage(value: string | null) {
    if(!value) return null;
    if(value.startsWith('/objects/uploads/')&&isPublicImageName(value.slice('/objects/uploads/'.length))) return value;
    try {const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password?url.href:null;} catch{return null;}
  }
  // The logo chosen in Settings, for the whole application. Without one, the original logo.
  const savedLogo = async () => { try { return (await storage.getSetting("business_logo"))?.value || undefined; } catch { return undefined; } };
  app.get("/brand/:name", async (req, res) => {
    const { name } = req.params;
    if (!isBrandImage(name)) return res.sendStatus(404);
    const value = await savedLogo(), image = brandImage(name, value);
    if (!image) return res.sendStatus(404);
    res.set({ "Cache-Control": "no-cache", ETag: `"${brandVersion(value) || "original"}-${name}"` }).type("png");
    return req.fresh ? res.status(304).end() : res.send(image);
  });
  app.get(["/staff.webmanifest", "/shop.webmanifest"], async (req, res, next) => {
    const manifest = brandManifest(req.path.startsWith("/staff") ? "staff" : "shop", await savedLogo());
    return manifest ? res.set("Cache-Control", "no-cache").type("application/manifest+json").send(manifest) : next();
  });
  app.get("/api/guest/config", async (_req,res)=>{
    if(!storefrontEnabled())return res.status(503).json({message:"Storefront disabled"});
    try {
      const settings=await storage.getAllSettings();
      const map=new Map(settings.map(s=>[s.key,s.value]));
      const name=cleanLegacyReceiptSetting(map.get('business_name'),'Diallo & Frères');
      const address=cleanLegacyReceiptSetting(map.get('business_address'),'Sangalkam, Sénégal');
      const rawPhone=map.get('business_phone') ?? buildReceiptBusinessProfile(settings).phone;
      const digits=whatsappNumber(rawPhone);
      const phone=digits ? '+'+digits : '';
      res.json({name,address,phone,logo:logoData(map.get("business_logo")) || "/logo.png",openingHours:(map.get('business_opening_hours')||'').slice(0,160),ordersEnabled:guestOrdersEnabled(),deliveryEnabled:deliveryEnabled()});
    } catch {res.status(503).json({message:"Store information unavailable"});}
  });
  app.get("/api/guest/catalog", async (_req,res)=>{
    if(!storefrontEnabled())return res.status(503).json({message:"Storefront disabled"});
    try {
      const {items}=await guestCatalog();
      res.json(items.map(({stock,methods,...p})=>({...p,imageUrl:publicImage(p.imageUrl),available:Number(stock)>0&&methods.some(m=>Number(m.factor)>0&&Number(m.factor)<=Number(stock)),methods:methods.filter(m=>Number(m.price)>=0&&Number(m.factor)>0).map(({factor,price,...m})=>({...m,price:Number(price),available:Number(factor)<=Number(stock)}))})));
    } catch {res.status(503).json({message:"Catalogue unavailable"});}
  });
  async function guestOrderSummary(orderNumber:string){
    const [order]=await db.select({id:orders.id,orderNumber:orders.orderNumber,status:orders.status,totalAmount:orders.totalAmount,createdAt:orders.createdAt,amountPaid:sales.amountPaid,balance:sales.balance,hasSale:sql<boolean>`(${orders.saleId} IS NOT NULL)`}).from(orders).leftJoin(sales,linkedOrderInvoice()).where(eq(orders.orderNumber,orderNumber)).limit(1);
    if(!order || (order.hasSale && order.balance == null))return null;
    const lines=await db.select({name:products.name,quantity:orderItems.saleQuantity,unit:orderItems.salesMethodName,unitPrice:orderItems.unitPrice,total:orderItems.totalPrice}).from(orderItems).leftJoin(products,eq(orderItems.productId,products.id)).where(eq(orderItems.orderId,order.id)).orderBy(asc(orderItems.id));
    const {id,...publicOrder}=order;
    return {...publicOrder,items:lines.map(line=>({...line,name:line.name||'Article'}))};
  }
  // A random UUID is the private tracking token. Only the hashed reference is stored.
  // POST keeps the token out of request URLs, server access logs and referrer headers.
  app.post("/api/guest/track", async (req,res)=>{
    const token=z.string().uuid().safeParse(req.body?.token);
    if(!token.success)return res.status(400).json({message:"Invalid tracking code"});
    try {
      const order=await guestOrderSummary(orderNumberForToken(token.data));
      if(!order)return res.status(404).json({message:"Order not found"});
      return res.json(order);
    } catch {return res.status(503).json({message:"Tracking unavailable"});}
  });
  app.post("/api/guest/orders", async (req,res)=>{
    if(!guestOrdersEnabled())return res.status(503).json({message:"Guest ordering disabled"});
    const parsed=z.object({requestId:z.string().uuid(),name:z.string().trim().min(1).max(100),phone:z.string().trim().max(30).optional(),fulfillment:z.enum(['collection','delivery']).default('collection'),address:z.string().trim().max(250).optional(),notes:z.string().trim().max(500).optional(),website:z.string().max(0).optional(),items:z.array(z.object({productId:z.number().int().positive(),methodId:z.number().int().positive(),qty:z.number().finite().positive().max(10000)})).min(1).max(40)}).safeParse(req.body);
    if(!parsed.success)return res.status(400).json({message:"Invalid order details"});
    const input=parsed.data;
    const orderNumber=orderNumberForToken(input.requestId);
    try {
      const [previous]=await db.select({orderNumber:orders.orderNumber,status:orders.status,totalAmount:orders.totalAmount}).from(orders).where(eq(orders.orderNumber,orderNumber));
      if(previous){
        const summary=await guestOrderSummary(orderNumber);
        return summary ? res.json(summary) : res.status(409).json({message:"Please contact the shop to check your order."});
      }
    if(input.fulfillment==='delivery'&&(!deliveryEnabled()||!input.address||!input.phone||input.phone.replace(/\D/g,'').length<9))return res.status(400).json({message:"Delivery requires a valid phone number and address"});

      const {shopId,items}=await guestCatalog([...new Set(input.items.map(l=>l.productId))]);
      const used=new Map<number,bigint>();let total=0n;const lines: Omit<InsertOrderItem, "orderId">[] = [];
      for(const line of input.items){
        const p=items.find(p=>p.id===line.productId);const m=p?.methods.find(m=>m.id===line.methodId);
        if(!p||!m)return res.status(409).json({message:"Product unavailable"});
        let qty:bigint,amount:bigint;
        try{qty=stockAmount(line.qty,m.factor);amount=lineAmount(line.qty,m.price);}catch{return res.status(409).json({message:"Unsupported quantity or price"});}
        const prior=used.get(p.id)||0n;
        if(prior+qty>scaled(p.stock))return res.status(409).json({message:"Quantity unavailable"});
        used.set(p.id,prior+qty);total+=amount;
        if(total>MAX_AMOUNT_MINOR)return res.status(400).json({message:"Order total exceeds limit"});
        lines.push({productId:p.id,quantity:fixed(qty),saleQuantity:fixed(scaled(line.qty)),salesMethodId:m.id,salesMethodName:m.name,salesMethodFactor:m.factor,unitPrice:m.price,totalPrice:fixed(amount)});
      }
      const result=await db.transaction(async tx=>{
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${orderNumber}))`);
        const [existing]=await tx.select({id:orders.id,orderNumber:orders.orderNumber,status:orders.status,totalAmount:orders.totalAmount}).from(orders).where(eq(orders.orderNumber,orderNumber));
        if(existing)return {order:existing,created:false};
        const {customer:c}=await findOrCreateCustomer(tx,{name:input.name,phone:input.phone||"",type:"retail",shopId,notes:"QR guest"});
        const [o]=await tx.insert(orders).values({orderNumber,customerId:c.id,shopId,status:"pending",notes:`QR guest order - ${input.fulfillment} - payment at cashier${input.notes?' | '+input.notes:''}`,deliveryAddress:input.fulfillment==='delivery'?input.address:null,totalAmount:fixed(total)}).returning();
        await tx.insert(orderItems).values(lines.map(l=>({...l,orderId:o.id})));
        return {order:o,created:true};
      });
      if(result.created)await createNotification('order','Nouvelle commande en ligne',`Commande ${orderNumber}`,undefined,shopId,{entity:'order',id:result.order.id,source:'guest'});
      const summary=await guestOrderSummary(orderNumber);
      if (!summary) return res.status(409).json({message:"Please contact the shop to check your order."});
      res.status(result.created?201:200).json(summary);
    }catch(e){console.error("Guest order failed",(e as NodeJS.ErrnoException).code||"unknown");res.status(500).json({message:"Order could not be recorded"});}
  });
  app.get("/api/orders/qr-poster", requireAuth, async(req,res)=>{
    try {
      const url=publicShopUrl(publicOrigin(process.env.PUBLIC_APP_URL)??undefined);
      const svg=posterSvg(url,buildReceiptBusinessProfile(await receiptSettings()));
      res.set("Cache-Control","private, no-store");
      if (req.query.format==="png" || req.query.format==="svg") {
        if(!url)return res.status(503).send("Configure PUBLIC_APP_URL with the shop HTTPS domain.");
        if(req.query.format==="svg")return res.attachment("diallo-freres-qr.svg").type("svg").send(svg);
        return res.attachment("diallo-freres-qr.png").type("png").send(await renderShopPosterPng(svg));
      }
      res.type("html").send(posterPage(svg,!!url,req.query.paper==="a3"?"A3":"A4"));
    } catch {res.status(500).send("QR unavailable");}
  });
  // Staff-only scan lookup: reference is not the customer's private tracking token.
  app.post('/api/orders/scan',requireAuth,async(req,res)=>{
    try {
      const code=typeof req.body?.code==='string'?parseOrderScan(req.body.code):null;
      if(!code)return res.status(400).json({message:'Invalid order QR code'});
      const user=await storage.getUser(req.session.userId!);
      if(!user?.isActive)return res.status(403).json({message:'Access denied'});
      const scope=await resolveRequestedShopId(req,user);
      if(!scope&&!isAdminLikeRole(user.role))return res.status(404).json({message:"Order not found"});
      const [order]=await db.select({id:orders.id}).from(orders).where(and(eq(orders.orderNumber,code),...(scope?[eq(orders.shopId,scope)]:[]))).limit(1);
      if(!order)return res.status(404).json({message:'Order not found'});
      res.json(order);
    }catch {res.status(500).json({message:'Scan lookup failed'});}
  });
  // All staff order detail/action routes must be scoped, including print and PDF.
  app.use('/api/orders/:id', async (req,res,next)=>{
    if(!/^\d+$/.test(req.params.id)||!Number.isSafeInteger(Number(req.params.id)))return res.status(404).json({message:'Order not found'});
    try {
      const user=await storage.getUser(req.session.userId!);
      const order=await storage.getOrder(Number(req.params.id));
      if(!user||!user.isActive||!order||(!isAdminLikeRole(user.role)&&(!user.shopId||order.shopId!==user.shopId)))return res.status(404).json({message:'Order not found'});
      const scope=await resolveRequestedShopId(req,user);
      if(scope&&order.shopId!==scope)return res.status(404).json({message:'Order not found in selected branch'});
      next();
    } catch(error){next(error);}
  });
  app.get("/api/orders", requireAuth, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      if (!currentUser) return res.status(401).json({ message: "User not found" });
      const shopScope = await resolveRequestedShopId(req, currentUser);
      if(!isAdminLikeRole(currentUser.role)&&!shopScope)return res.status(403).json({message:"No active branch assigned"});
      const orders = await storage.getAllOrders(shopScope);
      res.json(orders);
    } catch (error) {
      res.status(500).json({ message: "Failed to get orders" });
    }
  });

  
  app.get("/api/orders/:id/details", requireAuth, async (req, res) => {
    try {
      const orderId = parseInt(req.params.id);
      const order = await storage.getOrderWithDetails(orderId);
      if (!order) {
        return res.status(404).json({ message: "Order not found" });
      }
      res.json(order);
    } catch (error) {
      console.error("Get order details error:", error);
      res.status(500).json({ message: "Failed to get order details" });
    }
  });

  // Get single order with details - MOVE THIS UP BEFORE PUT ROUTE
  app.get("/api/orders/:id", requireAuth, async (req, res) => {
    try {
      const orderId = parseInt(req.params.id);
      const order = await storage.getOrderWithDetails(orderId);
      if (!order) {
        return res.status(404).json({ message: "Order not found" });
      }
      res.json(order);
    } catch (error) {
      console.error("Get order details error:", error);
      res.status(500).json({ message: "Failed to get order details" });
    }
  });

  
  app.post("/api/orders", requireAuth, async (req, res) => {
  try {
    if (!(await requireActionPermission(req, res, "orders.create"))) return;
    const {
      customerId,
      status,
      scheduledDate,
      deliveryAddress,
      deliveryNotes,
      notes,
      items,
    } = req.body;
    let parsedDate: Date | null;
    try { parsedDate=orderScheduledDate(scheduledDate); } catch { return res.status(400).json({message:"Invalid scheduled collection date"}); }

    const actor=await storage.getUser(req.session.userId!);
    if(!actor||(!isAdminLikeRole(actor.role)&&!await getActiveShopOrNull(actor.shopId??undefined)))return res.status(403).json({message:'No active branch assigned'});
    const orderShopId = await resolveWriteShopId(req, actor) ?? await getDefaultShopId();
    const key=z.string().uuid().safeParse(req.body.checkoutRequestId);
    if(req.body.checkoutRequestId!=null&&!key.success)return res.status(400).json({message:'Invalid order request ID'});
    const manualNumber='ORD-'+(key.success?crypto.createHash('sha256').update(`${actor.id}:${orderShopId}:${key.data}`).digest('hex').slice(0,24).toUpperCase():crypto.randomBytes(12).toString('hex').toUpperCase());
    const [previous]=await db.select().from(orders).where(eq(orders.orderNumber,manualNumber));
    if(previous){
      // A retry returns the saved order only if it is the same one. A cart changed after a lost answer is not.
      let same=false;
      try{same=previous.customerId===Number(customerId)&&saleLineSignature(items)===saleLineSignature(await storage.getOrderItems(previous.id));}catch{/* not comparable */}
      return same?res.status(200).json({...previous,replayed:true}):res.status(409).json({code:'ORDER_ALREADY_SAVED',message:`La commande ${previous.orderNumber} est déjà enregistrée avec un autre contenu. Ouvrez-la avant d’en créer une nouvelle. / Order ${previous.orderNumber} is already saved with different contents. Open it before creating another.`});
    }
    if(!Array.isArray(items)||items.length===0||items.length>100||!['pending','confirmed','processing','delivered'].includes(status||'pending'))return res.status(400).json({message:'Invalid order details'});
    const customer = await storage.getCustomer(customerId);
    if (!customer || !customer.isActive || customer.shopId !== orderShopId || customer.isDefault) {
      return res.status(404).json({ message: "Customer not found" });
    }

    let totalAmount = 0n;
    const orderItemsData: Omit<InsertOrderItem, 'orderId'>[] = [];

    for (const item of items) {
      const productId = Number(item.productId);
      const saleQuantity = Number(item.saleQuantity);
      const salesMethodId = Number(item.salesMethodId);


      if (!Number.isSafeInteger(productId) || productId <= 0) {
        return res.status(400).json({ message: "Invalid product selected" });
      }

      if (!saleQuantity || isNaN(saleQuantity) || saleQuantity <= 0) {
        return res.status(400).json({ message: "Invalid quantity entered" });
      }

      if (!Number.isSafeInteger(salesMethodId) || salesMethodId <= 0) {
        return res.status(400).json({ message: "Sales method is required" });
      }

      const product = await storage.getProduct(productId);
      if (!product || !product.isActive || product.shopId !== orderShopId) {
        return res.status(404).json({ message: `Product with ID ${productId} not found` });
      }

      const method = await storage.getProductSalesMethodById(salesMethodId);
      if (!method || !method.isActive || method.productId !== productId) {
        return res.status(400).json({
          message: `Invalid sales method selected for ${product.name}`,
        });
      }

      const factor = resolveMethodFactorFromProduct(product, method.methodName, method.factor);
      const quantity = getStockQuantityFromFactor(factor, saleQuantity);

      if (quantity <= 0) {
        return res.status(400).json({
          message: `Invalid converted quantity for ${product.name}`,
        });
      }

      const unitPrice = ["wholesale", "restaurant", "hotel"].includes(customer.type) ? method.wholesalePrice : method.retailPrice;
      let lineTotal:bigint,baseQty:bigint;
      try {baseQty=stockAmount(saleQuantity,factor.toFixed(6));lineTotal=lineAmount(saleQuantity,unitPrice);}catch{return res.status(400).json({message:'Unsupported quantity or price'});}
      totalAmount += lineTotal;
      if(totalAmount>MAX_AMOUNT_MINOR)return res.status(400).json({message:'Order total exceeds limit'});

      orderItemsData.push({
        productId,
        batchId: null,
        quantity: fixed(baseQty),
        saleQuantity: saleQuantity.toString(),
        salesMethodId: method.id,
        salesMethodName: normalizeMethodLabel(method.methodName),
        salesMethodFactor: factor.toString(),
        unitPrice: unitPrice.toString(),
        totalPrice: fixed(lineTotal),
      });
    }

    const [createdOrder] = await Promise.all([
      storage.createOrder(
        {
          orderNumber: manualNumber,
          customerId,
          status: status || "pending",
          totalAmount: fixed(totalAmount),
          scheduledDate: parsedDate,
          deliveryAddress: deliveryAddress || null,
          deliveryNotes: deliveryNotes || null,
          notes: notes || null,
          createdBy: req.session.userId,
          shopId: orderShopId,
        },
        orderItemsData
      ),
    ]);

    await logActivity(
      req.session.userId,
      "created",
      "order",
      createdOrder.id,
      createdOrder.orderNumber,
      req.ip
    );

    await storage.createNotification({
      type: "order",
      title: "New Order Created",
      message: `Order ${createdOrder.orderNumber} created for ${customer.name}`,
      userId: null,
      shopId: (createdOrder as any).shopId ?? orderShopId ?? null,
      data: JSON.stringify({ entity: "order", id: createdOrder.id }),
    } as any);

    res.status(201).json(createdOrder);
  } catch (error) {
    console.error("Create order error:", error);
    res.status((error as any).status || 500).json({ message: (error as any).status ? (error as Error).message : "Failed to create order" });
  }
});

  // PUT update order - This is the main update endpoint
  app.put("/api/orders/:id", requireAuth, async (req, res) => {
  try {
    if (!(await requireActionPermission(req, res, "orders.edit"))) return;
    const orderId = parseInt(req.params.id);
    const {
      customerId,
      status,
      scheduledDate,
      deliveryAddress,
      deliveryNotes,
      notes,
      items,
    } = req.body;
    let parsedDate: Date | null;
    try { parsedDate=orderScheduledDate(scheduledDate); } catch { return res.status(400).json({message:"Invalid scheduled collection date"}); }

    const existingOrder = await storage.getOrder(orderId);
    if (!existingOrder) {
      return res.status(404).json({ message: "Order not found" });
    }

    const actor=await storage.getUser(req.session.userId!);
    const orderShopId=existingOrder.shopId;
    if(!actor||!orderShopId||existingOrder.saleId||['completed','cancelled'].includes(existingOrder.status))return res.status(409).json({message:'Order is locked'});
    if(!Array.isArray(items)||items.length===0||items.length>100||!['pending','confirmed','processing','delivered'].includes(status||'pending'))return res.status(400).json({message:'Invalid order details'});
    const customer = await storage.getCustomer(customerId);
    if (!customer || !customer.isActive || customer.shopId !== orderShopId || customer.isDefault) {
      return res.status(404).json({ message: "Customer not found" });
    }

    let totalAmount = 0n;
    const orderItemsData: InsertOrderItem[] = [];

    for (const item of items) {
      const productId = Number(item.productId);
      const saleQuantity = Number(item.saleQuantity);
      const salesMethodId = Number(item.salesMethodId);


      if (!Number.isSafeInteger(productId) || productId <= 0) {
        return res.status(400).json({ message: "Invalid product selected" });
      }

      if (!saleQuantity || isNaN(saleQuantity) || saleQuantity <= 0) {
        return res.status(400).json({ message: "Invalid quantity entered" });
      }

      if (!Number.isSafeInteger(salesMethodId) || salesMethodId <= 0) {
        return res.status(400).json({ message: "Sales method is required" });
      }

      const product = await storage.getProduct(productId);
      if (!product || !product.isActive || product.shopId !== orderShopId) {
        return res.status(404).json({ message: `Product with ID ${productId} not found` });
      }

      const method = await storage.getProductSalesMethodById(salesMethodId);
      if (!method || !method.isActive || method.productId !== productId) {
        return res.status(400).json({
          message: `Invalid sales method selected for ${product.name}`,
        });
      }

      const factor = resolveMethodFactorFromProduct(product, method.methodName, method.factor);
      const quantity = getStockQuantityFromFactor(factor, saleQuantity);

      if (quantity <= 0) {
        return res.status(400).json({
          message: `Invalid converted quantity for ${product.name}`,
        });
      }

      const unitPrice = ["wholesale", "restaurant", "hotel"].includes(customer.type) ? method.wholesalePrice : method.retailPrice;
      let lineTotal:bigint,baseQty:bigint;
      try {baseQty=stockAmount(saleQuantity,factor.toFixed(6));lineTotal=lineAmount(saleQuantity,unitPrice);}catch{return res.status(400).json({message:'Unsupported quantity or price'});}
      totalAmount += lineTotal;
      if(totalAmount>MAX_AMOUNT_MINOR)return res.status(400).json({message:'Order total exceeds limit'});

      orderItemsData.push({
        orderId,
        productId,
        batchId: null,
        quantity: fixed(baseQty),
        saleQuantity: saleQuantity.toString(),
        salesMethodId: method.id,
        salesMethodName: normalizeMethodLabel(method.methodName),
        salesMethodFactor: factor.toString(),
        unitPrice: unitPrice.toString(),
        totalPrice: fixed(lineTotal),
      });
    }

    if(req.body.expectedTotal!==fixed(totalAmount))
      return res.status(409).json({code:"PRICES_CHANGED",message:"Actualisez les prix / Refresh prices before saving."});
    const updatedOrder = await storage.replaceOrderAtomically(orderId, {
      customerId,
      status: status || "pending",
      totalAmount: fixed(totalAmount),
      scheduledDate: parsedDate,
      deliveryAddress: deliveryAddress || null,
      deliveryNotes: deliveryNotes || null,
      notes: notes || null,
    },orderItemsData,actor.shopId,isAdminLikeRole(actor.role),req.body.expectedUpdatedAt);

    await logActivity(
      req.session.userId,
      "updated",
      "order",
      orderId,
      existingOrder.orderNumber,
      req.ip
    );

    await storage.createNotification({
      type: "order",
      title: "Order Updated",
      message: `Order ${existingOrder.orderNumber} was updated`,
      userId: null,
      shopId: (existingOrder as any).shopId ?? null,
      data: JSON.stringify({ entity: "order", id: orderId }),
    } as any).catch(error=>console.error("Order saved, notification failed",error));

    res.json(updatedOrder);
  } catch (error) {
    if(error instanceof Error && error.message==="CORRECTION_DISABLED")return disabledCorrection(res);
    if(error instanceof Error && ["CORRECTION_EXPIRED","ORDER_STATUS_LOCKED","ORDER_CHANGED"].includes(error.message))return res.status(409).json({message:"Commande modifiée ou délai dépassé / Order changed or time limit reached"});
    console.error("Update order error:", error);
    res.status((error as any).status || 500).json({ message: (error as any).status ? (error as Error).message : "Failed to update order" });
  }
});

  const orderCancellation=z.object({reason:z.string().trim().min(3).max(300),expectedUpdatedAt:z.string().datetime()});
  // Confirmation is not a stock deduction. Conversion validates actual stock under row locks.
  app.patch('/api/orders/:id/status',requireAuth,async(req,res)=>{
    try{
      if(!(await requireActionPermission(req,res,'orders.edit')))return;
      const user=await storage.getUser(req.session.userId!);
      const status=z.enum(['pending','confirmed','processing','delivered','cancelled']).safeParse(req.body.status);
      if(!status.success)return res.status(400).json({message:'Invalid status; complete via sale conversion'});
      if(status.data==='cancelled'&&!(await requireActionPermission(req,res,'orders.cancel')))return;
      const cancellation=status.data==='cancelled'?{...orderCancellation.parse(req.body),actorId:user!.id}:undefined;
      const order=await storage.changeOrderStatus(Number(req.params.id),status.data,user!.shopId,isAdminLikeRole(user!.role),cancellation);
      if(!cancellation)await logActivity(user!.id,'updated status','order',order.id,order.orderNumber,req.ip);
      res.json(order);
    }catch(e){if(e instanceof Error&&e.message==="CORRECTION_DISABLED")return disabledCorrection(res);
      res.status(409).json({message:'Order cannot be updated or legacy reservation needs reconciliation'});}
  });
  // Keep history and guest tracking intact: DELETE cancels an unconverted order.
  app.delete('/api/orders/:id',requireAuth,async(req,res)=>{
    try{
      if(!(await requireActionPermission(req,res,'orders.cancel')))return;
      const user=await storage.getUser(req.session.userId!);
      const data=orderCancellation.safeParse(req.body);
      if(!data.success)return res.status(400).json({message:"Vérifiez la commande et le motif / Review the order and cancellation reason"});
      const order=await storage.changeOrderStatus(Number(req.params.id),'cancelled',user!.shopId,isAdminLikeRole(user!.role),
        {...data.data,actorId:user!.id});
      res.json({message:'Order cancelled',order});
    }catch(e){if(e instanceof Error&&e.message==="CORRECTION_DISABLED")return disabledCorrection(res);
      res.status(409).json({message:e instanceof Error&&e.message==="CORRECTION_EXPIRED"?
      "Délai dépassé / Time limit reached":"Actualisez la commande avant de réessayer / Refresh the order before retrying"});}
  });
  app.post('/api/orders/:id/reserve',requireAuth,async(req,res)=>{
    if(!(await requireActionPermission(req,res,'orders.edit')))return;
    res.status(409).json({message:'Stock reservation is disabled. Confirm the order and convert it to a sale when ready.'});
  });
  app.post('/api/orders/:id/release',requireAuth,async(req,res)=>{
    try{
      if(!(await requireActionPermission(req,res,'orders.edit')))return;
      const user=await storage.getUser(req.session.userId!);
      await storage.releaseLegacyOrderReservation(Number(req.params.id),user!.shopId,isAdminLikeRole(user!.role));
      await logActivity(user!.id,'released inventory','order',Number(req.params.id),undefined,req.ip);
      res.json({message:'Legacy reservation released'});
    }catch(e){res.status(409).json({message:'Reservation cannot be released'});}
  });

  app.get("/api/orders/:id/inventory-check", requireAuth, async (req, res) => {
    try {
      const orderId = parseInt(req.params.id);
      const order=await storage.getOrder(orderId);
      if(!order?.shopId)return res.status(404).json({message:"Order branch missing"});
      const items = await storage.getOrderItems(orderId);
      const issues: string[] = [];
      const used=new Map<number,number>();

      for (const item of items) {
        const stock = await storage.getProductStock(item.productId,order.shopId);
        const product = await storage.getProduct(item.productId);
        const cumulative=(used.get(item.productId)||0)+Number(item.quantity);used.set(item.productId,cumulative);
        if (!product?.isActive||product.shopId!==order.shopId||stock < cumulative) {
          issues.push(`Insufficient stock for ${product?.name || `Product ${item.productId}`}: Need ${item.quantity}, have ${stock}`);
        }
      }

      res.json({
        available: issues.length === 0,
        issues
      });
    } catch (error) {
      console.error("Inventory check error:", error);
      res.status(500).json({ message: "Failed to check inventory" });
    }
  });

  // Conversion is idempotent under concurrent requests and uses the stored order snapshot.
  app.post("/api/orders/:id/convert-to-sale", requireAuth, async (req,res)=>{
    try {
      if(!(await requireActionPermission(req,res,'orders.convert')))return;
      if(!(await requireActionPermission(req,res,'sales.create')))return;
      if(!(await requireActionPermission(req,res,'payments.create')))return;
      const checkout=z.object({tender:z.string().regex(/^\d{1,8}(?:\.\d{1,2})?$/),method:z.enum(['cash','mobile_money','bank_transfer','cheque']),pickupLater:z.boolean(),expectedBalance:z.string().regex(/^\d{1,8}(?:\.\d{1,2})?$/),reference:z.string().trim().max(100).optional()}).safeParse(req.body);
      if(!checkout.success||checkout.data.method!=='cash'&&!checkout.data.reference)return res.status(400).json({message:'Enter valid payment details and verified non-cash reference'});
      const user=await storage.getUser(req.session.userId!);
      if(!user||!user.isActive)return res.status(403).json({message:'Access denied'});
      const id=Number(req.params.id);
      if(!Number.isSafeInteger(id)||id<=0)return res.status(400).json({message:'Invalid order ID'});
      const { tender, method, pickupLater, expectedBalance, reference } = checkout.data;
      const result=await storage.convertOrderToSale(id,user.id,generateInvoiceNumber,user.shopId,isAdminLikeRole(user.role),{ tender, method, pickupLater, expectedBalance, reference });
      if(result.created)try{await logActivity(user.id,'converted','order',id,`${result.order.orderNumber} -> ${result.sale.invoiceNumber}`,req.ip);}catch(e){console.error('Order audit write failed');}
      res.status(result.created?201:200).json({order:result.order,sale:result.sale,created:result.created,change:'change' in result?result.change:null});
    } catch(error) {
      const message=error instanceof Error?error.message:'';
      if(message==='ORDER_NOT_FOUND')return res.status(404).json({message:'Order not found'});
      if(message.startsWith('ORDER_')||message.startsWith('Insufficient stock')||message.includes('crédit'))return res.status(409).json({message:'Order cannot be converted: '+message});
      console.error('Order conversion failed',(error as NodeJS.ErrnoException).code||'unknown');
      res.status(500).json({message:'Order conversion failed'});
    }
  });

  // Payment and pickup
  app.post('/api/orders/:id/pay-balance',requireAuth,async(req,res)=>{
    try{
      if(!(await requireActionPermission(req,res,'payments.create')))return;
      const user=await storage.getUser(req.session.userId!);
      if(!user?.isActive)return res.status(403).json({message:'Access denied'});
      const checkout=z.object({tender:z.string().regex(/^\d{1,8}(?:\.\d{1,2})?$/),method:z.enum(['cash','mobile_money','bank_transfer','cheque']),expectedBalance:z.string().regex(/^\d{1,8}(?:\.\d{1,2})?$/),reference:z.string().trim().max(100).optional()}).safeParse(req.body);
      if(!checkout.success||checkout.data.method!=='cash'&&!checkout.data.reference)return res.status(400).json({message:'Invalid payment or missing verified reference'});
      const { tender, method, expectedBalance, reference } = checkout.data;
      const result=await storage.settleOrderBalance(Number(req.params.id),user.id,user.shopId,isAdminLikeRole(user.role),{ tender, method, expectedBalance, reference });
      if(result.created)try{await logActivity(user.id,'order balance paid','order',Number(req.params.id),result.sale.invoiceNumber,req.ip);}catch{console.error('Payment audit write failed');}
      res.json(result);
    }catch(e){res.status(409).json({message:e instanceof Error?e.message:'Payment failed'});}
  });
  app.post('/api/orders/:id/pickup',requireAuth,async(req,res)=>{
    try{
      if(!(await requireActionPermission(req,res,'orders.edit')))return;
      const user=await storage.getUser(req.session.userId!);
      if(!user?.isActive)return res.status(403).json({message:'Access denied'});
      const result=await storage.completeOrderPickup(Number(req.params.id),user.shopId,isAdminLikeRole(user.role));
      if(result.changed)try{await logActivity(user.id,'collected','order',result.order.id,result.order.orderNumber,req.ip);}catch{console.error('Pickup audit write failed');}
      res.json(result.order);
    }catch(e){res.status(409).json({message:e instanceof Error?e.message:'Pickup failed'});}
  });

  app.get("/api/orders/:id/print", requireAuth, receiptAction(true, "print"));
  app.post("/api/orders/:id/share/whatsapp", requireAuth, receiptAction(true,"whatsapp"));
  app.get("/api/orders/:id/image", requireAuth, receiptAction(true, "image"));
  app.get("/api/orders/:id/pdf", requireAuth, receiptAction(true, "pdf"));
  app.post("/api/orders/:id/receipt/share", requireAuth, receiptAction(true, "share"));

 // Notifications
  app.get("/api/notifications", requireAuth, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const shopScope = currentUser ? await resolveRequestedShopId(req, currentUser) : undefined;
      const before=req.query.before===undefined?undefined:Number(req.query.before);
      if(before!==undefined && (!Number.isSafeInteger(before)||before<=0))return res.sendStatus(400);
      const notifications = await storage.getUserNotifications(req.session.userId!, shopScope, before);
      res.set("Cache-Control","private, no-store").json(notifications);
    } catch (error) {
      console.error("Get notifications error:", error);
      res.status(500).json({ message: "Failed to get notifications" });
    }
  });

  app.patch("/api/notifications/:id/read", requireAuth, async (req, res) => {
    try {
      const id=Number(req.params.id);
      if(!Number.isSafeInteger(id)||id<=0)return res.status(400).json({message:"Invalid notification"});
      const isRead=req.body?.isRead!==false;
      const currentUser=await storage.getUser(req.session.userId!);
      if(!currentUser?.isActive)return res.sendStatus(403);
      const scope=await resolveRequestedShopId(req,currentUser);
      if(isRead)await storage.markNotificationReadForUser(id,currentUser.id,scope);
      else await storage.markNotificationUnreadForUser(id,currentUser.id,scope);
      res.json({isRead});
    } catch (error) {
      console.error("Mark notification read error:", error);
      res.status(500).json({ message: "Failed to update notification" });
    }
  });

  app.patch("/api/notifications/read-all", requireAuth, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const shopScope = currentUser ? await resolveRequestedShopId(req, currentUser) : undefined;
      await storage.markAllNotificationsReadForUser(req.session.userId!, shopScope);
      res.json({ message: "All notifications marked as read" });
    } catch (error) {
      console.error("Mark all notifications read error:", error);
      res.status(500).json({ message: "Failed to update notifications" });
    }
  });

  app.delete("/api/notifications/:id", requireAuth, async (req, res) => {
    try {
      await storage.deleteNotification(parseInt(req.params.id), req.session.userId!);
      res.json({ message: "Notification deleted" });
    } catch (error) {
      console.error("Delete notification error:", error);
      res.status(500).json({ message: "Failed to delete notification" });
    }
  });

// ============================================
// SETTLEMENTS ROUTES - IMPROVED VERSION
// ============================================

// Utility function for date validation
const validateSettlementDates = (from: string, to: string):
  { valid: true; fromDate: Date; toDate: Date } | { valid: false; message: string } => {
  const fromDate = calendarDate(from);
  const toDate = calendarDate(to);

  if (!fromDate || !toDate) {
    return { valid: false, message: "Invalid date format" };
  }

  if (fromDate > toDate) {
    return { valid: false, message: "From date cannot be after to date" };
  }

  // Limit to maximum 365 days
  const maxDays = 365;
  const diffTime = Math.abs(toDate.getTime() - fromDate.getTime());
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

  if (diffDays > maxDays) {
    return { valid: false, message: `Date range cannot exceed ${maxDays} days` };
  }

  return { valid: true, fromDate, toDate };
};

// Get settlements summary
app.get("/api/settlements", requireAuth, async (req, res) => {
  try {
    const { userId, from, to, shopId } = req.query;
    const currentUser = await storage.getUser(req.session.userId!);

    if (!currentUser) {
      return res.status(401).json({ message: "User not found" });
    }

    // Determine which user and branch data to show
    let filterUserId: number | undefined;
    let filterShopId: number | undefined;
    if (isAdminLikeRole(currentUser.role)) {
      filterUserId = userId && userId !== "all" ? parseInt(userId as string) : undefined;
      filterShopId = shopId && shopId !== "all" ? parseInt(shopId as string, 10) : undefined;
    } else {
      filterUserId = req.session.userId;
      filterShopId = currentUser.shopId ?? undefined;
    }

    // Parse dates with validation
        let fromDate: Date;
        let toDate: Date;
    
        if (from && to) {
          const validation = validateSettlementDates(from as string, to as string);
          if (!validation.valid) {
            return res.status(400).json({ message: validation.message });
          }
          fromDate = validation.fromDate!;
          toDate = validation.toDate!;
    } else {
      // Default to last 30 days
      fromDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      toDate = new Date();
    }

    if (fromDate && toDate) {
      fromDate.setHours(0, 0, 0, 0);
      toDate.setHours(23, 59, 59, 999);
    }

    // Get basic summary
    const summary = await storage.getUserSettlementSummary(filterUserId, fromDate, toDate, filterShopId);

    if (!summary) {
      return res.status(404).json({ message: "Settlement data not found" });
    }

    // Calculate metrics
    const collectionRate = summary.sales.total > 0 
      ? (summary.sales.collected / summary.sales.total) * 100 
      : 0;

    const approvalRate = summary.expenses.total > 0 
      ? (summary.expenses.approved / summary.expenses.total) * 100 
      : 0;

    const avgTransaction = summary.sales.count > 0 
      ? summary.sales.total / summary.sales.count 
      : 0;

    const enhancedSummary = {
      ...summary,
      metrics: {
        collectionRate: parseFloat(collectionRate.toFixed(2)),
        approvalRate: parseFloat(approvalRate.toFixed(2)),
        avgTransaction: parseFloat(avgTransaction.toFixed(2)),
        outstandingPercentage: summary.sales.total > 0 
          ? parseFloat(((summary.sales.outstanding / summary.sales.total) * 100).toFixed(2)) 
          : 0,
        pendingPercentage: summary.expenses.total > 0 
          ? parseFloat(((summary.expenses.pending / summary.expenses.total) * 100).toFixed(2)) 
          : 0,
      }
    };

    res.json(enhancedSummary);
  } catch (error) {
    console.error("Settlement error:", error);
    res.status(500).json({ 
      message: "Failed to get settlement data" 
    });
  }
});

// Get settlements details
app.get("/api/settlements/details", requireAuth, async (req, res) => {
  try {
    const { userId, from, to, shopId } = req.query;
    const currentUser = await storage.getUser(req.session.userId!);

    if (!currentUser) {
      return res.status(401).json({ message: "User not found" });
    }

    // Determine which user and branch data to show
    let filterUserId: number | undefined;
    let filterShopId: number | undefined;
    if (isAdminLikeRole(currentUser.role)) {
      filterUserId = userId && userId !== "all" ? parseInt(userId as string) : undefined;
      filterShopId = shopId && shopId !== "all" ? parseInt(shopId as string, 10) : undefined;
    } else {
      filterUserId = req.session.userId;
      filterShopId = currentUser.shopId ?? undefined;
    }

    // Parse dates with validation
    let fromDate: Date;
    let toDate: Date;

    if (from && to) {
      const validation = validateSettlementDates(from as string, to as string);
      if (!validation.valid) {
        return res.status(400).json({ message: validation.message });
      }
      fromDate = validation.fromDate!;
      toDate = validation.toDate!;
    } else {
      // Default to last 30 days
      fromDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      toDate = new Date();
    }

    if (fromDate && toDate) {
      fromDate.setHours(0, 0, 0, 0);
      toDate.setHours(23, 59, 59, 999);
    }

    const details = await storage.getSettlementDetails(filterUserId, fromDate, toDate, filterShopId);

    res.json(details || []);
  } catch (error) {
    console.error("Settlement details error:", error);
    res.status(500).json({ 
      message: "Failed to get settlement details" 
    });
  }
});

// Save settlement notes
app.post("/api/settlements/notes", requireAuth, async (req, res) => {
  try {
    if (!(await requireActionPermission(req, res, "settlements.create"))) return;
    const { userId, from, to, notes, shopId } = req.body;

    const currentUser = await storage.getUser(req.session.userId!);
    if (!currentUser) {
      return res.status(401).json({ message: "User not found" });
    }

    // Validate required fields
    if (!from || !to) {
      return res.status(400).json({ message: "From and to dates are required" });
    }

    if (notes !== undefined && typeof notes !== 'string') {
      return res.status(400).json({ message: "Notes must be a string" });
    }

    // Determine target user
    // Zero is reserved for the all-staff settings key. Personal notes retain their user key.
    const targetUserId = isAdminLikeRole(currentUser.role) ? (userId && userId !== "all" ? Number(userId) : 0) : req.session.userId!;
    const targetShopId = isAdminLikeRole(currentUser.role)
      ? (shopId && shopId !== "all" ? Number(shopId) : undefined)
      : (currentUser.shopId ?? undefined);

    // Validate dates
    const validation = validateSettlementDates(from, to);
    if (!validation.valid) {
      return res.status(400).json({ message: validation.message });
    }

    // Save notes
    await storage.addSettlementNotes(targetUserId, from, to, notes || "", targetShopId);

    // Log activity
    await logActivity(
      req.session.userId!, 
      "added settlement notes", 
      "settlement", 
      undefined, 
      `Notes for ${from} to ${to}`, 
      req.ip
    );

    res.json({ 
      message: "Notes saved successfully",
      userId: targetUserId,
      from,
      to,
      notes
    });
  } catch (error) {
    console.error("Save settlement notes error:", error);
    res.status(500).json({ 
      message: "Failed to save notes" 
    });
  }
});

// Get settlement notes
app.get("/api/settlements/notes", requireAuth, async (req, res) => {
  try {
    const { userId, from, to, shopId } = req.query;

    const currentUser = await storage.getUser(req.session.userId!);
    if (!currentUser) {
      return res.status(401).json({ message: "User not found" });
    }

    if (!from || !to) {
      return res.status(400).json({ message: "From and to dates are required" });
    }

    // Determine target user
    const targetUserId = isAdminLikeRole(currentUser.role) ? (userId && userId !== "all" ? Number(userId) : 0) : req.session.userId!;
    const targetShopId = isAdminLikeRole(currentUser.role)
      ? (shopId && shopId !== "all" ? Number(shopId) : undefined)
      : (currentUser.shopId ?? undefined);

    // Validate dates
    const validation = validateSettlementDates(from as string, to as string);
    if (!validation.valid) {
      return res.status(400).json({ message: validation.message });
    }

    const notes = await storage.getSettlementNotes(targetUserId, from as string, to as string, targetShopId);

    res.json({ 
      notes: notes || "",
      userId: targetUserId,
      from,
      to
    });
  } catch (error) {
    console.error("Get settlement notes error:", error);
    res.status(500).json({ 
      message: "Failed to get notes" 
    });
  }
});

// Settlement reconciliation (GET - for checking status)
app.get("/api/settlements/reconcile", requireAuth, async (req, res) => {
  try {
    const { userId, from, to, shopId } = req.query;

    const currentUser = await storage.getUser(req.session.userId!);
    if (!currentUser) {
      return res.status(401).json({ message: "User not found" });
    }

    // Determine target user and branch
    const targetUserId = isAdminLikeRole(currentUser.role) ? (userId && userId !== "all" ? Number(userId) : undefined) : req.session.userId!;
    const targetShopId = isAdminLikeRole(currentUser.role)
      ? (shopId && shopId !== "all" ? Number(shopId) : undefined)
      : (currentUser.shopId ?? undefined);

    // Parse dates with validation
    let fromDate: Date;
    let toDate: Date;

    if (from && to) {
      const validation = validateSettlementDates(from as string, to as string);
      if (!validation.valid) {
        return res.status(400).json({ message: validation.message });
      }
      fromDate = validation.fromDate!;
      toDate = validation.toDate!;
    } else {
      // Default to last 30 days
      fromDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      toDate = new Date();
    }

    fromDate.setHours(0, 0, 0, 0);
    toDate.setHours(23, 59, 59, 999);

    // Get reconciliation status
    const reconciliationStatus = await storage.reconcileSettlement(targetUserId, fromDate, toDate, targetShopId);

    res.json({
      message: "Reconciliation status fetched successfully",
      status: reconciliationStatus,
      timestamp: new Date().toISOString(),
      period: {
        from: fromDate.toISOString(),
        to: toDate.toISOString()
      },
      userId: targetUserId
    });
  } catch (error) {
    console.error("Settlement reconcile error:", error);
    res.status(500).json({ 
      message: "Failed to reconcile settlement" 
    });
  }
});

// Settlement reconciliation (POST - for marking as reconciled)
app.post("/api/settlements/reconcile", requireAuth, async (req, res) => {
  try {
    if (!(await requireActionPermission(req, res, "settlements.create"))) return;
    const { userId, from, to, shopId } = req.body;

    const currentUser = await storage.getUser(req.session.userId!);
    if (!currentUser) {
      return res.status(401).json({ message: "User not found" });
    }

    if (!from || !to) {
      return res.status(400).json({ message: "From and to dates are required" });
    }

    // Determine target user and branch
    const targetUserId = isAdminLikeRole(currentUser.role) ? (userId && userId !== "all" ? Number(userId) : undefined) : req.session.userId!;
    const targetShopId = isAdminLikeRole(currentUser.role)
      ? (shopId && shopId !== "all" ? Number(shopId) : undefined)
      : (currentUser.shopId ?? undefined);

    // Parse dates with validation
    const validation = validateSettlementDates(from, to);
    if (!validation.valid) {
      return res.status(400).json({ message: validation.message });
    }

    const fromDate = validation.fromDate;
    const toDate = validation.toDate;

    fromDate.setHours(0, 0, 0, 0);
    toDate.setHours(23, 59, 59, 999);

    // Get reconciliation status
    const reconciliationStatus = await storage.reconcileSettlement(targetUserId, fromDate, toDate, targetShopId);

    if (!reconciliationStatus.overallReconciled) {
      return res.status(409).json({message:"Resolve outstanding balances and pending expenses before reconciliation."});
    }

    // Create activity log for marking as reconciled
    await logActivity(
      req.session.userId!,
      "marked settlement as reconciled",
      "settlement",
      undefined,
      JSON.stringify({
        userId: targetUserId,
        from: fromDate.toISOString(),
        to: toDate.toISOString(),
        status: reconciliationStatus,
        reconciledAt: new Date().toISOString()
      }),
      req.ip
    );

    res.json({
      message: "Settlement marked as reconciled successfully",
      status: reconciliationStatus,
      timestamp: new Date().toISOString(),
      reconciledBy: {
        id: currentUser.id,
        name: `${currentUser.firstName} ${currentUser.lastName}`,
        email: currentUser.email
      },
      period: {
        from: fromDate.toISOString(),
        to: toDate.toISOString()
      },
      userId: targetUserId
    });
  } catch (error) {
    console.error("Settlement reconcile error:", error);
    res.status(500).json({ 
      message: "Failed to reconcile settlement" 
    });
  }
});


// Advanced settlement summary used by the Settlements page cash accountability panel
app.get("/api/settlements/advanced-summary", requireAuth, async (req, res) => {
  try {
    const { userId, shopId, from, to, settlementType, openingFloat } = req.query;
    const currentUser = await storage.getUser(req.session.userId!);

    if (!currentUser) {
      return res.status(401).json({ message: "User not found" });
    }

    if (!from || !to) {
      return res.status(400).json({ message: "From and to dates are required" });
    }

    const validation = validateSettlementDates(from as string, to as string);
    if (!validation.valid) {
      return res.status(400).json({ message: validation.message });
    }

    let filterUserId: number | undefined;
    let filterShopId: number | undefined;
    if (isAdminLikeRole(currentUser.role)) {
      filterUserId = userId && userId !== "all" ? parseInt(userId as string, 10) : undefined;
      filterShopId = shopId && shopId !== "all" ? parseInt(shopId as string, 10) : undefined;
    } else {
      filterUserId = req.session.userId!;
      filterShopId = currentUser.shopId ?? undefined;
    }

    const type = ["daily", "weekly", "monthly"].includes(String(settlementType))
      ? (settlementType as "daily" | "weekly" | "monthly")
      : "daily";
    const floatValue = cashAmount(openingFloat ?? 0);
    if (floatValue === null) return res.status(400).json({message:"Invalid opening float"});

    const summary = await storage.getAdvancedSettlementSummary(
      filterUserId,
      validation.fromDate,
      validation.toDate,
      type,
      Number.isFinite(floatValue) ? floatValue : 0,
      filterShopId,
    );

    res.json(summary);
  } catch (error) {
    console.error("Advanced settlement summary error:", error);
    res.status(500).json({
      message: "Failed to load advanced settlement summary"
    });
  }
});

// Saved advanced cash settlements list
app.get("/api/settlements/advanced", requireAuth, async (req, res) => {
  try {
    const { userId, shopId } = req.query;
    const currentUser = await storage.getUser(req.session.userId!);

    if (!currentUser) {
      return res.status(401).json({ message: "User not found" });
    }

    let filterUserId: number | undefined;
    let filterShopId: number | undefined;
    if (isAdminLikeRole(currentUser.role)) {
      filterUserId = userId && userId !== "all" ? parseInt(userId as string, 10) : undefined;
      filterShopId = shopId && shopId !== "all" ? parseInt(shopId as string, 10) : undefined;
    } else {
      filterUserId = req.session.userId!;
      filterShopId = currentUser.shopId ?? undefined;
    }

    const settlements = await storage.getAdvancedSettlements(filterUserId, filterShopId);
    res.json(settlements);
  } catch (error) {
    console.error("Advanced settlements list error:", error);
    res.status(500).json({
      message: "Failed to load saved settlements"
    });
  }
});

// Submit/save advanced cash settlement
app.post("/api/settlements/advanced", requireAuth, async (req, res) => {
  try {
    if (!(await requireActionPermission(req, res, "settlements.create"))) return;
    const {
      userId,
      shopId,
      from,
      to,
      settlementType,
      openingFloat,
      actualCashCounted,
      cashHandedOver,
      notes,
      varianceReason,
      denominationBreakdown,
      status,
    } = req.body;

    const currentUser = await storage.getUser(req.session.userId!);
    if (!currentUser) {
      return res.status(401).json({ message: "User not found" });
    }

    if (!from || !to) {
      return res.status(400).json({ message: "From and to dates are required" });
    }

    const validation = validateSettlementDates(from, to);
    if (!validation.valid) {
      return res.status(400).json({ message: validation.message });
    }

    let targetUserId: number | undefined;
    let targetShopId: number | undefined;
    if (isAdminLikeRole(currentUser.role)) {
      targetUserId = userId && userId !== "all" ? Number(userId) : undefined;
      targetShopId = shopId && shopId !== "all" ? Number(shopId) : undefined;
    } else {
      targetUserId = req.session.userId!;
      targetShopId = currentUser.shopId ?? undefined;
    }

    if (!targetShopId || !Number.isInteger(targetShopId) || targetShopId <= 0) {
      return res.status(400).json({ message: "Please select a specific shop/branch before creating a settlement." });
    }

    if (targetUserId !== undefined && (!Number.isInteger(targetUserId) || targetUserId <= 0)) {
      return res.status(400).json({ message: "Invalid user selected for settlement" });
    }

    if (targetUserId !== undefined) {
      const targetUser = await storage.getUser(targetUserId);
      if (!targetUser || !targetUser.isActive) {
        return res.status(400).json({ message: "Selected staff member is not active or does not exist." });
      }

      if (targetUser.shopId !== targetShopId) {
        return res.status(400).json({
          message: "Selected staff member does not belong to the selected shop/branch. Please choose staff from the active branch.",
        });
      }
    }

    const type = ["daily", "weekly", "monthly"].includes(String(settlementType))
      ? (settlementType as "daily" | "weekly" | "monthly")
      : "daily";
    const openingFloatNumber = cashAmount(openingFloat ?? 0);
    const actualCashNumber = cashAmount(actualCashCounted);
    const cashHandedOverNumber = cashAmount(cashHandedOver ?? actualCashCounted);
    if (openingFloatNumber === null || actualCashNumber === null || cashHandedOverNumber === null || cashHandedOverNumber > actualCashNumber) {
      return res.status(400).json({ message: "Invalid cash count, opening float or handover amount" });
    }
    if (denominationBreakdown != null) {
      return res.status(400).json({message: "Enter the counted cash total in XOF"});
    }

    const summary = await storage.getAdvancedSettlementSummary(
      targetUserId,
      validation.fromDate,
      validation.toDate,
      type,
      Number.isFinite(openingFloatNumber) ? openingFloatNumber : 0,
      targetShopId,
    );

    const expected = summary.cashAccountability.expectedCash;
    const reviewed = req.body.reviewedTotals;
    if (req.body.expectedCash == null || req.body.expectedCash === "" || Number(req.body.expectedCash) !== expected ||
        (reviewed && !settlementMatches(reviewed,summary))) {
      return res.status(409).json({ message: "Cash totals changed. Refresh and review the settlement." });
    }
    const variance = cashDifference(actualCashNumber, expected);
    const referenceNumber = `SET-${from.replace(/-/g, "")}-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;

    const savedStatus = status==="draft"?"draft":"submitted";

    const settlement = await storage.createAdvancedSettlement({
      userId: targetUserId || null,
      shopId: targetShopId || null,
      settlementType: type,
      status: savedStatus,
      periodFrom: validation.fromDate as Date,
      periodTo: validation.toDate as Date,
      openingFloat: String(summary.cashAccountability.openingFloat || 0),
      cashSales: String(summary.cashAccountability.cashSales || 0),
      cashPaymentsReceived: String(summary.cashAccountability.cashPaymentsReceived || 0),
      cashExpenses: String(summary.cashAccountability.cashExpenses || 0),
      supplierCashPayments: String(summary.cashAccountability.supplierCashPayments || 0),
      expectedCash: String(summary.cashAccountability.expectedCash || 0),
      actualCashCounted: String(Number.isFinite(actualCashNumber) ? actualCashNumber : 0),
      cashHandedOver: String(Number.isFinite(cashHandedOverNumber) ? cashHandedOverNumber : 0),
      variance: String(Number.isFinite(variance) ? variance : 0),
      totalNonCashCollections: String(summary.cashAccountability.totalNonCashCollections || 0),
      totalOutstanding: String(summary.totals.outstanding || 0),
      paymentBreakdownJson: JSON.stringify(summary.paymentBreakdown || {}),
      denominationBreakdownJson: null,
      notes: notes || null,
      varianceReason: varianceReason || null,
      submittedBy: req.session.userId!,
      submittedAt: new Date(),
      approvedBy: null,
      approvedAt: null,
      approvalNotes: null,
      referenceNumber,
      lockedPeriod: false,
    });

    await logActivity(
      req.session.userId!,
      "submitted cash settlement",
      "cash_settlement",
      settlement.id,
      `Settlement ${referenceNumber} for ${from} to ${to}; expected ${summary.cashAccountability.expectedCash}; counted ${actualCashNumber}; variance ${variance}`,
      req.ip,
    );

    res.status(201).json(settlement);
  } catch (error) {
    if (error instanceof Error && error.message === "SETTLEMENT_CHANGED") return res.status(409).json({message:"Cash totals changed. Refresh and review the settlement."});
    if (error instanceof Error && error.message === "SETTLEMENT_EXISTS") return res.status(409).json({ message: "A settlement for this period is already submitted or approved." });
    console.error("Create advanced settlement error:", error);
    res.status(500).json({
      message: "Failed to save advanced settlement"
    });
  }
});

// Approve, reject, or adjust a saved cash settlement
app.post("/api/settlements/advanced/:id/approve", requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { status, approvalNotes } = req.body;
    if (!(await requireActionPermission(req, res, "settlements.approve"))) return;

    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: "Invalid settlement id" });
    }

    if (!["approved", "rejected", "adjusted"].includes(String(status))) {
      return res.status(400).json({ message: "Status must be approved, rejected, or adjusted" });
    }

    const existing = await storage.getAdvancedSettlementById(id);
    if (!existing) {
      return res.status(404).json({ message: "Settlement not found" });
    }

    const selectedShop=await resolveRequestedShopId(req,await storage.getUser(req.session.userId!));
    if(selectedShop && selectedShop!==existing.shopId)return res.status(404).json({message:"Settlement not found in selected branch"});
    if(existing.lockedPeriod||existing.status==="approved")return res.status(409).json({message:"Approved settlement is locked; use an authorized correction process"});
    const updateStatus = status as "approved" | "rejected" | "adjusted";
    const updated = await storage.updateAdvancedSettlementStatus(
      id,
      updateStatus,
      req.session.userId!,
      approvalNotes || undefined,
    );

    await logActivity(
      req.session.userId!,
      `${status} cash settlement`,
      "cash_settlement",
      id,
      approvalNotes || undefined,
      req.ip,
    );

    res.json(updated);
  } catch (error) {
    if (error instanceof Error && error.message === "SETTLEMENT_CHANGED") return res.status(409).json({message:"Collections or expenses changed. Reject this submission and review a fresh settlement."});
    if (error instanceof Error && error.message === "SETTLEMENT_EXISTS") return res.status(409).json({ message: "This settlement is already locked or reviewed." });
    console.error("Approve advanced settlement error:", error);
    res.status(500).json({
      message: "Failed to update advanced settlement"
    });
  }
});

// Settlement export
app.get("/api/settlements/export", requireAuth, async (req, res) => {
  try {
    if (!(await requireActionPermission(req, res, "reports.export"))) return;
    const { format, userId, from, to, shopId } = req.query;

    if (!format || (format !== 'csv' && format !== 'pdf')) {
      return res.status(400).json({ message: "Valid format (csv or pdf) is required" });
    }

    const currentUser = await storage.getUser(req.session.userId!);
    if (!currentUser) {
      return res.status(401).json({ message: "User not found" });
    }

    if (!from || !to) {
      return res.status(400).json({ message: "From and to dates are required for export" });
    }

    // Validate dates
    const validation = validateSettlementDates(from as string, to as string);
    if (!validation.valid) {
      return res.status(400).json({ message: validation.message });
    }

    // Determine which user and branch data to show
    let filterUserId: number | undefined;
    let filterShopId: number | undefined;
    if (isAdminLikeRole(currentUser.role)) {
      filterUserId = userId && userId !== "all" ? parseInt(userId as string) : undefined;
      filterShopId = shopId && shopId !== "all" ? parseInt(shopId as string, 10) : undefined;
    } else {
      filterUserId = req.session.userId;
      filterShopId = currentUser.shopId ?? undefined;
    }

    const fromDate = validation.fromDate;
    const toDate = validation.toDate;

    fromDate.setHours(0, 0, 0, 0);
    toDate.setHours(23, 59, 59, 999);

    // Get settlement data
    const [summary, details] = await Promise.all([
      storage.getUserSettlementSummary(filterUserId, fromDate, toDate, filterShopId),
      storage.getSettlementDetails(filterUserId, fromDate, toDate, filterShopId)
    ]);

    if (!summary) {
      return res.status(404).json({ message: "No settlement data found for the specified period" });
    }

    const fr = req.query.lang === "fr";
    const tables = settlementTables(summary, details, fr);
    const name = `settlements-${from}-to-${to}.${format}`;
    if (format === "pdf") {
      const pdf = await generateReportPDF(fr ? "Clôture de caisse" : "Cash settlement", `${from} – ${to}`, tables, fr);
      res.attachment(name).type("application/pdf").send(pdf);
    } else {
      res.attachment(name).type("text/csv").send(csvTables(tables, fr));
    }
  } catch (error) {
    console.error("Settlement export error:", error);
    res.status(500).json({ 
      message: "Failed to export settlements" 
    });
  }
});

// Bulk approve expenses for settlement
app.post("/api/settlements/bulk-approve-expenses", requireAdmin, async (req, res) => {
  try {
    const { userId, from, to, expenseIds, shopId } = req.body;
    const currentUser = await storage.getUser(req.session.userId!);
    const filterShopId = isAdminLikeRole(currentUser?.role)
      ? (shopId && shopId !== "all" ? Number(shopId) : undefined)
      : (currentUser?.shopId ?? undefined);

    // Parse dates if provided
    let fromDate: Date | undefined;
    let toDate: Date | undefined;

    if (from && to) {
      const validation = validateSettlementDates(from, to);
      if (!validation.valid) {
        return res.status(400).json({ message: validation.message });
      }
      fromDate = validation.fromDate;
      toDate = validation.toDate;
      fromDate.setHours(0, 0, 0, 0);
      toDate.setHours(23, 59, 59, 999);
    }

    let approvedCount = 0;

    if (!(await requireActionPermission(req, res, "expenses.approve"))) return;
    if (!fromDate || !toDate) return res.status(400).json({message:"Invalid date range"});
    const pending = (await storage.getAllExpenses(filterShopId)).filter(expense => {
      const day = new Date(expense.expenseDate);
      return !expense.isApproved && (!userId || userId === "all" || expense.createdBy === Number(userId))
        && day >= fromDate && day <= toDate;
    });
    const allowed = new Set(pending.map(expense => expense.id));
    if (expenseIds !== undefined && (!Array.isArray(expenseIds) || expenseIds.some(id => !allowed.has(id)))) {
      return res.status(400).json({message:"Expense outside the selected settlement"});
    }
    const ids = expenseIds ?? [...allowed];
    if (!ids.length) return res.status(404).json({message:"No pending expenses"});
    approvedCount = await storage.bulkApproveExpenses(ids, req.session.userId!);

    // Log activity
    await logActivity(
      req.session.userId!, 
      "bulk approved expenses", 
      "settlement", 
      undefined, 
      `Approved ${approvedCount} expenses`, 
      req.ip
    );

    // Get updated settlement summary
    let updatedSummary = null;
    if (fromDate && toDate) {
      const filterUserId = userId ? parseInt(userId as string) : undefined;
      updatedSummary = await storage.getUserSettlementSummary(filterUserId, fromDate, toDate, filterShopId);
    }

    res.json({
      message: `Successfully approved ${approvedCount} expenses`,
      approvedCount,
      summary: updatedSummary
    });
  } catch (error) {
    console.error("Bulk approve expenses error:", error);
    res.status(500).json({ 
      message: "Failed to bulk approve expenses" 
    });
  }
});

// Get settlement reconciliation summary
app.get("/api/settlements/reconciliation-summary", requireAuth, async (req, res) => {
  try {
    const { userId, from, to, shopId } = req.query;
    const currentUser = await storage.getUser(req.session.userId!);

    if (!currentUser) {
      return res.status(401).json({ message: "User not found" });
    }

    // Determine which user and branch data to show
    let filterUserId: number | undefined;
    let filterShopId: number | undefined;
    if (isAdminLikeRole(currentUser.role)) {
      filterUserId = userId && userId !== "all" ? parseInt(userId as string) : undefined;
      filterShopId = shopId && shopId !== "all" ? parseInt(shopId as string, 10) : undefined;
    } else {
      filterUserId = req.session.userId;
      filterShopId = currentUser.shopId ?? undefined;
    }

    // Parse dates with validation
    let fromDate: Date;
    let toDate: Date;

    if (from && to) {
      const validation = validateSettlementDates(from as string, to as string);
      if (!validation.valid) {
        return res.status(400).json({ message: validation.message });
      }
      fromDate = validation.fromDate!;
      toDate = validation.toDate!;
    } else {
      // Default to last 30 days
      fromDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      toDate = new Date();
    }

    fromDate.setHours(0, 0, 0, 0);
    toDate.setHours(23, 59, 59, 999);

    // Get both summary and reconciliation status
    const [summary, reconciliationStatus] = await Promise.all([
      storage.getUserSettlementSummary(filterUserId, fromDate, toDate, filterShopId),
      storage.reconcileSettlement(filterUserId, fromDate, toDate, filterShopId)
    ]);

    res.json({
      summary,
      reconciliationStatus,
      period: {
        from: fromDate.toISOString(),
        to: toDate.toISOString()
      },
      generatedAt: new Date().toISOString()
    });
  } catch (error) {
    console.error("Reconciliation summary error:", error);
    res.status(500).json({ 
      message: "Failed to get reconciliation summary" 
    });
  }
});

// ============================================
// END OF SETTLEMENTS ROUTES
// ============================================

  // Activity Logs
  app.get("/api/activity-logs", requireAdmin, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const logs = await storage.getAllActivityLogs({ includeBackDesk: isBackDeskRole(currentUser?.role) });
      res.json(logs);
    } catch (error) {
      res.status(500).json({ message: "Failed to get activity logs" });
    }
  });

  // Currency Rates (View: all authenticated users, Modify: admin only)
  app.get("/api/currency-rates", requireAuth, async (req, res) => {
    try {
      const rates = await storage.getAllCurrencyRates();
      res.json(rates);
    } catch (error) {
      res.status(500).json({ message: "Failed to get currency rates" });
    }
  });

  // Update individual currency rate manually
  app.put("/api/currency-rates/:currency", requireAdmin, async (req, res) => {
    try {
      const { currency } = req.params;
      const { rate } = req.body;

      if (!rate || isNaN(parseFloat(rate)) || parseFloat(rate) <= 0) {
        return res.status(400).json({ message: "Valid rate is required" });
      }

      const updatedRate = await storage.upsertCurrencyRate({
        fromCurrency: currency.toUpperCase(),
        toCurrency: "XOF",
        rate: rate.toString(),
      });

      await logActivity(req.session.userId, "updated currency rate", "currency_rate", updatedRate.id, `${currency} to ${rate} XOF`);

      res.json(updatedRate);
    } catch (error) {
      console.error("Update currency rate error:", error);
      res.status(500).json({ message: "Failed to update currency rate" });
    }
  });



function flattenReportRows(data: any): Record<string, any>[] {
  if (Array.isArray(data)) return data;
  const rows: Record<string, any>[] = [];
  for (const [section, value] of Object.entries(data)) {
    if (Array.isArray(value)) {
      value.forEach((item, index) => rows.push({section, index: index + 1, ...item}));
    } else if (value && typeof value === "object") {
      for (const row of flattenReportRows(value)) rows.push({...row, section: section + "." + row.section});
    } else rows.push({section, value});
  }
  return rows;
}

function getReportHeaders(rows: Record<string, any>[]): string[] {
  if (!rows.length) return ["message"];
  return Array.from(rows.reduce<Set<string>>((set, row) => {
    Object.keys(row).forEach((key) => set.add(key));
    return set;
  }, new Set<string>()));
}

function toExcelXml(rows: Record<string, any>[]): string {
  const safeRows = rows.length ? rows : [{ message: "No data available" }];
  const headers = getReportHeaders(safeRows);
  const xmlCell = (value: unknown, styleId = "") => {
    const safe = escapeHtml(String(value ?? ""));
    const style = styleId ? ` ss:StyleID="${styleId}"` : "";
    return `<Cell${style}><Data ss:Type="String">${safe}</Data></Cell>`;
  };
  const headerRow = `<Row>${headers.map((header) => xmlCell(header, "header")).join("")}</Row>`;
  const bodyRows = safeRows
    .map((row) => `<Row>${headers.map((header) => xmlCell(row[header])).join("")}</Row>`)
    .join("");

  return `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Styles><Style ss:ID="header"><Font ss:Bold="1"/><Interior ss:Color="#D9EAD3" ss:Pattern="Solid"/></Style></Styles>
<Worksheet ss:Name="Report"><Table>${headerRow}${bodyRows}</Table></Worksheet>
</Workbook>`;
}

  // Reports routes
  app.get("/api/reports/stats", requireAuth, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const period = normalizeReportPeriod(req);
      const shopScope = await resolveRequestedShopId(req, currentUser);
      const stats = await storage.getSalesReportStats(period, shopScope);
      res.json(stats);
    } catch (error) {
      console.error("Error fetching report stats:", error);
      res.status(500).json({ error: "Failed to fetch report stats" });
    }
  });

  app.get("/api/reports/charts", requireAuth, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const period = normalizeReportPeriod(req);
      const shopScope = await resolveRequestedShopId(req, currentUser);
      const chartData = await storage.getChartData(period, shopScope);
      res.json(chartData);
    } catch (error) {
      console.error("Error fetching chart data:", error);
      res.status(500).json({ error: "Failed to fetch chart data" });
    }
  });

  app.get("/api/reports/orders", requireAuth, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const period = normalizeReportPeriod(req);
      const shopScope = await resolveRequestedShopId(req, currentUser);
      const ordersStats = await storage.getOrdersReportStats(period, shopScope);
      res.json(ordersStats);
    } catch (error) {
      console.error("Error fetching orders report:", error);
      res.status(500).json({ error: "Failed to fetch orders report" });
    }
  });

  app.get("/api/reports/conversion", requireAuth, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const period = normalizeReportPeriod(req);
      const shopScope = await resolveRequestedShopId(req, currentUser);
      const conversionStats = await storage.getOrderConversionStats(period, shopScope);
      res.json(conversionStats);
    } catch (error) {
      console.error("Error fetching conversion stats:", error);
      res.status(500).json({ error: "Failed to fetch conversion stats" });
    }
  });

  app.get("/api/reports/products", requireAuth, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const period = normalizeReportPeriod(req);
      const shopScope = await resolveRequestedShopId(req, currentUser);
      const productStats = await storage.getProductPerformanceStats(period, shopScope);
      res.json(productStats);
    } catch (error) {
      console.error("Error fetching product performance:", error);
      res.status(500).json({ error: "Failed to fetch product performance" });
    }
  });

  app.get("/api/reports/export/:type", requireAuth, async (req, res) => {
    try {
      if (!(await requireActionPermission(req, res, "reports.export"))) return;
      const { type } = req.params;
      if (!["sales","orders","products","customers","inventory","payments"].includes(type)) {
        return res.status(400).json({message:"Invalid report type"});
      }
      const currentUser = await storage.getUser(req.session.userId!);
      const requestedFormat = String(req.query.format || "csv").toLowerCase();
      const format = ["csv", "pdf", "xlsx", "excel", "json"].includes(requestedFormat) ? requestedFormat : "csv";
      const period = normalizeReportPeriod(req);
      const shopScope = await resolveRequestedShopId(req, currentUser);
      
      const exportData = await storage.exportReportData(
        type as any,
        format === "pdf" ? "pdf" : "csv",
        period,
        shopScope
      );
      
      const fr = req.query.lang === "fr";
      const tables = reportTables(type, exportData, fr);
      const dateStamp = new Date().toISOString().slice(0,10);
      const filename = `${type}_${period.replace(/:/g, "-")}_${dateStamp}`;
      if (format === "csv") {
        res.attachment(filename + ".csv").type("text/csv").send(csvTables(tables, fr));
      } else if (format === "xlsx" || format === "excel") {
        const rows = tables.flatMap(table => table.rows.map(row => ({
          Section: table.title, ...Object.fromEntries(table.headers.map((key,i) => [key, row[i]])),
        })));
        res.attachment(filename + ".xls").type("application/vnd.ms-excel").send(toExcelXml(rows));
      } else if (format === "pdf") {
        const range = period.replace(/^range:/, "").replace(":", " – ").replaceAll("_", " ");
        const pdf = await generateReportPDF(caption(type, fr), range, tables, fr);
        res.attachment(filename + ".pdf").type("application/pdf").send(pdf);
      } else {
        res.json(flattenReportRows(exportData));
      }
    } catch (error) {
      console.error("Error exporting report:", error);
      res.status(500).json({ error: "Failed to export report" });
    }
  });

  app.get("/api/admin/account-limits", requireAdmin, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const totalUserLimit = await getAdminUserCreationLimit();
      const usersCreatedByMe = await countUsersCreatedByAdmin(req.session.userId!);
      const canCreateAdmins = isBackDeskRole(currentUser?.role) || await getAdminCanCreateAdmins();
      const adminAccountLimit = isBackDeskRole(currentUser?.role) ? null : await getAdminAdminCreationLimit();
      const adminAccountsCreatedByMe = await countAdminAccountsCreatedByAdmin(req.session.userId!);
      res.json({
        isOwner: isBackDeskRole(currentUser?.role),
        totalUserLimit: isBackDeskRole(currentUser?.role) ? null : totalUserLimit,
        usersCreatedByMe,
        canCreateAdmins,
        adminAccountLimit,
        adminAccountsCreatedByMe,
      });
    } catch (error) {
      console.error("Account limits error:", error);
      res.status(500).json({ message: "Failed to load account limits" });
    }
  });

  // User Management (Admin only)
  app.get("/api/users", requireAdmin, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const users = await storage.getAllUsers();
      const visibleUsers = filterVisibleUsersForRole(currentUser?.role, users);
      const shopRows = await db.select().from(shops);
      const shopMap = new Map(shopRows.map((shop) => [shop.id, shop.name]));
      const sanitizedUsers = visibleUsers.map((item: any) => ({
        ...sanitizeUser(item),
        shopName: item.shopId ? shopMap.get(item.shopId) || null : null,
      }));
      res.json(sanitizedUsers);
    } catch (error) {
      res.status(500).json({ message: "Failed to get users" });
    }
  });

  app.get("/api/users/:id", requireAdmin, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const user = await storage.getUser(parseInt(req.params.id));
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }
      if (!canUserManageTarget(currentUser?.role, user.role)) {
        return res.status(403).json({ message: "Access denied. You do not have permission to open this area." });
      }
      res.json(sanitizeUser(user));
    } catch (error) {
      res.status(500).json({ message: "Failed to get user" });
    }
  });

  app.post("/api/users", requireAdmin, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const { email, password, firstName, lastName, role, phone, shopId } = req.body;

      if (!z.string().trim().email().safeParse(email).success || !password || !firstName || !lastName) {
        return res.status(400).json({ message: "Missing required fields" });
      }

      if (typeof password !== "string" || password.length < 8 || password.length > 72) {
        return res.status(400).json({ message: "Le mot de passe doit contenir au moins 8 caractères / Password must be at least 8 characters" });
      }

      const targetRole = role || "employee";
      if (!canRoleAssignTarget(currentUser?.role, targetRole)) {
        return res.status(403).json({ message: "You are not allowed to create this role." });
      }

      if (!isBackDeskRole(currentUser?.role)) {
        const totalLimit = await getAdminUserCreationLimit();
        const createdCount = await countUsersCreatedByAdmin(req.session.userId!);
        if (createdCount >= totalLimit) {
          return res.status(403).json({
            code: "USER_LIMIT_REACHED",
            message: `Account creation limit reached. You can create up to ${totalLimit} user account(s).`,
            limit: totalLimit,
            createdCount,
          });
        }

        if (targetRole === "admin") {
          const canCreateAdmins = await getAdminCanCreateAdmins();
          const adminLimit = await getAdminAdminCreationLimit();
          const adminsCreated = await countAdminAccountsCreatedByAdmin(req.session.userId!);
          if (!canCreateAdmins) {
            return res.status(403).json({
              code: "ADMIN_CREATION_DISABLED",
              message: "Your account is not allowed to create Administrator accounts.",
            });
          }
          if (adminsCreated >= adminLimit) {
            return res.status(403).json({
              code: "ADMIN_LIMIT_REACHED",
              message: `Administrator account limit reached. You can create up to ${adminLimit} Administrator account(s).`,
              limit: adminLimit,
              createdCount: adminsCreated,
            });
          }
        }
      }

      const existing = await storage.getUserByEmail(email);
      if (existing) {
        return res.status(400).json({ message: "Email already in use" });
      }

      const user = await storage.createUser({
        email,
        password,
        firstName,
        lastName,
        role: targetRole,
        phone: phone || null,
        shopId: shopId && shopId !== "none" ? Number(shopId) : null,
        createdBy: req.session.userId!,
        isActive: true,
      } as any);

      await logActivity(req.session.userId!, "created user", "user", user.id, `${firstName} ${lastName} (${targetRole})`, req.ip);

      res.status(201).json(sanitizeUser(user));
    } catch (error) {
      console.error("Create user error:", error);
      res.status(500).json({ message: "Failed to create user" });
    }
  });

  app.patch("/api/users/:id", requireAdmin, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const userId = parseInt(req.params.id);
      const user = await storage.getUser(userId);

      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      if (!canUserManageTarget(currentUser?.role, user.role)) {
        return res.status(403).json({ message: "Access denied. You do not have permission to open this area." });
      }

      const requestedRole = req.body.role ?? user.role;
      if (!canRoleAssignTarget(currentUser?.role, requestedRole)) {
        return res.status(403).json({ message: "You are not allowed to assign this role." });
      }
      if (!isBackDeskRole(currentUser?.role) && requestedRole === "admin" && user.role !== "admin") {
        const canCreateAdmins = await getAdminCanCreateAdmins();
        const adminLimit = await getAdminAdminCreationLimit();
        const adminsCreated = await countAdminAccountsCreatedByAdmin(req.session.userId!);
        if (!canCreateAdmins || adminsCreated >= adminLimit) {
          return res.status(403).json({
            code: canCreateAdmins ? "ADMIN_LIMIT_REACHED" : "ADMIN_CREATION_DISABLED",
            message: canCreateAdmins
              ? `Administrator account limit reached. You can create up to ${adminLimit} Administrator account(s).`
              : "Your account is not allowed to create Administrator accounts.",
          });
        }
      }

      if (userId === req.session.userId && req.body.role && req.body.role !== currentUser?.role) {
        return res.status(400).json({ message: "Cannot change your own role" });
      }

      const { email, firstName, lastName, role, phone, isActive, password, shopId } = req.body;
      const updateData: any = {};

      if (email !== undefined) updateData.email = email;
      if (firstName !== undefined) updateData.firstName = firstName;
      if (lastName !== undefined) updateData.lastName = lastName;
      if (role !== undefined) updateData.role = role;
      if (phone !== undefined) updateData.phone = phone;
      if (shopId !== undefined) updateData.shopId = shopId && shopId !== "none" ? Number(shopId) : null;
      if (isActive !== undefined) updateData.isActive = isActive;
      if (role === "admin" && user.role !== "admin" && !isBackDeskRole(currentUser?.role)) {
        updateData.createdBy = req.session.userId!;
      }

      if (password) {
        if (typeof password !== "string" || password.length < 8 || password.length > 72) {
          return res.status(400).json({ message: "Le mot de passe doit contenir au moins 8 caractères / Password must be at least 8 characters" });
        }
        updateData.password = password;
      }

      if (email !== undefined) {
        if (!z.string().trim().email().safeParse(email).success) return res.status(400).json({ message: "Invalid email address" });
        const taken = await storage.getUserByEmail(email);
        if (taken && taken.id !== userId) return res.status(400).json({ message: "Email already in use" });
      }
      if (userId === req.session.userId && isActive === false) return res.status(400).json({ message: "Cannot deactivate your own account" });
      const updated = await storage.updateUser(userId, updateData);
      // New password, role, branch or status: old sessions must sign in again.
      if (password || isActive === false || (role !== undefined && role !== user.role) || (updateData.shopId !== undefined && updateData.shopId !== user.shopId))
        await invalidateOtherSessionsForUser(userId, userId === req.session.userId ? req.sessionID : "");

      if (!updated) {
        return res.status(404).json({ message: "User not found" });
      }

      await logActivity(req.session.userId!, "updated user", "user", userId, undefined, req.ip);

      res.json(sanitizeUser(updated));
    } catch (error) {
      console.error("Update user error:", error);
      res.status(500).json({ message: "Failed to update user" });
    }
  });

  app.post("/api/users/:id/toggle-active", requireAdmin, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const userId = parseInt(req.params.id);

      if (userId === req.session.userId) {
        return res.status(400).json({ message: "Cannot deactivate your own account" });
      }

      const user = await storage.getUser(userId);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      if (!canUserManageTarget(currentUser?.role, user.role)) {
        return res.status(403).json({ message: "Access denied. You do not have permission to open this area." });
      }

      const updated = await storage.updateUser(userId, { isActive: !user.isActive });

      await logActivity(
        req.session.userId!,
        user.isActive ? "deactivated user" : "activated user",
        "user",
        userId,
        `${user.firstName} ${user.lastName}`,
        req.ip
      );

      res.json(sanitizeUser(updated!));
    } catch (error) {
      res.status(500).json({ message: "Failed to toggle user status" });
    }
  });

  app.post("/api/users/:id/reset-2fa", requireAdmin, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const userId = parseInt(req.params.id);
      const user = await storage.getUser(userId);

      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      if (!canUserManageTarget(currentUser?.role, user.role)) {
        return res.status(403).json({ message: "Access denied. You do not have permission to open this area." });
      }

      const updated = await storage.updateUser(userId, {
        twoFactorEnabled: false,
        twoFactorSecret: null,
        twoFactorBackupCodes: null,
      } as any);

      await logActivity(req.session.userId!, "reset 2FA for user", "user", userId, `${user.firstName} ${user.lastName}`, req.ip);

      res.json(sanitizeUser(updated!));
    } catch (error) {
      res.status(500).json({ message: "Failed to reset 2FA" });
    }
  });

  app.get("/api/users/:id/activity", requireAdmin, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const userId = parseInt(req.params.id);
      const user = await storage.getUser(userId);

      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      if (!canUserManageTarget(currentUser?.role, user.role)) {
        return res.status(403).json({ message: "Access denied. You do not have permission to open this area." });
      }

      const logs = await storage.getUserActivityLogs(userId);
      res.json(logs);
    } catch (error) {
      res.status(500).json({ message: "Failed to get user activity" });
    }
  });

  app.get("/api/backdesk/access", requireAdmin, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      if (!isBackDeskRole(currentUser?.role)) {
        return res.status(403).json({ message: "Back Desk access is restricted to the Owner / Back Desk account only." });
      }
      res.json({
        role: currentUser?.role,
        isBackDesk: true,
        isAdminLike: true,
        modules: getBackDeskAccessibleModules(),
      });
    } catch (error) {
      res.status(500).json({ message: "Failed to get Back Desk access profile" });
    }
  });


  app.get("/api/backdesk/client-controls", requireAdmin, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      if (!isBackDeskRole(currentUser?.role)) {
        return res.status(403).json({ message: "Access denied. This area is restricted." });
      }
      const control = await getBranchControlState(currentUser?.role);
      const adminUserCreationLimit = await getAdminUserCreationLimit();
      const adminCanCreateAdmins = await getAdminCanCreateAdmins();
      const adminAdminCreationLimit = await getAdminAdminCreationLimit();
      const allUsers = await storage.getAllUsers();
      const adminRows = allUsers.filter((user) => user.role === "admin").map((admin: any) => ({
        id: admin.id,
        name: `${admin.firstName} ${admin.lastName}`,
        email: admin.email,
        createdUsers: allUsers.filter((user: any) => user.createdBy === admin.id && user.role !== "back_desk").length,
        createdAdmins: allUsers.filter((user: any) => user.createdBy === admin.id && user.role === "admin").length,
      }));
      res.json({
        branchManagementEnabledForAdmin: control.enabledByBackDesk,
        branchesCreated: control.branchesCreated,
        adminUserCreationLimit,
        adminCanCreateAdmins,
        adminAdminCreationLimit,
        devices: await deviceLimits(),
        admins: adminRows,
      });
    } catch (error) {
      console.error("Back Desk client controls error:", error);
      res.status(500).json({ message: "Failed to load client controls" });
    }
  });

  app.post("/api/backdesk/client-controls", requireAdmin, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      if (!isBackDeskRole(currentUser?.role)) {
        return res.status(403).json({ message: "Access denied. This area is restricted." });
      }

      const updates: any[] = [];
      if (req.body.devices !== undefined) {
        const limit = z.number().int().min(1).max(maxDevices);
        const input = z.object({ all: limit.optional(), user: z.object({ id: z.number().int().positive(), limit: limit.nullable() }).optional() }).safeParse(req.body.devices);
        if (!input.success) return res.status(400).json({ message: "Choose 1 to 5 devices" });
        const { all, user } = input.data;
        if (all !== undefined) updates.push(await storage.upsertSetting({ key: "session_limit", value: String(all), description: "Devices on which an account may stay signed in.", updatedBy: req.session.userId! }));
        if (user) {
          if (!(await storage.getUser(user.id))) return res.status(404).json({ message: "User not found" });
          const { users } = await deviceLimits();
          if (user.limit === null) delete users[user.id]; else users[user.id] = user.limit;
          updates.push(await storage.upsertSetting({ key: "session_limits", value: JSON.stringify(users), description: "Devices allowed for particular accounts.", updatedBy: req.session.userId! }));
        }
        // A lower limit applies at once.
        for (const account of user ? [{ id: user.id }] : await storage.getAllUsers()) await keepAllowedSessions(account.id, account.id === req.session.userId ? req.sessionID : "");
      }
      if (req.body.branchManagementEnabledForAdmin !== undefined) {
        updates.push(await storage.upsertSetting({
          key: "branch_management_enabled_for_admin",
          value: req.body.branchManagementEnabledForAdmin ? "true" : "false",
          description: "Controls whether normal Admin users can see Shops / Branches and the top branch selector after branches are enabled.",
          updatedBy: req.session.userId!,
        }));
      }

      if (req.body.adminUserCreationLimit !== undefined) {
        const parsed = Number(req.body.adminUserCreationLimit);
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1000) {
          return res.status(400).json({ message: "Admin user limit must be between 0 and 1000" });
        }
        updates.push(await storage.upsertSetting({
          key: "admin_user_creation_limit",
          value: String(Math.floor(parsed)),
          description: "Maximum number of total user accounts a normal Admin can create. Owner account is unlimited.",
          updatedBy: req.session.userId!,
        }));
      }

      if (req.body.adminCanCreateAdmins !== undefined) {
        updates.push(await storage.upsertSetting({
          key: "admin_can_create_admins",
          value: req.body.adminCanCreateAdmins ? "true" : "false",
          description: "Controls whether normal Admin users can create additional Administrator accounts.",
          updatedBy: req.session.userId!,
        }));
      }

      if (req.body.adminAdminCreationLimit !== undefined) {
        const parsed = Number(req.body.adminAdminCreationLimit);
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1000) {
          return res.status(400).json({ message: "Admin account limit must be between 0 and 1000" });
        }
        updates.push(await storage.upsertSetting({
          key: "admin_admin_creation_limit",
          value: String(Math.floor(parsed)),
          description: "Maximum number of Administrator accounts a normal Admin can create when allowed.",
          updatedBy: req.session.userId!,
        }));
      }

      await logActivity(req.session.userId!, "updated Back Desk client controls", "settings", undefined, JSON.stringify(req.body), req.ip);
      res.json({ success: true, updates });
    } catch (error) {
      console.error("Update Back Desk client controls error:", error);
      res.status(500).json({ message: "Failed to update client controls" });
    }
  });

  app.get("/api/ui-config", requireAuth, async (req, res) => {
    try {
      const settings = await storage.getAllSettings();
      const viewer = await storage.getUser(req.session.userId!);
      const map = new Map(settings.map((item) => [item.key, item.value]));
      res.json({
        primaryHsl: map.get("ui_primary_hsl") || "211 71% 31%",
        sidebarTitle: map.get("ui_sidebar_title") || "Diallo & Frères",
        sidebarSubtitle: map.get("ui_sidebar_subtitle") || "Quincaillerie générale",
        density: map.get("ui_density") || "comfortable",
        themeRadius: map.get("ui_theme_radius") || "soft",
        fontScale: map.get("ui_font_scale") || "normal",
        tableMode: map.get("ui_table_mode") || "comfortable",
        pageWidth: map.get("ui_page_width") || "fluid",
        animationLevel: map.get("ui_animation_level") || "full",
        receiptBrandLock: (map.get("ui_receipt_brand_lock") || "true") === "true",
        developerModeEnabled: (map.get("developer_mode_enabled") || "true") === "true",
        handoffNotes: isBackDeskRole(viewer?.role) || isDeveloperRole(viewer?.role) ? map.get("developer_handoff_notes") || "" : "",
      });
    } catch (error) {
      res.status(500).json({ message: "Failed to load UI configuration" });
    }
  });

  app.post("/api/developer/ui-config", requireAuth, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      if (!currentUser || (!isBackDeskRole(currentUser.role) && !isDeveloperRole(currentUser.role))) {
        return res.status(403).json({ message: "Developer Studio is restricted to Owner and Developer accounts." });
      }

      const configSchema = z.object({
        primaryHsl: z.string().regex(/^\d{1,3}\s+\d{1,3}%\s+\d{1,3}%$/, "Use HSL like: 211 71% 31%").optional(),
        sidebarTitle: z.string().min(2).max(40).optional(),
        sidebarSubtitle: z.string().min(2).max(100).optional(),
        density: z.enum(["comfortable", "compact"]).optional(),
        themeRadius: z.enum(["soft", "standard", "sharp"]).optional(),
        fontScale: z.enum(["small", "normal", "large"]).optional(),
        tableMode: z.enum(["comfortable", "compact"]).optional(),
        pageWidth: z.enum(["fluid", "contained"]).optional(),
        animationLevel: z.enum(["full", "reduced"]).optional(),
        receiptBrandLock: z.boolean().optional(),
        developerModeEnabled: z.boolean().optional(),
        handoffNotes: z.string().max(4000).optional(),
      });

      const data = configSchema.parse(req.body || {});
      const updates: Array<Promise<unknown>> = [];
      const set = (key: string, value: string, description: string) => updates.push(storage.upsertSetting({ key, value, description, updatedBy: req.session.userId } as any));
      if (data.primaryHsl !== undefined) set("ui_primary_hsl", data.primaryHsl, "Developer Studio primary brand color in HSL format");
      if (data.sidebarTitle !== undefined) set("ui_sidebar_title", data.sidebarTitle, "Developer Studio sidebar/app title");
      if (data.sidebarSubtitle !== undefined) set("ui_sidebar_subtitle", data.sidebarSubtitle, "Developer Studio sidebar/app subtitle");
      if (data.density !== undefined) set("ui_density", data.density, "Developer Studio layout density");
      if (data.themeRadius !== undefined) set("ui_theme_radius", data.themeRadius, "Developer Studio global radius style");
      if (data.fontScale !== undefined) set("ui_font_scale", data.fontScale, "Developer Studio global font scale");
      if (data.tableMode !== undefined) set("ui_table_mode", data.tableMode, "Developer Studio table density mode");
      if (data.pageWidth !== undefined) set("ui_page_width", data.pageWidth, "Developer Studio app page width mode");
      if (data.animationLevel !== undefined) set("ui_animation_level", data.animationLevel, "Developer Studio animation preference");
      if (data.receiptBrandLock !== undefined) set("ui_receipt_brand_lock", String(data.receiptBrandLock), "Developer Studio receipt branding lock");
      if (data.developerModeEnabled !== undefined) set("developer_mode_enabled", String(data.developerModeEnabled), "Enable Developer Studio UI customization tools");
      if (data.handoffNotes !== undefined) set("developer_handoff_notes", data.handoffNotes, "Developer Studio handoff notes");
      await Promise.all(updates);
      await logActivity(req.session.userId!, "updated developer UI configuration", "settings", undefined, JSON.stringify(data), req.ip);
      res.json({ success: true });
    } catch (error: any) {
      const message = error?.issues?.[0]?.message || error?.message || "Failed to update UI configuration";
      res.status(400).json({ message });
    }
  });

  app.post("/api/developer/ui-config/reset", requireAuth, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      if (!currentUser || (!isBackDeskRole(currentUser.role) && !isDeveloperRole(currentUser.role))) {
        return res.status(403).json({ message: "Developer Studio is restricted to Owner and Developer accounts." });
      }

      const defaults = [
        ["ui_primary_hsl", "211 71% 31%", "Developer Studio primary brand color in HSL format"],
        ["ui_sidebar_title", "Diallo & Frères", "Developer Studio sidebar/app title"],
        ["ui_sidebar_subtitle", "Quincaillerie générale", "Developer Studio sidebar/app subtitle"],
        ["ui_density", "comfortable", "Developer Studio layout density"],
        ["ui_theme_radius", "soft", "Developer Studio global radius style"],
        ["ui_font_scale", "normal", "Developer Studio global font scale"],
        ["ui_table_mode", "comfortable", "Developer Studio table density mode"],
        ["ui_page_width", "fluid", "Developer Studio app page width mode"],
        ["ui_animation_level", "full", "Developer Studio animation preference"],
        ["ui_receipt_brand_lock", "true", "Developer Studio receipt branding lock"],
        ["developer_mode_enabled", "true", "Enable Developer Studio UI customization tools"],
      ];

      await Promise.all(defaults.map(([key, value, description]) => storage.upsertSetting({ key, value, description, updatedBy: req.session.userId } as any)));
      await logActivity(req.session.userId!, "reset developer UI configuration", "settings", undefined, undefined, req.ip);
      res.json({ success: true });
    } catch (error: any) {
      res.status(400).json({ message: error?.message || "Failed to reset Developer Studio" });
    }
  });

  app.get("/api/developer/project-snapshot", requireAuth, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      if (!currentUser || (!isBackDeskRole(currentUser.role) && !isDeveloperRole(currentUser.role))) {
        return res.status(403).json({ message: "Developer Studio is restricted to Owner and Developer accounts." });
      }

      const root = process.cwd();
      const safeWalk = (dir: string, exts: string[] = []) => {
        const fullDir = path.join(root, dir);
        if (!fs.existsSync(fullDir)) return [] as string[];
        const found: string[] = [];
        const walk = (current: string) => {
          for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
            if (entry.name === "node_modules" || entry.name === "dist" || entry.name.startsWith(".")) continue;
            const next = path.join(current, entry.name);
            if (entry.isDirectory()) walk(next);
            else if (!exts.length || exts.some((ext) => entry.name.endsWith(ext))) found.push(next);
          }
        };
        walk(fullDir);
        return found;
      };

      const clientFiles = safeWalk("client/src", [".ts", ".tsx", ".css"]);
      const serverFiles = safeWalk("server", [".ts"]);
      const pages = safeWalk("client/src/pages", [".tsx"]);
      const components = safeWalk("client/src/components", [".tsx"]);
      const migrations = safeWalk("migrations", [".sql"]);
      const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
      const settings = await storage.getAllSettings();
      const uiSettings = settings
        .filter((item) => item.key.startsWith("ui_") || item.key.startsWith("developer_"))
        .map((item) => ({ key: item.key, value: item.key.includes("secret") ? "configured" : item.value }));
      const routeSource = fs.readFileSync(path.join(root, "server", "routes.ts"), "utf8");
      const routeCount = (routeSource.match(/app\.(get|post|patch|put|delete)\(/g) || []).length;
      const hasGitignore = fs.existsSync(path.join(root, ".gitignore"));
      const hasEnvExample = fs.existsSync(path.join(root, ".env.example"));
      const hasHandoff = fs.existsSync(path.join(root, "PROFESSIONAL_READY_HANDOFF.md"));

      res.json({
        generatedAt: new Date().toISOString(),
        packageName: packageJson.name || "project",
        version: packageJson.version || "0.0.0",
        sourceFiles: clientFiles.length + serverFiles.length,
        pages: pages.length,
        components: components.length,
        serverFiles: serverFiles.length,
        migrations: migrations.length,
        routeCount,
        scripts: Object.keys(packageJson.scripts || {}),
        uiSettings,
        checks: [
          { label: "Git ignore", status: hasGitignore ? "good" : "warning", detail: hasGitignore ? ".gitignore is present." : "Add .gitignore before sharing source code." },
          { label: "Environment example", status: hasEnvExample ? "good" : "warning", detail: hasEnvExample ? ".env.example is present." : "Add .env.example for deployment handoff." },
          { label: "Professional handoff", status: hasHandoff ? "good" : "warning", detail: hasHandoff ? "Handoff document exists." : "Add a handoff document for deployment/support notes." },
          { label: "Route surface", status: routeCount > 120 ? "warning" : "good", detail: `${routeCount} API/page routes detected. Large route files should be reviewed during major refactors.` },
          { label: "Migrations", status: migrations.length ? "good" : "danger", detail: `${migrations.length} migration file(s) detected.` },
        ],
      });
    } catch (error: any) {
      console.error("Developer project snapshot error:", error);
      res.status(500).json({ message: error?.message || "Failed to load project snapshot" });
    }
  });

  app.get("/api/developer/project-readiness", requireAuth, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      if (!currentUser || (!isBackDeskRole(currentUser.role) && !isDeveloperRole(currentUser.role))) {
        return res.status(403).json({ message: "Developer Studio is restricted to Owner and Developer accounts." });
      }
      const settings = await storage.getAllSettings();
      const map = new Map(settings.map((item) => [item.key, item.value]));
      res.json({
        environment: process.env.NODE_ENV || "development",
        hasPublicUrl: Boolean(publicOrigin(process.env.PUBLIC_APP_URL)),
        hasReceiptSecret: usableSecret(process.env.RECEIPT_SHARE_SECRET) && process.env.RECEIPT_SHARE_SECRET!==process.env.SESSION_SECRET,
        uiConfigured: Boolean(map.get("ui_sidebar_title") && map.get("ui_primary_hsl")),
        recommendations: [
          ...productionIssues(process.env),
          "Run npm run check and npm run build before deploying any UI change.",
          "Use a dedicated Developer account for UI updates instead of sharing Owner/Admin passwords."
        ].filter(Boolean),
      });
    } catch (error) {
      res.status(500).json({ message: "Failed to load project readiness" });
    }
  });

  // Settings
  app.get("/api/transaction-windows",requireAuth,async (_req,res)=>{
    const saved=await storage.getSetting(policyKey);
    res.set("Cache-Control","no-store").json(parsePolicy(saved?.value)??defaultPolicy);
  });
  app.get("/api/settings", requireAdmin, async (req, res) => {
    try {
      const settings = await storage.getAllSettings();
      res.json(settings);
    } catch (error) {
      res.status(500).json({ message: "Failed to get settings" });
    }
  });

  // Limits set by the owner have their own Back Desk screen and are never writable here.
  const editableSetting = new RegExp(`^(?:business_[a-z_]{1,60}|receipt_[a-z0-9_]{1,60}|${policyKey})$`);
  app.post("/api/settings", requireAdmin, async (req, res) => {
    try {
      const input = z.object({ key: z.string(), value: z.string().max(200000).or(z.record(z.string(), z.unknown())), description: z.string().max(300).nullish() }).safeParse(req.body);
      if (!input.success) return res.status(400).json({message:"Invalid setting"});
      if (!editableSetting.test(input.data.key)) return res.status(403).json({message:"This setting cannot be changed here"});
      req.body = input.data;
      if(req.body.key===policyKey){
        const policy=parsePolicy(req.body.value);
        if(!policy)return res.status(400).json({message:"Invalid time limits"});
        req.body.value=JSON.stringify(policy);
      }
      if(req.body.key==="receipt_style" && !receiptStyle(req.body.value))
        return res.status(400).json({message:"Invalid receipt design"});
      if(req.body.key==="receipt_format" && !receiptFormat(req.body.value))
        return res.status(400).json({message:"Invalid paper size"});
      if(req.body.key==="business_logo") {
        const logo=cleanLogo(req.body.value);
        if(logo===undefined)return res.status(400).json({message:"Invalid logo"});
        req.body.value=logo;
      }
      const setting = await storage.upsertSetting({
        key: req.body.key, value: String(req.body.value), description: req.body.description,
        updatedBy: req.session.userId,
      });
      await logActivity(req.session.userId, "updated setting", "settings", undefined, req.body.key, req.ip);
      res.json(setting);
    } catch (error) {
      res.status(500).json({ message: "Failed to update setting" });
    }
  });

  // Expenses. Approval, author and branch are never taken from the request.
  const expenseFields = z.object({
    category: insertExpenseSchema.shape.category,
    amount: z.union([z.string(), z.number()]).transform(String).refine(v => /^\d{1,8}(\.\d{1,2})?$/.test(v) && Number(v) > 0),
    description: z.string().trim().min(1).max(500), vendor: z.string().trim().max(200).nullish(),
    receiptUrl: z.string().trim().max(500).nullish(), notes: z.string().trim().max(2000).nullish(),
    expenseDate: z.union([z.string(), z.date()]).transform(v => new Date(v)).refine(v => Number.isFinite(v.getTime())),
  });
  function manageableExpense(user: { id: number; role: string; shopId: number | null } | undefined, expense: { createdBy: number | null }) {
    return !!user && (isAdminLikeRole(user.role) || expense.createdBy === user.id);
  }
  const lockedMessage = { code: "SETTLEMENT_LOCKED", message: "Cette période est clôturée. / This period is covered by an approved settlement." };
  app.get("/api/expenses", requireAuth, async (req, res) => {
    try {
      const user = await storage.getUser(req.session.userId!);
      const shopScope = await resolveRequestedShopId(req, user);
      const expenses = await storage.getAllExpenses(shopScope);
      res.json(expenses);
    } catch (error) {
      res.status(500).json({ message: "Failed to get expenses" });
    }
  });

  app.get("/api/expenses/:id", requireAuth, async (req, res) => {
    try {
      const expense = await storage.getExpense(parseInt(req.params.id));
      if (!expense) {
        return res.status(404).json({ message: "Expense not found" });
      }
      const user = await storage.getUser(req.session.userId!);
      if (!manageableExpense(user, expense)) {
        return res.status(403).json({ message: "Access denied" });
      }
      res.json(expense);
    } catch (error) {
      res.status(500).json({ message: "Failed to get expense" });
    }
  });

  app.post("/api/expenses", requireAuth, async (req, res) => {
    try {
      if (!(await requireActionPermission(req, res, "expenses.create"))) return;
      const currentUser = await storage.getUser(req.session.userId!);
      if (!currentUser) return res.status(401).json({ message: "User not found" });
      const parseResult = expenseFields.safeParse(req.body);

      if (!parseResult.success) {
        return res.status(400).json({ 
          message: "Invalid expense data",
          errors: parseResult.error.flatten().fieldErrors 
        });
      }

      const entry = { ...parseResult.data, createdBy: currentUser.id, shopId: await resolveWriteShopId(req, currentUser) };
      if (await storage.settlementLocks(entry.shopId, entry.createdBy, entry.expenseDate)) return res.status(409).json(lockedMessage);
      const expense = await storage.createExpense(entry);
      await logActivity(req.session.userId!, "created expense", "expense", expense.id, `${expense.category}: ${expense.amount} XOF`, req.ip);

      // Create notification for expense
      await createNotification(
        "expense",
        "New Expense Record",
        `Expense of XOF ${expense.amount} recorded for ${expense.category}`,
        undefined,
        (expense as any).shopId ?? null,
        { entity: "expense", id: expense.id }
      );

      res.status(201).json(expense);
    } catch (error) {
      const status = (error as any).status;
      if (!status) console.error("Create expense error:", error);
      res.status(status || 500).json({ message: status ? (error as Error).message : "Failed to create expense" });
    }
  });

  app.patch("/api/expenses/:id", requireAuth, async (req, res) => {
    try {
      if (!(await requireActionPermission(req, res, "expenses.edit"))) return;
      const expense = await storage.getExpense(parseInt(req.params.id));
      if (!expense) {
        return res.status(404).json({ message: "Expense not found" });
      }
      const user = await storage.getUser(req.session.userId!);
      if (!manageableExpense(user, expense)) {
        return res.status(403).json({ message: "Access denied" });
      }
      if (expense.isApproved && !isAdminLikeRole(user?.role)) {
        return res.status(403).json({ message: "Cannot edit approved expense" });
      }
      const changes = expenseFields.partial().safeParse(req.body);
      if (!changes.success) return res.status(400).json({ message: "Invalid expense data", errors: changes.error.flatten().fieldErrors });
      for (const day of [expense.expenseDate, changes.data.expenseDate ?? expense.expenseDate])
        if (await storage.settlementLocks(expense.shopId, expense.createdBy, day)) return res.status(409).json(lockedMessage);
      const updated = await storage.updateExpense(expense.id, changes.data);
      await logActivity(req.session.userId!, "updated expense", "expense", expense.id, undefined, req.ip);
      res.json(updated);
    } catch (error) {
      res.status(500).json({ message: "Failed to update expense" });
    }
  });

  app.delete("/api/expenses/:id", requireAuth, async (req, res) => {
    try {
      if (!(await requireActionPermission(req, res, "expenses.delete"))) return;
      const expense = await storage.getExpense(parseInt(req.params.id));
      if (!expense) {
        return res.status(404).json({ message: "Expense not found" });
      }
      const user = await storage.getUser(req.session.userId!);
      if (!manageableExpense(user, expense)) {
        return res.status(403).json({ message: "Access denied" });
      }
      if (expense.isApproved && !isAdminLikeRole(user?.role)) {
        return res.status(403).json({ message: "Cannot delete approved expense" });
      }
      if (await storage.settlementLocks(expense.shopId, expense.createdBy, expense.expenseDate)) return res.status(409).json(lockedMessage);
      await storage.deleteExpense(expense.id);
      await logActivity(req.session.userId!, "deleted expense", "expense", expense.id, undefined, req.ip);
      res.json({ message: "Expense deleted" });
    } catch (error) {
      res.status(500).json({ message: "Failed to delete expense" });
    }
  });

  app.post("/api/expenses/:id/approve", requireAuth, async (req, res) => {
    try {
      if (!(await requireActionPermission(req, res, "expenses.approve"))) return;
      const user = await storage.getUser(req.session.userId!);
      const pending = await storage.getExpense(Number(req.params.id));
      // Staff given this permission approve their colleagues' expenses in their own branch, never their own.
      if (pending && !isAdminLikeRole(user?.role) && pending.shopId !== user?.shopId) return res.status(404).json({ message: "Expense not found" });
      if (pending && !isAdminLikeRole(user?.role) && pending.createdBy === user?.id) return res.status(403).json({ message: "Une autre personne doit approuver votre dépense. / Someone else must approve your own expense." });
      if (pending?.isApproved) return res.json(pending);
      if (pending && await storage.settlementLocks(pending.shopId, pending.createdBy, pending.expenseDate)) return res.status(409).json(lockedMessage);
      const expense = pending && await storage.approveExpense(pending.id, req.session.userId!);
      if (!expense) {
        return res.status(404).json({ message: "Expense not found" });
      }
      await logActivity(req.session.userId!, "approved expense", "expense", expense.id, `${expense.amount} XOF`, req.ip);
      res.json(expense);
    } catch (error) {
      res.status(500).json({ message: "Failed to approve expense" });
    }
  });

  // Development-only first-run setup helper. Never expose default credentials in production.
  app.get("/api/setup", (_req, res) => res.status(404).json({ message: "Setup disabled; use local bootstrap script" }));
// ===== Local product images =====
  // Existing installations retain their upload directory. Do not place private attachments here.
  const uploadsDir = productDirectory();
  fs.mkdirSync(uploadsDir, { recursive: true });
  app.post("/api/objects/product-image", requireAuth, requireApiPageAccess("/products"),
    express.raw({ type: () => true, limit: MAX_IMAGE_BYTES, inflate: false }), async (req, res) => {
    try {
      if (!(await requireActionPermission(req, res, "products.edit"))) return;
      if (!imageExtension(req.headers["content-type"])) return res.status(415).json({message:"Use JPEG, PNG or WebP images"});
      if (!validImage(req.body, req.headers["content-type"])) return res.status(400).json({message:"Invalid image or file exceeds 5 MB"});
      const url = await storeProductImage(uploadsDir, req.body, req.headers["content-type"]);
      await logActivity(req.session.userId, "uploaded product image", "product_image", undefined, undefined, req.ip);
      return res.status(201).json({url});
    } catch (error) {
      console.error("Product image upload failed", (error as NodeJS.ErrnoException).code || "unknown");
      return res.status(500).json({message:"Image could not be stored. Check the upload directory permissions and available disk space."});
    }
  });
  // Only image files are public. No directory listing, uploads or arbitrary file paths.
  app.get("/objects/uploads/:fileName", (req, res, next) => {
    if (!isPublicImageName(req.params.fileName)) return res.sendStatus(404);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    res.sendFile(req.params.fileName, {root:uploadsDir, dotfiles:"deny", maxAge:"1d"}, err => {
      if (err) next(err);
    });
  });
  app.all("/objects/uploads/*", (_req,res)=>res.sendStatus(404));
  app.post("/api/objects/upload", requireAuth, (_req,res)=>res.status(410).json({message:"Refresh the application to use the new image uploader"}));

  // Retain the legacy attachment API for already-uploaded local files.
  app.put("/api/products/:id/image", requireAuth, async (req, res) => {
    try {
      if (!(await requireActionPermission(req, res, "products.edit"))) return;
      const product = await scopedProduct(req, res);
      if (!product) return;
      const imageURL = req.body.imageURL;
      if (typeof imageURL !== "string" || !imageURL.startsWith("/objects/uploads/")) return res.status(400).json({message:"Invalid image path"});
      const fileName = imageURL.slice("/objects/uploads/".length);
      if (!isPublicImageName(fileName)) return res.status(400).json({message:"Invalid image path"});
      const stat = await fs.promises.stat(path.join(uploadsDir,fileName)).catch(()=>null);
      if (!stat?.isFile()) return res.status(404).json({message:"Uploaded image not found"});
      await storage.updateProduct(product.id, {imageUrl:imageURL});
      await logActivity(req.session.userId,"updated product image","product",product.id,undefined,req.ip);
      res.json({imageUrl:imageURL});
    } catch { res.status(500).json({message:"Image could not be attached"}); }
  });

  // Follow-up Routes
  const followUpFields = insertFollowUpSchema.pick({ customerId:true, type:true, subject:true, notes:true, dueDate:true, status:true, assignedTo:true })
    .extend({ subject: z.string().trim().min(1).max(300), dueDate: z.union([z.string(), z.date()]).transform(v => new Date(v)).refine(v => Number.isFinite(v.getTime())) });
  async function scopedFollowUp(req: Request, res: Response) {
    const [user, item] = await Promise.all([storage.getUser(req.session.userId!), storage.getFollowUp(Number(req.params.id))]);
    const scope = user && await resolveRequestedShopId(req, user);
    if (!item || !user || (scope ? item.shopId !== scope : !isAdminLikeRole(user.role))) { res.status(404).json({ message: "Follow-up not found" }); return; }
    return item;
  }
  app.get("/api/follow-ups", requireAuth, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const shopScope = await resolveRequestedShopId(req, currentUser);
      const followUps = await storage.getAllFollowUps(shopScope);
      res.json(followUps);
    } catch (error) {
      console.error("Get follow-ups error:", error);
      res.status(500).json({ message: "Failed to get follow-ups" });
    }
  });

  app.get("/api/follow-ups/:id", requireAuth, async (req, res) => {
    try {
      const followUp = await scopedFollowUp(req, res);
      if (followUp) res.json(followUp);
    } catch (error) {
      console.error("Get follow-up error:", error);
      res.status(500).json({ message: "Failed to get follow-up" });
    }
  });

  app.get("/api/customers/:id/follow-ups", requireAuth, async (req, res) => {
    try {
      if (!await scopedCustomer(req, res, Number(req.params.id))) return;
      const followUps = await storage.getCustomerFollowUps(parseInt(req.params.id));
      res.json(followUps);
    } catch (error) {
      console.error("Get customer follow-ups error:", error);
      res.status(500).json({ message: "Failed to get customer follow-ups" });
    }
  });

  app.post("/api/follow-ups", requireAuth, async (req, res) => {
    try {
      const result = followUpFields.safeParse(req.body);
      if (!result.success) {
        return res.status(400).json({ message: "Invalid data", errors: result.error.issues });
      }

      if (!await scopedCustomer(req, res, result.data.customerId)) return;
      const currentUser = await storage.getUser(req.session.userId!);
      const followUp = await storage.createFollowUp({
        ...result.data,
        createdBy: req.session.userId!,
        shopId: await resolveWriteShopId(req, currentUser),
      } as any);

      await logActivity(req.session.userId, "created follow-up", "follow_up", followUp.id);
      
      // Create notification for follow-up
      const customer = await storage.getCustomer(followUp.customerId);
      await createNotification(
        "follow_up",
        "New Follow-up Created",
        `Follow-up scheduled for ${customer?.name || "customer"}: ${followUp.notes?.substring(0, 50) || "No notes"}`,
        followUp.assignedTo || undefined,
        (followUp as any).shopId ?? null,
        { entity: "follow_up", id: followUp.id, customerId: followUp.customerId }
      );
      
      res.status(201).json(followUp);
    } catch (error) {
      console.error("Create follow-up error:", error);
      res.status(500).json({ message: "Failed to create follow-up" });
    }
  });

  app.put("/api/follow-ups/:id", requireAuth, async (req, res) => {
    try {
      const existing = await scopedFollowUp(req, res);
      if (!existing) return;
      const changes = followUpFields.partial().safeParse(req.body);
      if (!changes.success) return res.status(400).json({ message: "Invalid data", errors: changes.error.issues });
      if (changes.data.customerId !== undefined && changes.data.customerId !== existing.customerId && !await scopedCustomer(req, res, changes.data.customerId)) return;
      const followUp = await storage.updateFollowUp(existing.id, changes.data);
      if (!followUp) {
        return res.status(404).json({ message: "Follow-up not found" });
      }
      await logActivity(req.session.userId, "updated follow-up", "follow_up", followUp.id);
      res.json(followUp);
    } catch (error) {
      console.error("Update follow-up error:", error);
      res.status(500).json({ message: "Failed to update follow-up" });
    }
  });

  app.post("/api/follow-ups/:id/complete", requireAuth, async (req, res) => {
    try {
      if (!await scopedFollowUp(req, res)) return;
      const followUp = await storage.completeFollowUp(parseInt(req.params.id), req.session.userId!);
      if (!followUp) {
        return res.status(404).json({ message: "Follow-up not found" });
      }
      await logActivity(req.session.userId, "completed follow-up", "follow_up", followUp.id);
      res.json(followUp);
    } catch (error) {
      console.error("Complete follow-up error:", error);
      res.status(500).json({ message: "Failed to complete follow-up" });
    }
  });

  app.delete("/api/follow-ups/:id", requireAuth, async (req, res) => {
    try {
      if (!await scopedFollowUp(req, res)) return;
      await storage.deleteFollowUp(parseInt(req.params.id));
      await logActivity(req.session.userId, "deleted follow-up", "follow_up", parseInt(req.params.id));
      res.json({ message: "Follow-up deleted" });
    } catch (error) {
      console.error("Delete follow-up error:", error);
      res.status(500).json({ message: "Failed to delete follow-up" });
    }
  });

  // Appointment Routes. The branch comes from the customer, or from the person who created it.
  const moment = z.union([z.string(), z.date()]).transform(v => new Date(v)).refine(v => Number.isFinite(v.getTime()));
  const appointmentFields = insertAppointmentSchema.pick({ customerId:true, title:true, description:true, location:true, status:true, assignedTo:true })
    .extend({ title: z.string().trim().min(1).max(300), startTime: moment, endTime: moment });
  async function appointmentScope(req: Request) { return resolveRequestedShopId(req, (await storage.getUser(req.session.userId!))!); }
  async function scopedAppointment(req: Request, res: Response) {
    const item = (await storage.getAllAppointments(await appointmentScope(req))).find(a => a.id === Number(req.params.id));
    if (!item) res.status(404).json({ message: "Appointment not found" });
    return item;
  }
  app.get("/api/appointments", requireAuth, async (req, res) => {
    try {
      const appointments = await storage.getAllAppointments(await appointmentScope(req));
      res.json(appointments);
    } catch (error) {
      console.error("Get appointments error:", error);
      res.status(500).json({ message: "Failed to get appointments" });
    }
  });

  app.get("/api/appointments/:id", requireAuth, async (req, res) => {
    try {
      const appointment = await scopedAppointment(req, res);
      if (appointment) res.json(appointment);
    } catch (error) {
      console.error("Get appointment error:", error);
      res.status(500).json({ message: "Failed to get appointment" });
    }
  });

  app.get("/api/customers/:id/appointments", requireAuth, async (req, res) => {
    try {
      if (!await scopedCustomer(req, res, Number(req.params.id))) return;
      const appointments = await storage.getCustomerAppointments(parseInt(req.params.id));
      res.json(appointments);
    } catch (error) {
      console.error("Get customer appointments error:", error);
      res.status(500).json({ message: "Failed to get customer appointments" });
    }
  });

  app.post("/api/appointments", requireAuth, async (req, res) => {
    try {
      const result = appointmentFields.safeParse(req.body);
      if (!result.success) {
        return res.status(400).json({ message: "Invalid data", errors: result.error.issues });
      }

      if (result.data.customerId && !await scopedCustomer(req, res, result.data.customerId)) return;
      const appointment = await storage.createAppointment({
        ...result.data,
        createdBy: req.session.userId!,
      });

      await logActivity(req.session.userId, "created appointment", "appointment", appointment.id);
      res.status(201).json(appointment);
    } catch (error) {
      console.error("Create appointment error:", error);
      res.status(500).json({ message: "Failed to create appointment" });
    }
  });

  app.put("/api/appointments/:id", requireAuth, async (req, res) => {
    try {
      if (!await scopedAppointment(req, res)) return;
      const changes = appointmentFields.partial().safeParse(req.body);
      if (!changes.success) return res.status(400).json({ message: "Invalid data", errors: changes.error.issues });
      const appointment = await storage.updateAppointment(parseInt(req.params.id), changes.data);
      if (!appointment) {
        return res.status(404).json({ message: "Appointment not found" });
      }
      await logActivity(req.session.userId, "updated appointment", "appointment", appointment.id);
      res.json(appointment);
    } catch (error) {
      console.error("Update appointment error:", error);
      res.status(500).json({ message: "Failed to update appointment" });
    }
  });

  app.delete("/api/appointments/:id", requireAuth, async (req, res) => {
    try {
      if (!await scopedAppointment(req, res)) return;
      await storage.deleteAppointment(parseInt(req.params.id));
      await logActivity(req.session.userId, "deleted appointment", "appointment", parseInt(req.params.id));
      res.json({ message: "Appointment deleted" });
    } catch (error) {
      console.error("Delete appointment error:", error);
      res.status(500).json({ message: "Failed to delete appointment" });
    }
  });

  // Custom Pages Routes
  app.get("/api/custom-pages", requireAuth, async (req, res) => {
    try {
      const pages = await storage.getPublishedCustomPages();
      res.json(pages);
    } catch (error) {
      console.error("Get custom pages error:", error);
      res.status(500).json({ message: "Failed to get custom pages" });
    }
  });

  app.get("/api/custom-pages/all", requireAdmin, async (req, res) => {
    try {
      const pages = await storage.getAllCustomPages();
      res.json(pages);
    } catch (error) {
      console.error("Get all custom pages error:", error);
      res.status(500).json({ message: "Failed to get custom pages" });
    }
  });

  app.get("/api/custom-pages/:id", requireAuth, async (req, res) => {
    try {
      const page = await storage.getCustomPage(parseInt(req.params.id));
      if (!page || (!page.isPublished && !isAdminLikeRole((await storage.getUser(req.session.userId!))?.role))) {
        return res.status(404).json({ message: "Page not found" });
      }
      res.json(page);
    } catch (error) {
      console.error("Get custom page error:", error);
      res.status(500).json({ message: "Failed to get custom page" });
    }
  });

  app.get("/api/custom-pages/slug/:slug", requireAuth, async (req, res) => {
    try {
      const page = await storage.getCustomPageBySlug(req.params.slug);
      if (!page || (!page.isPublished && !isAdminLikeRole((await storage.getUser(req.session.userId!))?.role))) {
        return res.status(404).json({ message: "Page not found" });
      }
      res.json(page);
    } catch (error) {
      console.error("Get custom page by slug error:", error);
      res.status(500).json({ message: "Failed to get custom page" });
    }
  });

  app.post("/api/custom-pages", requireAdmin, async (req, res) => {
    try {
      const result = insertCustomPageSchema.safeParse(req.body);
      if (!result.success) {
        return res.status(400).json({ message: "Invalid data", errors: result.error.issues });
      }

      const page = await storage.createCustomPage({
        ...result.data,
        createdBy: req.session.userId!,
      });

      await logActivity(req.session.userId, "created custom page", "custom_page", page.id);
      res.status(201).json(page);
    } catch (error) {
      console.error("Create custom page error:", error);
      res.status(500).json({ message: "Failed to create custom page" });
    }
  });

  app.put("/api/custom-pages/:id", requireAdmin, async (req, res) => {
    try {
      const changes = insertCustomPageSchema.partial().omit({ createdBy: true }).safeParse(req.body);
      if (!changes.success) return res.status(400).json({ message: "Invalid data", errors: changes.error.issues });
      const page = await storage.updateCustomPage(parseInt(req.params.id), changes.data);
      if (!page) {
        return res.status(404).json({ message: "Page not found" });
      }
      await logActivity(req.session.userId, "updated custom page", "custom_page", page.id);
      res.json(page);
    } catch (error) {
      console.error("Update custom page error:", error);
      res.status(500).json({ message: "Failed to update custom page" });
    }
  });

  app.delete("/api/custom-pages/:id", requireAdmin, async (req, res) => {
    try {
      await storage.deleteCustomPage(parseInt(req.params.id));
      await logActivity(req.session.userId, "deleted custom page", "custom_page", parseInt(req.params.id));
      res.json({ message: "Page deleted" });
    } catch (error) {
      console.error("Delete custom page error:", error);
      res.status(500).json({ message: "Failed to delete custom page" });
    }
  });

  // Page Permissions (Admin only)
  app.get("/api/page-permissions", requireAdmin, async (req, res) => {
    try {
      const permissions = await storage.getAllPagePermissions();
      res.json(permissions);
    } catch (error) {
      console.error("Get page permissions error:", error);
      res.status(500).json({ message: "Failed to get page permissions" });
    }
  });

  app.get("/api/page-permissions/user/:userId", requireAuth, async (req, res) => {
    try {
      const userId = parseInt(req.params.userId);
      const currentUser = await storage.getUser(req.session.userId!);

      // Admin and Back Desk can inspect staff permissions. Employees can only inspect their own.
      if (!isAdminLikeRole(currentUser?.role) && userId !== req.session.userId) {
        return res.status(403).json({ message: "Access denied. You do not have permission to open this area." });
      }

      const permissions = await storage.getUserPagePermissions(userId);
      res.json(permissions);
    } catch (error) {
      console.error("Get user page permissions error:", error);
      res.status(500).json({ message: "Failed to get page permissions" });
    }
  });

  app.put("/api/page-permissions/user/:userId", requireAdmin, async (req, res) => {
    try {
      const userId = parseInt(req.params.userId);
      const currentUser = await storage.getUser(req.session.userId!);
      const targetUser = await storage.getUser(userId);

      if (!targetUser) {
        return res.status(404).json({ message: "User not found" });
      }

      if (!canUserManageTarget(currentUser?.role, targetUser.role)) {
        return res.status(403).json({ message: "You cannot manage permissions for this account" });
      }

      if (isAdminLikeRole(targetUser.role)) {
        return res.status(400).json({ message: "Admin and Back Desk accounts always keep role-based access. Configure employees only." });
      }

      const validatedPermissions = normalizePagePermissionEntries(req.body?.permissions);

      await storage.setUserPagePermissions(userId, validatedPermissions);
      await logActivity(req.session.userId, "updated page permissions", "user", userId, `${targetUser.firstName} ${targetUser.lastName}`.trim(), req.ip);
      res.json({ message: "Permissions updated", count: validatedPermissions.length });
    } catch (error) {
      console.error("Set user page permissions error:", error);
      const message = error instanceof Error ? error.message : "Failed to update page permissions";
      res.status(message.includes("Unknown") || message.includes("Invalid") || message.includes("Permissions must") ? 400 : 500).json({ message });
    }
  });

  app.get("/api/action-permissions/user/:userId", requireAuth, async (req, res) => {
    try {
      const userId = parseInt(req.params.userId);
      const currentUser = await storage.getUser(req.session.userId!);

      if (!isAdminLikeRole(currentUser?.role) && userId !== req.session.userId) {
        return res.status(403).json({ message: "Access denied. You do not have permission to open this area." });
      }

      const permissions = await storage.getUserActionPermissions(userId);
      res.json(permissions);
    } catch (error) {
      console.error("Get user action permissions error:", error);
      res.status(500).json({ message: "Failed to get action permissions" });
    }
  });

  app.put("/api/action-permissions/user/:userId", requireAdmin, async (req, res) => {
    try {
      const userId = parseInt(req.params.userId);
      const currentUser = await storage.getUser(req.session.userId!);
      const targetUser = await storage.getUser(userId);

      if (!targetUser) {
        return res.status(404).json({ message: "User not found" });
      }

      if (!canUserManageTarget(currentUser?.role, targetUser.role)) {
        return res.status(403).json({ message: "You cannot manage permissions for this account" });
      }

      if (isAdminLikeRole(targetUser.role) || targetUser.role === "developer") {
        return res.status(400).json({ message: "Action permissions are for employee accounts only." });
      }

      const validatedPermissions = normalizeActionPermissionEntries(req.body?.permissions);
      await storage.setUserActionPermissions(userId, validatedPermissions, req.session.userId);
      await logActivity(req.session.userId, "updated action permissions", "user", userId, `${targetUser.firstName} ${targetUser.lastName}`.trim(), req.ip);
      res.json({ message: "Action permissions updated", count: validatedPermissions.length });
    } catch (error) {
      console.error("Set user action permissions error:", error);
      const message = error instanceof Error ? error.message : "Failed to update action permissions";
      res.status(message.includes("Unknown") || message.includes("Invalid") || message.includes("permissions must") ? 400 : 500).json({ message });
    }
  });

  // Customer Custom Fields (Admin only for management, all users can view)
  app.get("/api/customer-custom-fields", requireAuth, async (req, res) => {
    try {
      const user = await storage.getUser(req.session.userId!);
      if (isAdminLikeRole(user?.role)) {
        const fields = await storage.getAllCustomerCustomFields();
        res.json(fields);
      } else {
        const fields = await storage.getActiveCustomerCustomFields();
        res.json(fields);
      }
    } catch (error) {
      console.error("Get customer custom fields error:", error);
      res.status(500).json({ message: "Failed to get custom fields" });
    }
  });

  app.post("/api/customer-custom-fields", requireAdmin, async (req, res) => {
    try {
      const fieldSchema = z.object({
        name: z.string().min(1, "Field name is required"),
        label: z.string().min(1, "Label is required"),
        fieldType: z.enum(["text", "number", "date", "select", "checkbox", "textarea"]),
        options: z.string().optional(),
        required: z.boolean().optional().default(false),
        sortOrder: z.number().optional().default(0),
        isActive: z.boolean().optional().default(true),
      });

      const result = fieldSchema.safeParse(req.body);
      if (!result.success) {
        return res.status(400).json({ message: "Invalid data", errors: result.error.issues });
      }

      const field = await storage.createCustomerCustomField({
        ...result.data,
        createdBy: req.session.userId,
      });

      await logActivity(req.session.userId, "created customer custom field", "customer_custom_field", field.id, field.name);
      res.status(201).json(field);
    } catch (error) {
      console.error("Create customer custom field error:", error);
      res.status(500).json({ message: "Failed to create custom field" });
    }
  });

  app.put("/api/customer-custom-fields/:id", requireAdmin, async (req, res) => {
    try {
      const fieldSchema = z.object({
        name: z.string().min(1).optional(),
        label: z.string().min(1).optional(),
        fieldType: z.enum(["text", "number", "date", "select", "checkbox", "textarea"]).optional(),
        options: z.string().optional().nullable(),
        required: z.boolean().optional(),
        sortOrder: z.number().optional(),
        isActive: z.boolean().optional(),
      });

      const result = fieldSchema.safeParse(req.body);
      if (!result.success) {
        return res.status(400).json({ message: "Invalid data", errors: result.error.issues });
      }

      const field = await storage.updateCustomerCustomField(parseInt(req.params.id), result.data);
      if (!field) {
        return res.status(404).json({ message: "Custom field not found" });
      }

      await logActivity(req.session.userId, "updated customer custom field", "customer_custom_field", field.id, field.name);
      res.json(field);
    } catch (error) {
      console.error("Update customer custom field error:", error);
      res.status(500).json({ message: "Failed to update custom field" });
    }
  });

  app.delete("/api/customer-custom-fields/:id", requireAdmin, async (req, res) => {
    try {
      await storage.deleteCustomerCustomField(parseInt(req.params.id));
      await logActivity(req.session.userId, "deleted customer custom field", "customer_custom_field", parseInt(req.params.id));
      res.json({ message: "Custom field deleted" });
    } catch (error) {
      console.error("Delete customer custom field error:", error);
      res.status(500).json({ message: "Failed to delete custom field" });
    }
  });

  // Customer Custom Field Values
  app.get("/api/customers/:customerId/custom-fields", requireAuth, async (req, res) => {
    try {
      if (!await scopedCustomer(req, res, Number(req.params.customerId))) return;
      const values = await storage.getCustomerCustomFieldValues(parseInt(req.params.customerId));
      res.json(values);
    } catch (error) {
      console.error("Get customer custom field values error:", error);
      res.status(500).json({ message: "Failed to get custom field values" });
    }
  });

  app.put("/api/customers/:customerId/custom-fields", requireAdmin, async (req, res) => {
    try {
      const valuesSchema = z.array(z.object({
        fieldId: z.number(),
        value: z.string(),
      }));

      const result = valuesSchema.safeParse(req.body);
      if (!result.success) {
        return res.status(400).json({ message: "Invalid data", errors: result.error.issues });
      }

      // Verify customer exists
      const customer = await storage.getCustomer(parseInt(req.params.customerId));
      if (!customer) {
        return res.status(404).json({ message: "Customer not found" });
      }

      await storage.setCustomerCustomFieldValues(parseInt(req.params.customerId), result.data);
      await logActivity(req.session.userId, "updated customer custom fields", "customer", parseInt(req.params.customerId), customer.name);
      res.json({ message: "Custom field values updated" });
    } catch (error) {
      console.error("Set customer custom field values error:", error);
      res.status(500).json({ message: "Failed to update custom field values" });
    }
  });

  // Employee Profile
  app.get("/api/profile", requireAuth, async (req, res) => {
    try {
      const user = await storage.getUser(req.session.userId!);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      // Return sanitized user data (no password or 2FA secrets)
      const { password, twoFactorSecret, twoFactorBackupCodes, ...safeUser } = user;
      res.json(safeUser);
    } catch (error) {
      console.error("Get profile error:", error);
      res.status(500).json({ message: "Failed to get profile" });
    }
  });

  app.put("/api/profile", requireAuth, async (req, res) => {
    try {
      const profileUpdateSchema = z.object({
        firstName: z.string().min(1).optional(),
        lastName: z.string().min(1).optional(),
        phone: z.string().optional().nullable(),
        currentPassword: z.string().optional(),
        newPassword: z.string().min(8).max(72).optional(),
      }).refine(data => {
        if (data.newPassword && !data.currentPassword) {
          return false;
        }
        return true;
      }, { message: "Current password is required to change password" });

      const result = profileUpdateSchema.safeParse(req.body);
      if (!result.success) {
        return res.status(400).json({ message: result.error.issues[0]?.message || "Invalid profile data" });
      }

      const { firstName, lastName, phone, currentPassword, newPassword } = result.data;
      const user = await storage.getUser(req.session.userId!);

      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      const updateData: Partial<{ firstName: string; lastName: string; phone: string | null; password: string }> = {};

      // Only admins can update personal info (firstName, lastName, phone)
      // Employees can only change their password
      if (isAdminLikeRole(user.role)) {
        if (firstName) updateData.firstName = firstName;
        if (lastName) updateData.lastName = lastName;
        if (phone !== undefined) updateData.phone = phone;
      } else if (firstName || lastName || phone !== undefined) {
        // Employee trying to update personal info - ignore silently or reject
        // We'll just ignore it and only process password changes
      }

      if (newPassword && currentPassword) {
        const isValid = await bcrypt.compare(currentPassword, user.password);
        if (!isValid) {
          return res.status(400).json({ message: "Current password is incorrect" });
        }
        updateData.password = newPassword;
      }

      if (Object.keys(updateData).length === 0) {
        return res.status(400).json({ message: "No valid fields to update" });
      }

      const updatedUser = await storage.updateUser(req.session.userId!, updateData);
      if (!updatedUser) {
        return res.status(500).json({ message: "Failed to update profile" });
      }

      const { password: _, twoFactorSecret: __, twoFactorBackupCodes: ___, ...safeUser } = updatedUser;
      await logActivity(req.session.userId, "updated profile", "user", req.session.userId!);
      res.json(safeUser);
    } catch (error) {
      console.error("Update profile error:", error);
      res.status(500).json({ message: "Failed to update profile" });
    }
  });

  // Stock Movements (Warehouse Management)
  app.get("/api/stock-movements", requireAuth, async (req, res) => {
  try {
    const { productId, movementType, from, to } = req.query;

    const parsedProductId = productId ? parseInt(String(productId), 10) : undefined;
    if (productId && (!parsedProductId || Number.isNaN(parsedProductId))) {
      return res.status(400).json({ message: "Valid product is required" });
    }

    const allowedMovementTypes = new Set(["in", "out", "adjustment", "transfer", "return", "damage"]);
    const parsedMovementType = movementType ? String(movementType) : undefined;
    if (parsedMovementType && !allowedMovementTypes.has(parsedMovementType)) {
      return res.status(400).json({ message: "Invalid movement type" });
    }

    const currentUser = await storage.getUser(req.session.userId!);
    const shopScope = await resolveRequestedShopId(req, currentUser);

    const hasFrom = typeof from === "string" && from.trim() !== "";
    const hasTo = typeof to === "string" && to.trim() !== "";

    if (hasFrom || hasTo) {
      const fromDate = hasFrom ? new Date(`${from}T00:00:00`) : new Date("1970-01-01T00:00:00");
      const toDate = hasTo ? new Date(`${to}T23:59:59.999`) : new Date();

      if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
        return res.status(400).json({ message: "Invalid date range" });
      }

      const movements = await storage.getStockMovementsByDateRange(
        fromDate,
        toDate,
        parsedProductId,
        parsedMovementType,
        shopScope
      );
      return res.json(movements);
    }

    const movements = await storage.getStockMovements(parsedProductId, parsedMovementType, shopScope);
    res.json(movements);
  } catch (error) {
    console.error("Error fetching stock movements:", error);
    res.status(500).json({ message: "Failed to fetch stock movements" });
  }
});

app.post("/api/stock-movements", requireAuth, async (req, res) => {
  try {
    const movementTypeCheck = String(req.body?.movementType || "");
    const neededAction = movementTypeCheck === "adjustment" ? "stock.adjust" : "stock.create_movement";
    if (!(await requireActionPermission(req, res, neededAction))) return;
    const {
      productId,
      batchId,
      movementType,
      quantity,
      unitCost,
      reason,
      notes,
      referenceNumber,
      referenceType,
    } = req.body;

    const parsedProductId = Number(productId);
    const parsedBatchId = batchId === undefined || batchId === null || batchId === "" ? null : Number(batchId);
    const parsedQuantity = Number(quantity);
    const parsedUnitCost = Number(unitCost ?? 0);
    const allowedMovementTypes = new Set(["in", "out", "adjustment", "transfer", "return", "damage"]);

    if (!Number.isSafeInteger(parsedProductId) || parsedProductId <= 0) {
      return res.status(400).json({ message: "Valid product is required" });
    }
    if (parsedBatchId !== null && (!Number.isSafeInteger(parsedBatchId) || parsedBatchId <= 0)) {
      return res.status(400).json({ message: "Valid batch is required" });
    }
    if (!allowedMovementTypes.has(String(movementType))) {
      return res.status(400).json({ message: "Invalid movement type" });
    }
    if (!Number.isFinite(parsedQuantity) || parsedQuantity <= 0) {
      return res.status(400).json({ message: "Quantity must be greater than 0" });
    }
    if (!Number.isFinite(parsedUnitCost) || parsedUnitCost < 0) {
      return res.status(400).json({ message: "Unit cost must be 0 or greater" });
    }

    const currentUser = await storage.getUser(req.session.userId!);
    const movement = await storage.createStockMovement({
      productId: parsedProductId,
      batchId: parsedBatchId,
      movementType,
      quantity: parsedQuantity.toString(),
      unitCost: parsedUnitCost.toString(),
      totalValue: "0",
      referenceNumber: referenceNumber || null,
      referenceType: referenceType || null,
      reason: reason || null,
      notes: notes || null,
      createdBy: req.session.userId,
      shopId: await resolveWriteShopId(req, currentUser),
    } as any);

    await logActivity(
      req.session.userId!,
      "recorded stock movement",
      "inventory",
      movement.id,
      `${movementType}: ${quantity} units`,
      req.ip
    );

    res.status(201).json(movement);
  } catch (error: any) {
    console.error("Error creating stock movement:", error);
    res.status(400).json({ message: error.message || "Failed to record stock movement" });
  }
});

  // Creditors (Suppliers we owe money to)
  app.get("/api/creditors", requireAuth, async (req, res) => {
  try {
    const currentUser = await storage.getUser(req.session.userId!);
    const shopScope = await resolveRequestedShopId(req, currentUser);
    const [creditors, summary] = await Promise.all([
      storage.getCreditorsDetailed(shopScope),
      storage.getCreditorSummary(shopScope),
    ]);

    res.json({ creditors, summary });
  } catch (error) {
    console.error("Get creditors error:", error);
    res.status(500).json({ message: "Failed to fetch creditors" });
  }
});

  // Supplier Payments
  app.get("/api/supplier-payments", requireAuth, async (req, res) => {
    try {
      const { supplierId } = req.query;
      const currentUser = await storage.getUser(req.session.userId!);
      const shopScope = await resolveRequestedShopId(req, currentUser);
      const payments = await storage.getSupplierPayments(
        supplierId ? parseInt(supplierId as string) : undefined,
        shopScope
      );
      res.json(payments);
    } catch (error) {
      console.error("Error fetching supplier payments:", error);
      res.status(500).json({ message: "Failed to fetch supplier payments" });
    }
  });

  app.post("/api/supplier-payments", requireAuth, async (req, res) => {
    try {
      if (!(await requireActionPermission(req, res, "suppliers.manage"))) return;
      const { supplierId, batchId, amount, paymentMethod, referenceNumber, notes } = req.body;
      
      const actor=await storage.getUser(req.session.userId!);
      const supplier=await storage.getSupplier(Number(supplierId));
      if(!supplier?.shopId||!actor?.isActive||(!isAdminLikeRole(actor.role)&&actor.shopId!==supplier.shopId))return res.status(404).json({message:"Supplier not found"});
      const scope=await resolveRequestedShopId(req,actor);
      if(scope&&scope!==supplier.shopId)return res.status(403).json({message:"Supplier is in another branch"});
      if(!['cash','mobile_money','bank_transfer','cheque'].includes(paymentMethod))return res.status(400).json({message:"Invalid payment method"});
      if(!/^\d{1,8}(?:\.\d{1,2})?$/.test(String(amount)))return res.status(400).json({message:"Invalid payment amount"});
      const payment = await storage.createSupplierPayment({
        supplierId:Number(supplierId),
        batchId:batchId?Number(batchId):null,
        amount: amount.toString(),
        paymentMethod,
        referenceNumber,
        notes,
        paidBy: req.session.userId,
        shopId:supplier.shopId,
      } as any);
      
      await logActivity(req.session.userId!, "made supplier payment", "supplier", supplierId, `Paid XOF ${amount}`, req.ip);
      
      res.status(201).json(payment);
    } catch (error) {
      console.error("Error creating supplier payment:", error);
      res.status(409).json({ message: error instanceof Error ? error.message : "Failed to record supplier payment" });
    }
  });


  // Debtors (Customers that owe us money)
    // Debtors (Customers who owe the business)
  app.get("/api/debtors", requireAuth, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const shopScope = await resolveRequestedShopId(req, currentUser);
      const [debtors, summary] = await Promise.all([
        storage.getDebtorsDetailed(shopScope),
        storage.getDebtorSummary(shopScope),
      ]);

      res.json({ debtors, summary });
    } catch (error) {
      console.error("Get debtors error:", error);
      res.status(500).json({ message: "Failed to fetch debtors" });
    }
  });

  app.get("/api/debtors/:customerId/sales", requireAuth, async (req, res) => {
    try {
      const customerId = Number(req.params.customerId);
      if (!await scopedCustomer(req, res, customerId)) return;
      const rows = await storage.getCustomerOutstandingSales(customerId);
      res.json(rows);
    } catch (error) {
      console.error("Get debtor sales error:", error);
      res.status(500).json({ message: "Failed to fetch debtor sales" });
    }
  });

  app.get("/api/customer-payments", requireAuth, async (req, res) => {
    try {
      const { customerId } = req.query;
      const currentUser = await storage.getUser(req.session.userId!);
      const shopScope = await resolveRequestedShopId(req, currentUser);
      const rows = await storage.getCustomerPayments(
        customerId ? parseInt(customerId as string) : undefined,
        shopScope
      );
      res.json(rows);
    } catch (error) {
      console.error("Get customer payments error:", error);
      res.status(500).json({ message: "Failed to fetch customer payments" });
    }
  });

    // Manual Debts
  app.get("/api/manual-debts", requireAuth, async (req, res) => {
    try {
      const currentUser = await storage.getUser(req.session.userId!);
      const shopScope = await resolveRequestedShopId(req, currentUser);
      if(!isAdminLikeRole(currentUser?.role) && !shopScope)return res.sendStatus(403);
      const rows = await storage.getManualDebts(shopScope);
      res.json(rows);
    } catch (error) {
      console.error("Get manual debts error:", error);
      res.status(500).json({ message: "Failed to fetch manual debts" });
    }
  });

  app.get("/api/manual-debts/:id", requireAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const user = await storage.getUser(req.session.userId!);
      const scope = await resolveRequestedShopId(req,user);
      if(!isAdminLikeRole(user?.role) && !scope)return res.sendStatus(403);
      const row = await storage.getManualDebtById(id);

      if (!row || (scope && row.shopId!==scope)) {
        return res.status(404).json({ message: "Manual debt not found" });
      }

      res.json(row);
    } catch (error) {
      console.error("Get manual debt by id error:", error);
      res.status(500).json({ message: "Failed to fetch manual debt" });
    }
  });

  app.post("/api/manual-debts", requireAuth, async (req: any, res) => {
    try {
      if (!(await requireActionPermission(req, res, "payments.create"))) return;
      const payload = {
        ...req.body,
        createdBy: req.session.userId,
        shopId: await resolveWriteShopId(req, await storage.getUser(req.session.userId!)),
      };

      const row = await storage.createManualDebt(payload);
      res.status(201).json(row);
    } catch (error: any) {
      console.error("Create manual debt error:", error);
      res.status(error.code ? 500 : 400).json({ message: error.code || !error.message ? "Failed to create manual debt" : error.message });
    }
  });

  app.get("/api/manual-debt-payments", requireAuth, async (req, res) => {
    try {
      const manualDebtId = req.query.manualDebtId
        ? parseInt(req.query.manualDebtId as string)
        : undefined;

      const user = await storage.getUser(req.session.userId!);
      const scope = await resolveRequestedShopId(req,user);
      if(!isAdminLikeRole(user?.role) && !scope)return res.sendStatus(403);
      const rows = await storage.getManualDebtPayments(manualDebtId,scope);
      res.json(rows);
    } catch (error) {
      console.error("Get manual debt payments error:", error);
      res.status(500).json({ message: "Failed to fetch manual debt payments" });
    }
  });

  app.post("/api/manual-debt-payments", requireAuth, async (req: any, res) => {
    try {
      if (!(await requireActionPermission(req, res, "payments.create"))) return;
      const payload = {
        ...req.body,
        receivedBy: req.session.userId,
      };

      const row = await storage.createManualDebtPayment({
        ...payload,
        shopId: await resolveWriteShopId(req, await storage.getUser(req.session.userId!)),
      });
      res.status(201).json(row);
    } catch (error: any) {
      console.error("Create manual debt payment error:", error);
      res.status(error.code ? 500 : 400).json({ message: error.code || !error.message ? "Failed to record payment" : error.message });
    }
  });

  // Settlement History
  app.get("/api/settlement-history", requireAuth, async (req, res) => {
    try {
      const viewer = await storage.getUser(req.session.userId!);
      const userId = isAdminLikeRole(viewer?.role) ? req.query.userId : String(viewer!.id);
      let history;
      
      if (userId) {
        history = await storage.getSettlementHistoryByUser(parseInt(userId as string));
      } else {
        history = await storage.getSettlementHistory();
      }
      
      res.json(history);
    } catch (error) {
      console.error("Error fetching settlement history:", error);
      res.status(500).json({ message: "Failed to fetch settlement history" });
    }
  });

  app.get("/api/settlement-history/:id", requireAuth, async (req, res) => {
    try {
      const settlement = await storage.getSettlementHistoryById(parseInt(req.params.id));
      const viewer = await storage.getUser(req.session.userId!);
      if (!settlement || (!isAdminLikeRole(viewer?.role) && settlement.userId !== viewer?.id)) {
        return res.status(404).json({ message: "Settlement not found" });
      }
      res.json(settlement);
    } catch (error) {
      console.error("Error fetching settlement:", error);
      res.status(500).json({ message: "Failed to fetch settlement" });
    }
  });

  app.post("/api/settlement-history", requireAdmin, async (req, res) => {
    try {
      const { userId, periodFrom, periodTo, totalSales, totalPayments, totalExpenses, netAmount, salesCount, paymentsCount, expensesCount, notes } = req.body;
      
      const settlement = await storage.createSettlementHistory({
        userId,
        periodFrom: new Date(periodFrom),
        periodTo: new Date(periodTo),
        totalSales: totalSales.toString(),
        totalPayments: totalPayments.toString(),
        totalExpenses: totalExpenses.toString(),
        netAmount: netAmount.toString(),
        salesCount,
        paymentsCount,
        expensesCount,
        notes,
        settledBy: req.session.userId,
      });
      
      await logActivity(req.session.userId!, "saved settlement", "settlement", settlement.id, `Period: ${periodFrom} to ${periodTo}`, req.ip);
      
      res.status(201).json(settlement);
    } catch (error) {
      console.error("Error saving settlement:", error);
      res.status(500).json({ message: "Failed to save settlement" });
    }
  });

  registerBackDeskConsoleRoutes(app, logActivity);

  return httpServer;
}
