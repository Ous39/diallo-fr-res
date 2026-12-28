import type { Sale, SaleItem, Customer, Order } from "./schema";

export const receiptStyles = ["classic","studio","compact","ledger","heritage"] as const;
export type ReceiptStyle = typeof receiptStyles[number];
export function receiptStyle(value:unknown) {
  return receiptStyles.find(key=>key===value);
}

// The issued reference never changes when the customer settles a balance.
type SaleAmounts = {total:string|number;amountPaid:string|number;balance:string|number};
export function fullyPaid(sale:SaleAmounts) {
  const values=[sale.total,sale.amountPaid,sale.balance];
  return values.every(v=>/^\d+(?:\.\d{1,2})?$/.test(String(v))) &&
    Number(sale.balance)===0 && Number(sale.amountPaid)===Number(sale.total);
}
export function saleDocumentTitle(sale:SaleAmounts,lang:ReceiptLanguage) {
  if (fullyPaid(sale)) return lang==="fr" ? "Reçu" : "Receipt";
  return lang==="fr" ? "Facture" : "Invoice";
}

export interface BusinessProfile {
  receiptStyle?: ReceiptStyle;
  logoUrl?: string;
  receiptFormat?: "58mm" | "80mm" | "88mm" | "A4";
  name?: string;
  phone?: string;
  phoneSecondary?: string;
  email?: string;
  address?: string;
  tagline?: string;
  footerLine1?: string;
  footerLine2?: string;
  legalRegistration?: string;
}

type ReceiptItem = Pick<SaleItem, "quantity" | "saleQuantity" | "salesMethodName" | "unitPrice" | "totalPrice"> & {
  productName: string;
};

export interface ReceiptData {
  sale: Pick<Sale, "invoiceNumber" | "createdAt" | "walkInLabel" | "subtotal" | "discount" | "total" | "amountPaid" | "balance" | "paymentStatus">;
  order?: Pick<Order, "orderNumber" | "status" | "saleId">;
  customer: Pick<Customer, "name" | "phone"> | null;
  items: ReceiptItem[];
  employee?: { name: string } | null;
  businessProfile?: BusinessProfile | null;
}

export type ReceiptLanguage = "fr" | "en";

function unitName(unit: string, fr: boolean, qty: number): string {
  const units = new Map(Object.entries({
    unit:"unité", piece:"pièce", roll:"rouleau", meter:"mètre", metre:"mètre", pack:"paquet", box:"boîte",
    bag:"sac", bucket:"seau", carton:"carton", dozen:"douzaine", bundle:"botte", set:"ensemble", crate:"caisse",
  }));
  // Use short measurement symbols and pluralize only known packaging names.
  const key = (unit || "unit").toLowerCase();
  if (["metre", "meter"].includes(key)) return "m";
  const name = (unit || "unit").split("_").map(word => fr ? units.get(word.toLowerCase()) ?? (word === "half" ? "demi" : word) : word).join(" ");
  if (!units.has(key) || qty <= 1) return name;
  if (fr && (key === "roll" || key === "bucket")) return name + "x";
  return name + (!fr && key === "box" ? "es" : "s");
}

export function receiptView(data: ReceiptData, lang: ReceiptLanguage) {
  const {sale, order, customer, businessProfile: business} = data;
  const fr = lang === "fr";
  const tr = (f: string, e: string) => fr ? f : e;
  const locale = fr ? "fr-SN" : "en-GB";
  const date = new Date(sale.createdAt).toLocaleString(locale, {
    day:"2-digit", month:"short", year:"numeric", hour:"2-digit", minute:"2-digit", timeZone:"Africa/Dakar",
  });
  const unpaidOrder = !!order && !order.saleId;
  const cancelled = order?.status === "cancelled";
  const heading = unpaidOrder || cancelled ? tr("Bon de commande", "Order ticket") : saleDocumentTitle(sale,lang);
  const status = cancelled ? tr("Commande annulée", "Order cancelled")
    : unpaidOrder ? tr("Commande • Ne vaut pas reçu de paiement", "Order • Not proof of payment")
    : fullyPaid(sale) ? tr("Payé intégralement", "Paid in full")
    : sale.paymentStatus === "overdue" ? tr("En retard", "Overdue")
    : Number(sale.amountPaid) > 0 ? tr("Paiement partiel", "Partially paid")
    : tr("En attente de paiement", "Awaiting payment");
  const name = sale.walkInLabel || customer?.name || "";
  const walkIn = !name || /^Walk-in(Retail|Wholesale)Sale\s*-/.test(name) || name === "Client comptoir" || name === "Walk-in Customer";
  const lines = data.items.map(item => ({
    name: item.productName,
    detail: Number(item.saleQuantity ?? item.quantity).toLocaleString(locale) + " " + unitName(item.salesMethodName,fr,Number(item.saleQuantity ?? item.quantity)) + " × " + Number(item.unitPrice).toLocaleString(locale),
    total: Number(item.totalPrice).toLocaleString(locale),
  }));
  const money = (v: unknown) => "XOF " + Number(v || 0).toFixed(2);
  const totals: [string,string][] = [];
  if (Number(sale.discount) > 0) {
    totals.push([tr("Sous-total","Subtotal"), money(sale.subtotal)], [tr("Remise","Discount"), "−" + money(sale.discount)]);
  }
  totals.push(["Total",money(sale.total)]);
  if (!cancelled) totals.push([tr("Payé","Paid"),money(sale.amountPaid)], [tr("Reste à payer","Balance due"),money(sale.balance)]);
  return {
    business: business?.name || "Diallo & Frères", heading, number: sale.invoiceNumber, date, status,
    orderRef: order?.saleId ? tr("Commande ","Order ") + order.orderNumber : "",
    customer: walkIn ? tr("Client comptoir","Walk-in customer") : name,
    lines, totals, tr,
  };
}

// WhatsApp can carry the itemized receipt even when a local store has no public URL.
export function receiptMessage(data: ReceiptData, lang: ReceiptLanguage, link?: string) {
  const v = receiptView(data, lang);
  const header = [v.business, v.heading + " " + v.number, v.orderRef, v.date, v.customer].filter(Boolean);
  const tail = [...v.totals.map(([label,amount]) => label + " · " + amount), v.status];
  const rows = v.lines.map(i => i.name + " · " + i.detail + " = " + i.total);
  const body = [...header, "", ...rows, "", ...tail].join("\n");
  if (link) return [...header,...tail,link].join("\n");
  if (encodeURIComponent(body).length <= 1750) return body;
  return [...header, v.lines.length + (v.lines.length === 1 ? v.tr(" ligne"," item") : v.tr(" lignes"," items")), ...tail].join("\n");
}

