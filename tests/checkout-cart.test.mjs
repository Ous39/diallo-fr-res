import assert from "node:assert/strict";
import test from "node:test";
import { cashSuggestions, customerWithPhone, emptyTicket, findByCode, holdTicket, problemOf, readHeld, requestBody, scanDetector, searchCustomers, searchProducts, step, totalsOf } from "../client/src/pos/cart.ts";

const method = (id, factor, retailPrice, wholesalePrice = retailPrice) => ({ id, methodName: "piece", factor, retailPrice, wholesalePrice });
const product = (id, extra = {}) => ({ id, name: "Câble souple 2,5", sku: "ELE-" + id, category: "cables", unit: "metre", currentStock: "100.00", retailPrice: "500", wholesalePrice: "400", ...extra });
const line = (qty, price, extra = {}, factor = "1") => { const m = method(extra.methodId ?? 1, factor, price, extra.wholesale ?? price); return { product: product(extra.id ?? 1, extra), methods: [m], method: m, qty }; };
const ticket = (lines, extra = {}) => ({ ...emptyTicket(), lines, ...extra });
const seller = { orderMode: false, canPay: true };
const customer = { id: 9, name: "Awa Ndiaye", phone: "77 123 45 67", type: "retail" };

test("line totals are exact and rounded once", () => {
  const big = [["20", "500"], ["5", "2500"], ["2", "12500"], ["10", "3750"]].map(([q, p], i) => line(q, p, { id: i + 1 }));
  assert.equal(totalsOf(ticket(big)).total, 8500000n);
  assert.equal(totalsOf(ticket([line("2.35", "333.33")], { discount: "0.01" })).total, 78332n);
  assert.equal(totalsOf(ticket([line("2,5", "1000")])).total, 250000n, "a comma is a decimal separator");
});
test("invalid quantities, discounts and stock are refused", () => {
  for (const qty of ["0", "-1", "", "1e3", "1.005", "abc"]) assert.equal(problemOf(ticket([line(qty, "500")]), seller), "quantity", qty);
  assert.equal(problemOf(ticket([]), seller), "empty");
  assert.equal(problemOf(ticket([line("1", "500")], { discount: "501" }), seller), "discount");
  assert.equal(problemOf(ticket([line("1", "500")], { discount: "-5" }), seller), "discount");
  assert.equal(problemOf(ticket([line("101", "500")]), seller), "stock");
  assert.equal(problemOf(ticket([line("8", "500", {}, "12"), line("5", "50", { methodId: 2 })]), seller), "stock", "two units of one product share its stock");
  assert.equal(problemOf(ticket([line("8", "500", {}, "12"), line("4", "50", { methodId: 2 })]), seller), null);
});
test("payment rules", () => {
  const one = [line("1", "8500")];
  assert.equal(problemOf(ticket(one), seller), null);
  assert.equal(problemOf(ticket(one, { paid: "8000" }), seller), "given");
  assert.equal(totalsOf(ticket(one, { paid: "10 000" })).change, 150000n);
  assert.equal(problemOf(ticket(one, { method: "mobile_money" }), seller), "reference");
  assert.equal(problemOf(ticket(one, { mode: "credit" }), seller), "credit-customer");
  assert.equal(problemOf(ticket(one, { mode: "credit", customer }), { orderMode: false, canPay: false }), null);
  assert.equal(problemOf(ticket(one), { orderMode: false, canPay: false }), "no-payment-right");
  for (const paid of ["", "0", "8500", "9000"]) assert.equal(problemOf(ticket(one, { mode: "partial", customer, paid }), seller), "deposit", paid);
  assert.equal(problemOf(ticket(one, { mode: "partial", customer, paid: "5000" }), seller), null);
  assert.equal(problemOf(ticket(one), { orderMode: true, canPay: false }), "order-customer");
});
test("the request carries the exact total and only the money that was given", () => {
  const body = requestBody(ticket([line("2", "4250")], { paid: "10000", label: " Moussa " }), "id", false);
  assert.deepEqual(body, { checkoutRequestId: "id", expectedTotal: "8500.00", customerId: null, customerName: "Moussa", saleType: "retail", discount: "0.00",
    items: [{ productId: 1, salesMethodId: 1, saleQuantity: "2.00" }], payment: { amount: "10000.00", paymentMethod: "cash", referenceNumber: undefined } });
  assert.equal(requestBody(ticket([line("1", "100")], { mode: "credit", customer }), "id", false).payment, undefined);
  assert.deepEqual(Object.keys(requestBody(ticket([line("1", "100")], { customer }), "id", true)), ["checkoutRequestId", "customerId", "status", "items"]);
});
test("a wholesale customer gets the wholesale price", () => {
  const lines = [line("1", "500", { wholesale: "400" })];
  assert.equal(totalsOf(ticket(lines, { customer: { ...customer, type: "hotel" } })).total, 40000n);
  assert.equal(totalsOf(ticket(lines, { customer, priceList: "wholesale" })).total, 50000n);
});
test("minus never leaves a hidden 0.01 quantity", () => {
  assert.equal(step("1", -1), null); assert.equal(step("0.5", -1), null); assert.equal(step("2.5", -1), "1.5"); assert.equal(step("2", 1), "3"); assert.equal(step("", 1), "1");
});
test("cash buttons propose real notes above the total", () => {
  assert.deepEqual(cashSuggestions(730000n), [750000n, 800000n, 1000000n]);
  assert.deepEqual(cashSuggestions(1000000n), []);
  assert.deepEqual(cashSuggestions(0n), []);
  for (const value of cashSuggestions(1234567n)) assert.ok(value > 1234567n && value % 50000n === 0n);
});
test("a code finds one exact product, search ignores accents and word order", () => {
  const list = [product(1, { barcode: "6001234567890" }), product(2, { sku: "6001234567890" }), product(3, { barcode: "777", isActive: false })];
  assert.equal(findByCode(list, " 6001234567890 ")?.id, 1);
  assert.equal(findByCode(list, "ele-1")?.id, 1);
  assert.equal(findByCode(list, "-àà&é\"'(-è_çà")?.id, 1, "scanner on an AZERTY keyboard");
  assert.equal(findByCode(list, "777"), undefined);
  assert.equal(findByCode(list, ""), undefined);
  assert.equal(searchProducts(list, "souple cable").length, 3);
});
test("customers are found by name or phone; default customers are hidden", () => {
  const list = [customer, { id: 1, name: "Client comptoir", isDefault: true }, { id: 2, name: "Ancien", isActive: false }];
  assert.deepEqual(searchCustomers(list, "").map(c => c.id), [9]);
  assert.deepEqual(searchCustomers(list, "123 45").map(c => c.id), [9]);
  assert.equal(customerWithPhone(list, "+221771234567")?.id, 9);
});
test("held tickets keep choices, not prices, and damaged storage is ignored", () => {
  const held = holdTicket(ticket([line("3", "500")], { customer, discount: "50" }), "a", 1);
  assert.deepEqual(readHeld(JSON.stringify([held])), [held]);
  assert.ok(!JSON.stringify(held).includes("77 123"), "no phone number is stored");
  assert.ok(!("price" in held.lines[0]));
  for (const bad of [null, "x", "{}", "[1]", '[{"id":"a","at":1,"lines":[{}]}]', '[{"id":"a","at":1,"lines":[]}]']) assert.deepEqual(readHeld(bad), []);
});
test("a scanner burst is told apart from typing", () => {
  const scan = scanDetector(); let now = 1000, result;
  for (const key of [..."6001234567890", "Enter"]) result = scan(key, now += 8);
  assert.equal(result.code, "6001234567890");
  for (const key of [..."12345", "Enter"]) result = scan(key, now += 150);
  assert.equal(result.code, null);
  for (const key of [..."250", "Enter"]) result = scan(key, now += 5);
  assert.equal(result.code, null, "short fast entries are not codes");
});
