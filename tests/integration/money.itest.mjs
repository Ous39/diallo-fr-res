import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { db, client, user, grant, mainShop, branch, product, customer, line, saleBody, cash, stock, row, next, uuid, today } from "./harness.mjs";

let main, admin, owner, clerk;
before(async () => {
  main = await mainShop(); await branch();
  owner = await user("back_desk", main); admin = await user("admin", main); clerk = await user("employee", main);
  await grant(owner, clerk.id, ["sales.create", "sales.edit", "sales.undo", "payments.create", "orders.create", "orders.edit", "orders.convert", "orders.cancel", "expenses.create"]);
});
after(() => db.end());
const sell = (who, items, total, extra) => who.post("/api/sales", saleBody(items, total, extra));

test("M-02 totals, change, FIFO cost and stock of a cash sale", async () => {
  const p = await product(main, { price: 1500, lots: [[3, 800], [10, 1000]] });
  const r = await sell(clerk, [line(p, 5)], 7000, { discount: "500", ...cash(10000) });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.deepEqual([r.data.subtotal, r.data.discount, r.data.total, r.data.amountPaid, r.data.balance, r.data.change, r.data.paymentStatus], ["7500.00", "500.00", "7000.00", "7000.00", "0.00", "3000.00", "paid"]);
  assert.equal(await stock(p.id), 8);
  const { rows } = await db.query("select quantity,unit_cost,total_value from stock_movements where reference_number=$1 order by id", [r.data.invoiceNumber]);
  assert.deepEqual(rows.map(x => [+x.quantity, +x.unit_cost, +x.total_value]), [[3, 800, 2400], [2, 1000, 2000]]);
});

test("M-03 the same checkout sent several times at once records one sale", async () => {
  const p = await product(main); const body = saleBody([line(p, 2)], 2000, cash(5000));
  const rs = await Promise.all(Array.from({ length: 6 }, () => clerk.post("/api/sales", body)));
  assert.ok(rs.every(r => [200, 201].includes(r.status)), rs.map(r => r.status).join());
  assert.equal(new Set(rs.map(r => r.data.id)).size, 1); assert.equal(await stock(p.id), 8);
  assert.ok(rs.every(r => r.data.change === "3000.00"));
  assert.equal(+(await db.query("select count(*) n from payments where sale_id=$1", [rs[0].data.id])).rows[0].n, 1);
});

test("M-04 two cashiers cannot both sell the last item", async () => {
  const p = await product(main, { lots: [[1, 500]] }); const second = await user("employee", main);
  await grant(owner, second.id, ["sales.create", "payments.create"]);
  const rs = await Promise.all([clerk, second, clerk, second].map(c => sell(c, [line(p, 1)], 1000, cash(1000))));
  assert.equal(rs.filter(r => r.status === 201).length, 1, rs.map(r => r.status).join());
  assert.ok(rs.filter(r => r.status !== 201).every(r => [400, 409].includes(r.status))); assert.equal(await stock(p.id), 0);
});

test("M-05 credit sale, partial payments, stale balance and credit limit", async () => {
  const p = await product(main, { price: 10000, lots: [[20, 7000]] }), c = await customer(main, { creditLimit: 50000 });
  const s = await sell(clerk, [line(p, 5)], 50000, { customerId: c.id, ...cash(10000) });
  assert.equal(s.data.paymentStatus, "partial"); assert.equal(+(await row("customers", c.id)).current_balance, 40000);
  assert.equal((await sell(clerk, [line(p, 2)], 20000, { customerId: c.id })).status, 400);
  const pay = (amount, expectedBalance) => clerk.post("/api/payments", { saleId: s.data.id, amount, paymentMethod: "cash", expectedBalance });
  const twice = await Promise.all([pay("15000", "40000.00"), pay("15000", "40000.00")]);
  assert.deepEqual(twice.map(r => r.status).sort(), [201, 409]);
  assert.equal((await pay("30000", "25000.00")).status, 400);
  assert.equal((await pay("25000", "25000.00")).status, 201);
  const saved = await row("sales", s.data.id);
  assert.deepEqual([+saved.amount_paid, +saved.balance, saved.payment_status], [50000, 0, "paid"]);
  assert.equal(+(await row("customers", c.id)).current_balance, 0);
});

test("M-06 a deactivated customer cannot buy", async () => {
  const p = await product(main), c = await customer(main);
  await db.query("update customers set is_active=false where id=$1", [c.id]);
  assert.equal((await sell(clerk, [line(p, 1)], 1000, { customerId: c.id })).status, 400); assert.equal(await stock(p.id), 10);
});

test("M-07 cancelling an unpaid sale restores stock lots and the debt", async () => {
  const p = await product(main, { lots: [[2, 500], [5, 700]] }), c = await customer(main);
  const s = await sell(clerk, [line(p, 4)], 4000, { customerId: c.id });
  const current = await clerk.get("/api/sales/" + s.data.id);
  assert.equal((await clerk.post(`/api/sales/${s.data.id}/cancel`, { reason: "erreur", expectedUpdatedAt: current.data.updatedAt })).status, 200);
  const { rows } = await db.query("select remaining_quantity q from inventory_batches where product_id=$1 order by received_date", [p.id]);
  assert.deepEqual(rows.map(x => +x.q), [2, 5]); assert.equal(+(await row("customers", c.id)).current_balance, 0);
  assert.equal((await clerk.post(`/api/sales/${s.data.id}/cancel`, { reason: "encore", expectedUpdatedAt: current.data.updatedAt })).status, 404);
});

test("M-08 an order is converted once, collected and picked up without changing revenue", async () => {
  const p = await product(main, { price: 8500 }), c = await customer(main), key = uuid();
  const make = () => clerk.post("/api/orders", { checkoutRequestId: key, customerId: c.id, items: [line(p, 10)] });
  const [a, b] = await Promise.all([make(), make()]);
  assert.equal(a.data.id, b.data.id, a.status + "/" + b.status); assert.equal(await stock(p.id), 10);
  const pay = { tender: "50000", method: "cash", pickupLater: true, expectedBalance: "85000.00" };
  const conv = await Promise.all([1, 2, 3].map(() => clerk.post(`/api/orders/${a.data.id}/convert-to-sale`, pay)));
  assert.equal(conv.filter(r => r.status === 201).length, 1, conv.map(r => r.status).join()); assert.equal(await stock(p.id), 0);
  assert.equal((await clerk.post(`/api/orders/${a.data.id}/pickup`)).status, 409);
  const due = { tender: "40000", method: "cash", expectedBalance: "35000.00" };
  const paid = await Promise.all([1, 2].map(() => clerk.post(`/api/orders/${a.data.id}/pay-balance`, due)));
  assert.equal(paid.filter(r => r.data.created).length, 1); assert.equal(paid.find(r => r.data.created).data.change, "5000.00");
  assert.equal((await clerk.post(`/api/orders/${a.data.id}/pickup`)).status, 200);
  assert.equal(+(await db.query("select sum(amount) s from payments where sale_id=(select sale_id from orders where id=$1)", [a.data.id])).rows[0].s, 85000);
});

test("M-09 selling a box, a half box and pieces keeps exact stock when stock is counted in pieces", async () => {
  const p = await product(main, { unit: "piece", lots: [[24, 50]], methods: [["piece", 1, 100, 90], ["box", 12, 1100, 1000]] });
  const r = await sell(clerk, [line(p, 1, 1), line(p, 5, 0)], 1600, cash(1600));
  assert.equal(r.status, 201, JSON.stringify(r.data)); assert.equal(await stock(p.id), 7);
});

test("M-10 a product whose units cannot be converted exactly is refused with an explanation", async () => {
  const body = { name: "Vis", sku: "VIS" + next(), category: "tools", unit: "box", subUnitName: "piece", subUnitsPerUnit: "12", retailPrice: "1200", wholesalePrice: "1100", costPrice: "900",
    pricingMethods: [{ methodName: "box", factor: 1, retailPrice: "1200", wholesalePrice: "1100", isDefault: true }, { methodName: "piece", factor: 0.083333, retailPrice: "100", wholesalePrice: "92" }] };
  const r = await admin.post("/api/products?shopId=" + main, body);
  assert.equal(r.status, 400); assert.match(r.data.message, /piece/i); assert.equal(r.data.code, "UNIT_NOT_EXACT");
  const good = await admin.post("/api/products?shopId=" + main, { ...body, unit: "piece", subUnitName: null, subUnitsPerUnit: null, pricingMethods: [{ ...body.pricingMethods[1], factor: 1 }, { ...body.pricingMethods[0], factor: 12, isDefault: false }] });
  assert.equal(good.status, 201, JSON.stringify(good.data));
});

test("M-21 times are right and corrections work when the database server runs on another time zone", async () => {
  assert.equal((await db.query("select setting from pg_db_role_setting, unnest(setconfig) setting where setdatabase=(select oid from pg_database where datname=current_database())")).rows[0].setting, "TimeZone=Europe/Berlin");
  const p = await product(main), c = await customer(main, { creditLimit: 100000 });
  const sale = await clerk.post("/api/sales", saleBody([line(p, 1)], 1000, { customerId: c.id }));
  assert.equal(sale.status, 201, JSON.stringify(sale.data));
  assert.ok(Math.abs(Date.now() - new Date(sale.data.createdAt)) < 60_000, "sale recorded at " + sale.data.createdAt);
  const now = (await clerk.get("/api/sales/" + sale.data.id)).data;
  assert.equal((await clerk.post(`/api/sales/${sale.data.id}/cancel`, { reason: "erreur", expectedUpdatedAt: now.updatedAt })).status, 200, "a new sale can be cancelled");
});

test("M-18 an order retry with a changed cart is refused instead of returning the old order", async () => {
  const p = await product(main), c = await customer(main), checkoutRequestId = uuid();
  const make = qty => clerk.post("/api/orders", { checkoutRequestId, customerId: c.id, items: [line(p, qty)] });
  const first = await make(2), again = await make(2), changed = await make(3);
  assert.equal(first.status, 201); assert.equal(again.status, 200); assert.equal(again.data.id, first.data.id); assert.equal(again.data.replayed, true);
  assert.equal(changed.status, 409); assert.equal(changed.data.code, "ORDER_ALREADY_SAVED");
});

test("M-19 changing the stock unit of a product that has stock needs a confirmation", async () => {
  const p = await product(main, { unit: "piece" });
  const body = { unit: "box", pricingMethods: [{ methodName: "box", factor: 1, retailPrice: "1000", wholesalePrice: "900", isDefault: true }] };
  const refused = await admin.patch(`/api/products/${p.id}?shopId=${main}`, body);
  assert.equal(refused.status, 409); assert.equal(refused.data.code, "UNIT_CHANGE"); assert.equal((await row("products", p.id)).unit, "piece");
  const confirmed = await admin.patch(`/api/products/${p.id}?shopId=${main}`, { ...body, confirmUnitChange: true });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.data)); assert.equal((await row("products", p.id)).unit, "box");
});

test("M-11 dashboard, sales report, product report and branch page agree", async () => {
  const shop = await branch(), boss = await user("admin", shop), seller = await user("employee", shop);
  await grant(owner, seller.id, ["sales.create", "payments.create", "sales.edit", "reports.finance"]);
  const p = await product(shop, { price: 2000, lots: [[4, 1000], [10, 1200]] }), archived = await product(shop), c = await customer(shop);
  await db.query("update products set is_active=false where id=$1", [archived.id]);
  assert.equal((await sell(seller, [line(p, 6)], 11000, { discount: "1000", ...cash(11000) })).status, 201);
  assert.equal((await sell(seller, [line(p, 2)], 4000, { customerId: c.id })).status, 201);
  await db.query("insert into expenses(category,amount,description,expense_date,is_approved,created_by,shop_id) values('fuel',500,'ok',now(),true,$1,$2),('fuel',300,'pending',now(),false,$1,$2),('fuel',900,'old',now()-interval '200 days',true,$1,$2)", [seller.id, shop]);
  const q = `shopId=${shop}`, range = `startDate=${today()}&endDate=${today()}`;
  const [dash, rep, prod, perf] = await Promise.all([boss.get("/api/dashboard/stats?" + q), boss.get(`/api/reports/stats?${q}&${range}`), boss.get(`/api/reports/products?${q}&${range}`), boss.get(`/api/shops/performance?from=${today()}&to=${today()}`)]);
  const b = perf.data.branches.find(x => x.id === shop);
  assert.equal(+dash.data.totalRevenue, 15000); assert.equal(+rep.data.salesSummary.totalRevenue, 15000); assert.equal(+b.revenue, 15000);
  assert.equal(prod.data.reduce((s, x) => s + +x.totalRevenue, 0), 15000, "product revenue after discount");
  assert.equal(+dash.data.pendingPayments, 4000); assert.equal(+rep.data.paymentStats.pendingAmount, 4000);
  assert.equal(dash.data.totalProducts, rep.data.inventoryStats.totalProducts, "active products"); assert.equal(dash.data.totalProducts, 1);
  assert.equal(+b.expenses, 500, "approved expenses by expense date");
  assert.equal(+b.costOfGoods, 4 * 1000 + 4 * 1200); assert.equal(+b.profit, 15000 - 8800 - 500);
});

test("M-12 a settlement counts cash in and out, and a submitted one cannot be duplicated", async () => {
  const shop = await branch(), seller = await user("employee", shop);
  await grant(owner, seller.id, ["sales.create", "payments.create", "settlements.create"]);
  const p = await product(shop, { price: 5000 });
  await sell(seller, [line(p, 2)], 10000, cash(20000));
  await sell(seller, [line(p, 1)], 5000, { payment: { amount: "5000", paymentMethod: "mobile_money", referenceNumber: "W-1" } });
  await db.query("insert into expenses(category,amount,description,expense_date,is_approved,created_by,shop_id) values('fuel',1500,'x',now(),true,$1,$2)", [seller.id, shop]);
  const d = `from=${today()}&to=${today()}`;
  const sum = await seller.get(`/api/settlements/advanced-summary?${d}&openingFloat=2000`);
  assert.equal(sum.data.cashAccountability.expectedCash, 10500); assert.equal(sum.data.cashAccountability.totalNonCashCollections, 5000);
  const body = { from: today(), to: today(), openingFloat: 2000, actualCashCounted: 10400, expectedCash: 10500 };
  const rs = await Promise.all([1, 2].map(() => seller.post("/api/settlements/advanced", body)));
  assert.deepEqual(rs.map(r => r.status).sort(), [201, 409]); assert.equal(+rs.find(r => r.status === 201).data.variance, -100);
  assert.equal((await seller.post(`/api/settlements/advanced/${rs.find(r => r.status === 201).data.id}/approve`, { status: "approved" })).status, 403);
});

test("M-13 stock bought partly on credit must name the supplier who is owed", async () => {
  const p = await product(main);
  const r = await admin.post("/api/inventory/batches?shopId=" + main, { productId: p.id, quantity: "10", costPrice: "100", amountPaid: "400" });
  assert.equal(r.status, 400, JSON.stringify(r.data));
  const s = (await db.query("insert into suppliers(name,shop_id) values('Fournisseur',$1) returning id", [main])).rows[0];
  assert.equal((await admin.post("/api/inventory/batches?shopId=" + main, { productId: p.id, supplierId: s.id, quantity: "10", costPrice: "100", amountPaid: "400" })).status, 201);
  assert.equal(+(await row("suppliers", s.id)).current_balance, 600);
  const pay = () => admin.post("/api/supplier-payments?shopId=" + main, { supplierId: s.id, amount: "600", paymentMethod: "cash" });
  assert.deepEqual((await Promise.all([pay(), pay()])).map(x => x.status).sort(), [201, 409]);
});

test("M-14 a customer with history is archived, never lost, and the answer is clear", async () => {
  const p = await product(main), c = await customer(main), unused = await customer(main);
  await sell(clerk, [line(p, 1)], 1000, { customerId: c.id });
  assert.equal((await admin.del("/api/customers/" + c.id)).status, 409);
  assert.ok(await row("customers", c.id));
  assert.equal((await admin.del("/api/customers/" + unused.id)).status, 200);
  const system = (await db.query("select id from customers where is_default limit 1")).rows[0];
  assert.equal((await admin.del("/api/customers/" + system.id)).status, 403);
});

test("M-15 manual debt payments cannot be taken twice", async () => {
  const c = await customer(main);
  const d = await admin.post("/api/manual-debts?shopId=" + main, { customerId: c.id, debtType: "cash_loan", amount: "9000" });
  const pay = () => admin.post("/api/manual-debt-payments?shopId=" + main, { manualDebtId: d.data.id, amount: "4000", paymentMethod: "cash", expectedBalance: "9000.00" });
  assert.deepEqual((await Promise.all([pay(), pay()])).map(r => r.status).sort(), [201, 400]);
  assert.equal(+(await row("customers", c.id)).current_balance, 5000);
});

test("M-16 the Back Desk health panel counts real problems", async () => {
  const p = await product(main, { lots: [[1, 10]] });
  await db.query("update products set low_stock_threshold=5 where id=$1", [p.id]);
  await db.query("insert into expenses(category,amount,description,is_approved,created_by,shop_id) values('fuel',10,'wait',false,$1,$2)", [clerk.id, main]);
  const c = await customer(main);
  await db.query("insert into orders(order_number,customer_id,total_amount,shop_id) values($1,$2,1,$3)", ["ORD-H-" + next(), c.id, main]);
  await db.query("insert into follow_ups(customer_id,type,subject,due_date,shop_id) values($1,'call','late',now()-interval '3 days',$2)", [c.id, main]);
  const o = (await owner.get("/api/backdesk/overview")).data.totals, i = (await owner.get("/api/backdesk/advanced-insights")).data;
  assert.ok(o.lowStockProducts > 0, "low stock"); assert.ok(o.pendingOrders > 0, "open orders"); assert.ok(o.overdueFollowUps > 0, "follow-ups");
  assert.ok(i.issues.find(x => x.key === "pending_expenses").count > 0, "expenses"); assert.ok(i.stockWatchlist.length > 0, "watchlist");
});

test("M-17 expenses of an approved settlement are locked", async () => {
  const shop = await branch(), boss = await user("admin", shop);
  const e = (await db.query("insert into expenses(category,amount,description,expense_date,is_approved,created_by,shop_id) values('fuel',1000,'x','2020-01-05',true,$1,$2) returning id", [boss.id, shop])).rows[0];
  await db.query("insert into cash_settlements(shop_id,status,locked_period,period_from,period_to,reference_number) values($1,'approved',true,'2020-01-05','2020-01-05 23:59:59',$2)", [shop, "SET-" + next()]);
  assert.equal((await boss.patch("/api/expenses/" + e.id, { amount: "1" })).status, 409);
  assert.equal((await boss.del("/api/expenses/" + e.id)).status, 409);
  assert.equal(+(await row("expenses", e.id)).amount, 1000);
});
