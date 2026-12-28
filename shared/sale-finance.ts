import { scaled, fixed, MAX_AMOUNT_MINOR } from './guest-order.ts';
export type PaymentMethod='cash'|'mobile_money'|'bank_transfer'|'cheque';
/** Database scale is two decimal places. Round each line using lineAmount first. */
export function saleAmounts(subtotal:bigint,discount:string,payment?:{amount:string;method:PaymentMethod},expectedTotal?:string){
 if(subtotal<0n||subtotal>MAX_AMOUNT_MINOR)throw Error('SALE_AMOUNT_LIMIT');
 const d=scaled(discount);if(d>subtotal)throw Error('SALE_DISCOUNT_EXCEEDS_SUBTOTAL');
 const total=subtotal-d;if(expectedTotal!==undefined&&scaled(expectedTotal)!==total)throw Error('SALE_TOTAL_CHANGED');
 const tender=payment?scaled(payment.amount):0n;
 if(tender>MAX_AMOUNT_MINOR||payment&&tender>total&&payment.method!=='cash'||payment&&total>0n&&tender===0n)throw Error('SALE_INVALID_PAYMENT');
 const applied=tender>total?total:tender,balance=total-applied;
 return {subtotal:fixed(subtotal),discount:fixed(d),total:fixed(total),amountPaid:fixed(applied),balance:fixed(balance),tender:fixed(tender),change:fixed(tender-applied),paymentStatus:balance===0n?'paid' as const:applied>0n?'partial' as const:'pending' as const};
}
/** Match quantities and method IDs on an idempotent retry, independent of cart ordering. */
export function saleLineSignature(items:{productId:unknown;salesMethodId:unknown;saleQuantity:unknown}[]):string{
 const aggregate=new Map<string,bigint>();for(const i of items){const p=Number(i.productId),m=Number(i.salesMethodId),q=scaled(String(i.saleQuantity));if(!Number.isSafeInteger(p)||p<=0||!Number.isSafeInteger(m)||m<=0||q<=0n)throw Error('SALE_INVALID_ITEM');const k=`${p}:${m}`;aggregate.set(k,(aggregate.get(k)||0n)+q);}
 return [...aggregate].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${k}:${v}`).join('|');
}

/** A customer may have a credit on file. Compare signed balances in hundredths. */
export function exceedsCreditLimit(current:string, limit:string, increase:bigint) {
  const balance = current.startsWith("-") ? -scaled(current.slice(1)) : scaled(current);
  const cap = scaled(limit);
  return increase > 0n && cap > 0n && balance + increase > cap;
}

export function revisedSaleAmounts(subtotal:bigint, discount:string, paid:string, expectedTotal?:string) {
  if (scaled(paid) > subtotal - scaled(discount)) throw Error("SALE_BELOW_PAID");
  return saleAmounts(subtotal, discount, scaled(paid) ? {amount:paid, method:"cash"} : undefined, expectedTotal);
}

type CheckoutPayment = {amount?:string|number|null; paymentMethod?:PaymentMethod; referenceNumber?:string|null};
type RecordedPayment = {amount:string; paymentMethod:string; referenceNumber:string|null; notes:string|null};

// Compare the original tender, including cash change. Later debt collections
// belong to separate transactions and must never be mistaken for this payment.
export function replayChange(total:string, requested:CheckoutPayment|undefined, original:RecordedPayment|undefined) {
  if (!requested && !original) return "0.00";
  if (!requested) throw Error("SALE_REPLAY_MISMATCH");
  const method=requested.paymentMethod || "cash";
  const amount=String(requested.amount ?? "").trim() || total;
  const expected=saleAmounts(scaled(total),"0",{amount,method});
  if (!original && scaled(total)===0n && scaled(expected.tender)===0n) return "0.00";
  if (!original || original.paymentMethod!==method ||
      (original.referenceNumber||"")!==(requested.referenceNumber||"") ||
      scaled(original.amount)!==scaled(expected.amountPaid) ||
      original.notes!==`Tender ${expected.tender} XOF; change ${expected.change} XOF`)
    throw Error("SALE_REPLAY_MISMATCH");
  return expected.change;
}

export function debtAmount(value:string) {
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(value) || scaled(value)===0n)
    throw Error("Enter a positive amount with up to two decimal places");
  return fixed(scaled(value));
}

export function applyDebtPayment(debt:{amount:string;amountPaid:string;balance:string}, amount:string, expectedBalance:string) {
  const paid=scaled(debt.amountPaid), due=scaled(debt.balance), received=scaled(debtAmount(amount));
  if (due+paid!==scaled(debt.amount)) throw Error("Debt ledger mismatch");
  if (due!==scaled(expectedBalance)) throw Error("Balance changed. Refresh before taking payment.");
  if (received>due) throw Error("Payment exceeds manual debt balance of "+fixed(due));
  return {amountPaid:fixed(paid+received), balance:fixed(due-received), status:due===received?"paid":"partial"};
}
