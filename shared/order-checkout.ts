import { scaled, fixed, MAX_AMOUNT_MINOR } from './guest-order.ts';
export type OrderCheckoutMethod = 'cash'|'mobile_money'|'bank_transfer'|'cheque';
// Money follows the existing database scale (two decimal places); all math is integer.
export function checkoutAmounts(totalValue:string, tenderValue:string, method:OrderCheckoutMethod, pickupLater:boolean) {
  const total=scaled(totalValue), tender=scaled(tenderValue);
  if(total>MAX_AMOUNT_MINOR||tender>MAX_AMOUNT_MINOR) throw Error('ORDER_AMOUNT_LIMIT');
  if(tender>total&&method!=='cash') throw Error('ORDER_NONCASH_OVERPAYMENT');
  const applied=tender>total?total:tender;
  const balance=total-applied;
  if(balance>0n&&!pickupLater) throw Error('ORDER_FULL_PAYMENT_REQUIRED');
  if(total>0n&&applied===0n) throw Error('ORDER_PAYMENT_REQUIRED');
  return {applied:fixed(applied),balance:fixed(balance),change:fixed(tender-applied),tender:fixed(tender),status:balance===0n?'paid' as const:'partial' as const};
}
export function parseOrderScan(raw:string):string|null {
  const code=raw.trim().toUpperCase().replace(/^DIALLO-ORDER:/,'');
  return /^(?:QR|ORD)-[A-F0-9]{24}$/.test(code)?code:null;
}

// Date-only fields from HTML forms must become Date objects before Drizzle writes them.
export function orderScheduledDate(value: unknown): Date | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw Error('Invalid scheduled date');
  const date = new Date(value + 'T00:00:00.000Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== value) throw Error('Invalid scheduled date');
  return date;
}

// Compare the balance displayed to the cashier against the locked database row.
export function assertExpectedBalance(actual: string, expected: string): void {
  if (scaled(actual) !== scaled(expected)) throw Error('INVOICE_BALANCE_CHANGED');
}

// Only a matching invoice may be used to collect, reprint or hand over an order.
export function assertOrderInvoice(
  order: { saleId:number|null; shopId:number|null; customerId:number; totalAmount:string },
  invoice: { id:number; shopId:number|null; customerId:number; total:string } | undefined
): asserts invoice {
  if (!invoice || invoice.id !== order.saleId || invoice.shopId !== order.shopId ||
      invoice.customerId !== order.customerId || scaled(invoice.total) !== scaled(order.totalAmount)) {
    throw Error("ORDER_INVOICE_MISMATCH");
  }
}
