import { customerPhoneKey } from "../../../shared/customer-phone.ts";
import { fixed, lineAmount, MAX_AMOUNT_MINOR, scaled, stockAmount } from "../../../shared/guest-order.ts";

// The checkout's rules, kept apart from the screen so they can be tested on their own.
// Amounts are exact hundredths (bigint); nothing here is rounded a second time.

export interface Method { id: number; methodName: string; factor: string; retailPrice: string; wholesalePrice: string; isDefault?: boolean; isActive?: boolean }
export interface Product {
  id: number; name: string; sku: string; category: string; unit: string; barcode?: string | null; variety?: string | null; description?: string | null;
  imageUrl?: string | null; isActive?: boolean; currentStock: string; lowStockThreshold?: string | number | null; retailPrice: string; wholesalePrice: string;
}
export interface Customer { id: number; name: string; phone?: string | null; type?: string; shopId?: number | null; isActive?: boolean; isDefault?: boolean; isSystem?: boolean }
export interface Line { product: Product; methods: Method[]; method: Method; qty: string }
export type PriceList = "retail" | "wholesale";
export type PayMethod = "cash" | "mobile_money" | "bank_transfer" | "cheque";
export interface Ticket {
  lines: Line[]; customer: Customer | null; label: string; priceList: PriceList; discount: string;
  mode: "full" | "partial" | "credit"; method: PayMethod; paid: string; reference: string;
}
export const emptyTicket = (): Ticket => ({ lines: [], customer: null, label: "", priceList: "retail", discount: "", mode: "full", method: "cash", paid: "", reference: "" });

export const plain = (text: unknown) => String(text ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
export const stockOf = (product: Product) => Number(product.currentStock) || 0;

export function priceListOf(ticket: Pick<Ticket, "customer" | "priceList">): PriceList {
  if (!ticket.customer) return ticket.priceList;
  return ["wholesale", "restaurant", "hotel"].includes(ticket.customer.type ?? "") ? "wholesale" : "retail";
}
export const priceOf = (item: Pick<Method, "retailPrice" | "wholesalePrice">, list: PriceList) => list === "wholesale" ? item.wholesalePrice : item.retailPrice;

/** French keyboards type a comma for decimals. `scaled` then refuses signs, exponents and extra decimals. */
export const cleanNumber = (text: string) => text.replace(/\s/g, "").replace(",", ".");
const amount = (text: string) => scaled(cleanNumber(text) || "0");
const attempt = <T>(work: () => T): T | null => { try { return work(); } catch { return null; } };

export const lineTotal = (line: Line, list: PriceList) => attempt(() => lineAmount(cleanNumber(line.qty), String(priceOf(line.method, list))));

export interface Totals { subtotal: bigint | null; discount: bigint | null; total: bigint | null; applied: bigint; change: bigint; due: bigint }
export function totalsOf(ticket: Ticket): Totals {
  const list = priceListOf(ticket);
  const amounts = ticket.lines.map(line => lineTotal(line, list));
  const sum = amounts.reduce<bigint>((all, one) => all + (one ?? 0n), 0n);
  const subtotal = amounts.includes(null) || sum > MAX_AMOUNT_MINOR ? null : sum;
  const discount = attempt(() => amount(ticket.discount));
  const total = subtotal === null || discount === null || discount > subtotal ? null : subtotal - discount;
  const given = attempt(() => amount(ticket.paid)) ?? 0n;
  let applied = 0n, change = 0n;
  if (total !== null && ticket.mode === "full") {
    applied = total;
    if (ticket.method === "cash" && given > total) change = given - total;
  } else if (total !== null && ticket.mode === "partial") applied = given < total ? given : total;
  return { subtotal, discount, total, applied, change, due: total === null ? 0n : total - applied };
}

const stockUsed = (lines: Line[], productId: number) => lines.reduce<bigint>((all, line) =>
  line.product.id === productId ? all + stockAmount(cleanNumber(line.qty), line.method.factor) : all, 0n);

export function exceedsStock(lines: Line[], product: Product) {
  const used = attempt(() => stockUsed(lines, product.id));
  return used !== null && used > scaled(product.currentStock);
}

export type Problem = "empty" | "quantity" | "stock" | "discount" | "order-customer" | "credit-customer" | "no-payment-right" | "given" | "deposit" | "reference";
export interface Rights { orderMode: boolean; canPay: boolean }

/** The first thing that prevents this ticket from being saved, or null when it is ready. */
export function problemOf(ticket: Ticket, { orderMode, canPay }: Rights): Problem | null {
  if (!ticket.lines.length) return "empty";
  for (const line of ticket.lines) {
    const used = attempt(() => stockUsed(ticket.lines, line.product.id));
    if (used === null) return "quantity";
    if (used > scaled(line.product.currentStock)) return "stock";
  }
  const { subtotal, total } = totalsOf(ticket);
  if (subtotal === null) return "quantity";
  if (orderMode) return ticket.customer ? null : "order-customer";
  if (total === null) return "discount";
  if (total === 0n) return null;
  if (ticket.mode !== "full" && !ticket.customer) return "credit-customer";
  if (ticket.mode === "credit") return null;
  if (!canPay) return "no-payment-right";
  const given = attempt(() => amount(ticket.paid));
  if (ticket.mode === "partial" && (given === null || given <= 0n || given >= total)) return "deposit";
  if (ticket.mode === "full" && ticket.method === "cash" && ticket.paid.trim() && (given === null || given < total || given > MAX_AMOUNT_MINOR)) return "given";
  if (ticket.method !== "cash" && !ticket.reference.trim()) return "reference";
  return null;
}

/** What the server receives. It recalculates every price and refuses the sale if the total differs. */
export function requestBody(ticket: Ticket, requestId: string, orderMode: boolean) {
  const totals = totalsOf(ticket);
  const items = ticket.lines.map(line => ({ productId: line.product.id, salesMethodId: line.method.id, saleQuantity: fixed(scaled(cleanNumber(line.qty))) }));
  if (orderMode) return { checkoutRequestId: requestId, customerId: ticket.customer!.id, status: "pending", items };
  if (totals.total === null || totals.discount === null) throw new Error("Invalid ticket");
  const tender = ticket.mode === "full" && ticket.method === "cash" && ticket.paid.trim() ? amount(ticket.paid) : totals.applied;
  return {
    checkoutRequestId: requestId, expectedTotal: fixed(totals.total), customerId: ticket.customer?.id ?? null,
    customerName: ticket.customer ? "" : ticket.label.trim(), saleType: priceListOf(ticket), discount: fixed(totals.discount), items,
    ...(tender > 0n ? { payment: { amount: fixed(tender), paymentMethod: ticket.method, referenceNumber: ticket.method === "cash" ? undefined : ticket.reference.trim() } } : {}),
  };
}

/** + and − move by one whole unit. − from one unit (or less) removes the line. */
export function step(qty: string, by: 1 | -1): string | null {
  const now = attempt(() => scaled(cleanNumber(qty))) ?? 0n;
  const next = now + BigInt(by) * 100n;
  return next <= 0n ? null : String(Number(next) / 100);
}

/** Banknotes a customer is likely to hand over: the total rounded up to 500, 1 000, 2 000, 5 000 and 10 000 F. */
export function cashSuggestions(total: bigint): bigint[] {
  if (total <= 0n) return [];
  const choices = [500n, 1000n, 2000n, 5000n, 10000n].map(note => {
    const unit = note * 100n;
    return (total + unit - 1n) / unit * unit;
  });
  return [...new Set(choices)].filter(value => value > total && value <= MAX_AMOUNT_MINOR).sort((a, b) => a < b ? -1 : 1).slice(0, 4);
}

const azerty = "à&é\"'(-è_ç";
/** A scanner set for a US keyboard types symbols instead of digits on a French (AZERTY) computer. */
const azertyDigits = (code: string) => code && [...code].every(key => azerty.includes(key)) ? [...code].map(key => azerty.indexOf(key)).join("") : "";
/** Barcode first, then reference. Scanners may add spaces or change case. */
export function findByCode(products: Product[], code: string) {
  const active = products.filter(product => product.isActive !== false);
  for (const wanted of [plain(code), azertyDigits(code.trim())]) {
    if (!wanted) continue;
    const found = active.find(product => product.barcode && plain(product.barcode) === wanted) ?? active.find(product => plain(product.sku) === wanted);
    if (found) return found;
  }
  return undefined;
}
export function searchProducts(products: Product[], text: string) {
  const words = plain(text).split(/\s+/).filter(Boolean);
  if (!words.length) return products;
  return products.filter(product => {
    const all = plain([product.name, product.sku, product.barcode, product.variety, product.description].join(" "));
    return words.every(word => all.includes(word));
  });
}
export const realCustomers = (customers: Customer[]) => customers.filter(customer => !customer.isDefault && !customer.isSystem && customer.isActive !== false);
export function searchCustomers(customers: Customer[], text: string) {
  const wanted = plain(text), digits = wanted.replace(/\D/g, "");
  return realCustomers(customers).filter(customer => plain(customer.name).includes(wanted)
    || digits.length >= 3 && String(customer.phone ?? "").replace(/\D/g, "").includes(digits));
}
export function customerWithPhone(customers: Customer[], phone: string) {
  const key = customerPhoneKey(phone);
  return key ? customers.find(customer => !customer.isDefault && !customer.isSystem && customerPhoneKey(customer.phone) === key) : undefined;
}

// Held tickets stay on this device, separately for each user and branch. They keep what was chosen,
// not prices or stock: both are read again when the ticket is resumed.
export interface HeldTicket {
  id: string; at: number; customerId: number | null; label: string; priceList: PriceList; discount: string;
  lines: { productId: number; methodId: number; qty: string }[];
}
export const MAX_HELD = 20;
export const holdTicket = (ticket: Ticket, id: string, at: number): HeldTicket => ({
  id, at, customerId: ticket.customer?.id ?? null, label: ticket.customer?.name ?? ticket.label.trim(), priceList: ticket.priceList, discount: ticket.discount,
  lines: ticket.lines.map(line => ({ productId: line.product.id, methodId: line.method.id, qty: line.qty })),
});
export function readHeld(text: string | null): HeldTicket[] {
  try {
    const all: unknown = JSON.parse(text ?? "[]");
    if (!Array.isArray(all)) return [];
    return all.filter((one): one is HeldTicket => typeof one?.id === "string" && typeof one.at === "number" && Array.isArray(one.lines)
      && one.lines.length > 0 && one.lines.every((line: any) => Number.isSafeInteger(line?.productId) && Number.isSafeInteger(line.methodId) && typeof line.qty === "string"));
  } catch { return []; }
}

/**
 * A scanner types like a very fast keyboard and ends with Enter. This recognises such a burst wherever the
 * cursor is, so a scan can never end up in the quantity or amount field.
 */
export function scanDetector(maxGap = 45, minLength = 5) {
  let text = "", last = -Infinity;
  return (key: string, now: number): { started: boolean; code: string | null } => {
    const fast = now - last <= maxGap;
    if (key === "Shift") return { started: false, code: null };
    last = now;
    if (key === "Enter") {
      const code = fast && text.length >= minLength ? text : null;
      text = "";
      return { started: false, code };
    }
    if (key.length !== 1) { text = ""; return { started: false, code: null }; }
    text = fast ? text + key : key;
    return { started: text.length === 1, code: null };
  };
}
