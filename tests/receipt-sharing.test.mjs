import { draftFromDetails, loadReceiptDraft, ReceiptError } from "../client/src/lib/receipt-draft.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { whatsappNumber, whatsappUrl } from "../shared/receipt-sharing.ts";
import { receiptMessage, renderReceiptHTML } from "../server/services/receipt-layout.ts";

const data = {
  sale: {
    invoiceNumber: "INV-TEST", createdAt: new Date("2026-12-25T15:00:00Z"), subtotal: "125",
    discount: "5", total: "120", amountPaid: "50", balance: "70", paymentStatus: "partial",
    notes: "Private note",
  },
  customer: {name:"Client comptoir", phone:"0000000"},
  items: [{productName:"Fil & câble", saleQuantity:"10", quantity:"0.10", salesMethodName:"metre", unitPrice:"12.50", totalPrice:"125"}],
  businessProfile:{name:"Diallo & Frères"},
};

test("WhatsApp uses a contact picker, Senegal local numbers or explicit international numbers", () => {
  assert.equal(whatsappNumber("  "), "");
  assert.equal(whatsappNumber("77 123 45 67"), "221771234567");
  assert.equal(whatsappNumber("+221 77 123 45 67"), "221771234567");
  assert.equal(whatsappNumber("00 220 7123456"), "2207123456");
  for (const bad of ["0000000","000000000","abc","123","+221 000000000","77letters1234567"]) {
    assert.equal(whatsappUrl(bad,"test"),null);
  }
  const message = "Câble & fil\nXOF 123.00";
  const link = new URL(whatsappUrl("", message));
  assert.equal(link.pathname,"/");
  assert.equal(link.searchParams.get("text"), message);
});

test("Receipt messages include sold quantities, discounts and current balance without internal details", () => {
  const message = receiptMessage(data, "fr");
  assert.match(message,/10 m × 12,5/);
  assert.match(message,/Remise · −XOF 5.00/);
  assert.match(message,/Reste à payer · XOF 70.00/);
  assert.doesNotMatch(message,/Private note|0000000|0.10|localhost|\/api\//);
  const hosted = receiptMessage(data,"en","https://shop.example/receipt/share/token");
  assert.match(hosted,/Balance due · XOF 70.00/);
  assert.match(hosted,/https:\/\/shop.example\/receipt\/share\/token/);
  const summary = receiptMessage({...data,items:Array(150).fill(data.items[0])}, "en");
  assert.match(summary, /150 items/);
  assert.match(summary, /XOF 70.00/);
});

test("Order ticket is distinct from the payment receipt and includes no tracking code", () => {
  const order = {orderNumber:"ORD-TEST", status:"pending", saleId:null, notes:"PRIVATE", trackingCode:"SECRET"};
  const ticket = {...data, sale:{...data.sale,invoiceNumber:order.orderNumber, amountPaid:"0",balance:"120"},order};
  const html = renderReceiptHTML(ticket,{lang:"en"});
  assert.match(html,/Order ticket ORD-TEST/);
  assert.match(html,/Not proof of payment/);
  assert.doesNotMatch(html,/SECRET|PRIVATE|Paid in full|Déduction stock/);
  assert.match(renderReceiptHTML(ticket,{lang:"fr"}),/Ne vaut pas reçu de paiement/);
  const paid = renderReceiptHTML({...data,order:{...order,saleId:5}},{lang:"en"});
  assert.match(paid,/Invoice INV-TEST/);
  assert.match(paid,/Order ORD-TEST/);
  assert.match(paid,/Partially paid/);
  assert.match(paid,/Fil &amp; câble/);
  assert.doesNotMatch(paid,/Private note|0000000/);
});

test("Print preview supplies a retry control that stays off paper", () => {
  const html = renderReceiptHTML(data,{autoPrint:true, paperWidth:"88mm",lang:"en"});
  assert.match(html,/id="print"/);
  assert.match(html,/nav \{display:none\}/);
  assert.match(html,/document.fonts.ready/);
  assert.match(html,/once:true/);
  assert.doesNotMatch(renderReceiptHTML(data), /<nav>|window.print/);
});

const saleTarget = {kind:"sales",id:12};
const details = {...data.sale,id:12,customerName:"Client comptoir",customerPhone:"0000000",items:data.items};
test("Share recovers from a failed receipt request using the authenticated invoice", async t => {
  let status = 429;
  const fetch = t.mock.method(globalThis,"fetch", async (url,opts) => {
    assert.equal(opts.credentials,"include");
    if(url === "/share") {
      assert.equal(opts.method,"POST");
      if (!status) throw TypeError("Request interrupted");
      return new Response("<html>",{status});
    }
    assert.equal(url,"/api/sales/12/details?shopId=1");
    return Response.json(details);
  });
  for(status of [429,404,500,200,0]) {
    const draft = await loadReceiptDraft(saleTarget,"/share","/api/sales/12/details?shopId=1","en",new AbortController().signal);
    assert.equal(draft.number,"INV-TEST");
    assert.equal(draft.mode,"items");
    assert.match(draft.text,/Balance due · XOF 70.00/);
    assert.doesNotMatch(draft.text,/Private note/);
  }
  assert.equal(fetch.mock.calls.length,10);
});
test("Share respects expired sessions, permissions, branch scope and missing data", async t => {
  let status = 403;
  const fetch=t.mock.method(globalThis,"fetch",async()=>new Response("",{status}));
  for (status of [401,403]) {
    await assert.rejects(loadReceiptDraft(saleTarget,"/share","/details","en",new AbortController().signal),
      e=>e instanceof ReceiptError && e.status === status);
  }
  assert.equal(fetch.mock.calls.length,2);
  assert.throws(()=>draftFromDetails(saleTarget,{...details,id:13},"fr"),ReceiptError);
  assert.throws(()=>draftFromDetails(saleTarget,{...details,balance:null},"fr"),ReceiptError);
});
test("Order fallback identifies unpaid tickets and shows the invoiced deposit balance",()=>{
  const target = {kind:"orders",id:12};
  const ticket = {...details, orderNumber:"ORD-15", totalAmount:"120", saleId:null, status:"pending", amountPaid:null, balance:null};
  const draft = draftFromDetails(target,ticket,"fr");
  assert.equal(draft.number,"ORD-15");
  assert.match(draft.text,/Ne vaut pas reçu de paiement/);
  assert.match(draft.text,/Reste à payer · XOF 120.00/);
  const deposit = draftFromDetails(target,{...ticket,saleId:42,amountPaid:"50",balance:"70"},"en");
  assert.match(deposit.text,/Invoice INV-TEST/);
  assert.match(deposit.text,/Order ORD-15/);
  assert.match(deposit.text,/Balance due · XOF 70.00/);
});
