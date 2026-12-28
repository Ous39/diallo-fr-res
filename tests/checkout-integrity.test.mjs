import test from "node:test";
import assert from "node:assert/strict";
import { applyDebtPayment, debtAmount, replayChange } from "../shared/sale-finance.ts";
import { assertOrderInvoice } from "../shared/order-checkout.ts";

test("an exact cash retry returns change and a changed tender cannot replay", () => {
  const original={paymentMethod:"cash",amount:"6500",notes:"Tender 10000.00 XOF; change 3500.00 XOF"};
  assert.equal(replayChange("6500",{amount:10000},original),"3500.00");
  for(const payment of [undefined,{amount:6500},{amount:9000},{amount:10000,referenceNumber:"extra"}])
    assert.throws(()=>replayChange("6500",payment,original));
});
test("noncash and unpaid sales must keep the original transaction on retry", () => {
  const original={paymentMethod:"mobile_money",amount:"500",referenceNumber:"ref1",notes:"Tender 500.00 XOF; change 0.00 XOF"};
  assert.equal(replayChange("6500",original,original),"0.00");
  assert.throws(()=>replayChange("6500",{...original,referenceNumber:"ref2"},original));
  assert.throws(()=>replayChange("6500",{...original,paymentMethod:"cash"},original));
  assert.throws(()=>replayChange("6500",original,undefined));
  assert.equal(replayChange("6500",undefined,undefined),"0.00");
});
test("a linked invoice must agree on customer, branch, id and total", () => {
  const order={saleId:9,customerId:2,shopId:5,totalAmount:"6500.00"};
  const invoice={id:9,customerId:2,shopId:5,total:"6500"};
  assertOrderInvoice(order,invoice);
  assert.throws(()=>assertOrderInvoice(order,undefined));
  for (const patch of [{id:1},{customerId:3},{shopId:null},{total:"6500.01"}])
    assert.throws(()=>assertOrderInvoice(order,{...invoice,...patch}));
});
test("debt payments use exact hundredths and reject stale, corrupt or excessive amounts", () => {
  const debt={amount:"100.30",amountPaid:"100",balance:"0.30"};
  const partial=applyDebtPayment(debt,"0.10","0.3");
  assert.deepEqual(partial,{amountPaid:"100.10",balance:"0.20",status:"partial"});
  assert.throws(()=>applyDebtPayment({...debt,...partial},"0.10","0.30"));
  assert.throws(()=>applyDebtPayment({...debt,amountPaid:"0"},"0.10","0.30"));
  assert.throws(()=>applyDebtPayment(debt,"0.31","0.30"));
  assert.equal(applyDebtPayment({...debt,...partial},"0.20","0.20").status,"paid");
  for (const amount of ["2.001","0","0.00","-1","100text","1e3","10000000000"]) assert.throws(()=>debtAmount(amount));
});
