import { receiptMessage, type ReceiptData, type ReceiptLanguage } from "../../../shared/receipt-content.ts";

export type ReceiptTarget = {kind: "sales" | "orders"; id: number};
export type Draft = {number: string; phone: string; text: string; cloud?:boolean; mode: "link" | "items" | "summary"};

export class ReceiptError extends Error {
  readonly status: number;
  constructor(status: number) {
    super("Receipt request failed (" + status + ")");
    this.status = status;
  }
}

const nonempty = (value: unknown): value is string => typeof value === "string" && !!value.trim();
const money = (value: unknown) => (nonempty(value) || typeof value === "number") && Number.isFinite(Number(value)) && Number(value) >= 0;

// Reuse the staff-only document details. Never copy notes, internal IDs or cost prices to WhatsApp.
export function draftFromDetails(target: ReceiptTarget, doc: any, lang: ReceiptLanguage): Draft {
  const order = target.kind === "orders";
  const ticket = order && !doc?.saleId;
  const number = ticket ? doc?.orderNumber : doc?.invoiceNumber;
  const total = order ? doc?.totalAmount : doc?.total;
  const paid = ticket ? "0" : doc?.amountPaid;
  const due = ticket ? total : doc?.balance;
  if (doc?.id !== target.id || !nonempty(number) || (order && !nonempty(doc.orderNumber)) ||
      ![total, paid, due].every(money) || !Number.isFinite(Date.parse(doc.createdAt)) ||
      !Array.isArray(doc.items) || !doc.items.length) throw new ReceiptError(422);
  const phone = String(doc.customerPhone || "");
  const data: ReceiptData = {
    sale: {
      invoiceNumber: number, createdAt: doc.createdAt, walkInLabel: doc.walkInLabel || null,
      subtotal: doc.subtotal ?? total, discount: doc.discount ?? "0", total,
      amountPaid: paid, balance: due, paymentStatus: doc.paymentStatus ?? "pending",
    },
    order: order ? {orderNumber:doc.orderNumber, saleId:doc.saleId, status:doc.status} : undefined,
    customer: {name:doc.customerName || "", phone},
    items: doc.items.map((item: any) => {
      const quantity = item.saleQuantity ?? item.quantity;
      if (![quantity, item.unitPrice, item.totalPrice].every(money)) throw new ReceiptError(422);
      return {
        productName: item.productName || item.name || (lang === "fr" ? "Article" : "Item"),
        saleQuantity:quantity, quantity, unitPrice:item.unitPrice, totalPrice:item.totalPrice,
        salesMethodName:item.salesMethodName || "unit",
      };
    }),
  };
  const text = receiptMessage(data,lang);
  return {number,phone,text,mode:text.includes(" × ") ? "items" : "summary"};
}

async function requestJson(url: string, post: boolean, signal: AbortSignal) {
  signal.throwIfAborted?.();
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener("abort",abort,{once:true});
  const timer = setTimeout(abort,post ? 6000 : 10000);
  try {
    const response = await fetch(url,{
      signal:controller.signal, credentials:"include", cache:"no-store",
      ...(post ? {method:"POST",headers:{"Content-Type":"application/json"},body:"{}"} : {}),
    });
    if (!response.ok) throw new ReceiptError(response.status);
    if (!response.headers.get("content-type")?.includes("application/json")) throw new ReceiptError(502);
    return await response.json();
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort",abort);
  }
}

export async function loadReceiptDraft(target: ReceiptTarget, shareUrl: string, detailsUrl: string,
                                       lang: ReceiptLanguage, signal: AbortSignal): Promise<Draft> {
  try {
    const draft = await requestJson(shareUrl,true,signal);
    if (nonempty(draft?.text) && nonempty(draft?.number) && ["items","summary","link"].includes(draft.mode)) {
      return {number:draft.number,phone:String(draft.phone ?? ""),text:draft.text,mode:draft.mode,...(draft.cloud===true?{cloud:true}:{})};
    }
  } catch (error) {
    if (signal.aborted || (error instanceof ReceiptError && [401,403].includes(error.status))) throw error;
  }
  // A blocked or unavailable share route should not prevent sharing an accessible invoice.
  const details = await requestJson(detailsUrl,false,signal);
  return draftFromDetails(target, details, lang);
}
