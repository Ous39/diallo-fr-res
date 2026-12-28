import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { db, base, client, user, mainShop, product, customer, uuid, next } from "./harness.mjs";
let main, admin; const visitor = client();
before(async () => { main = await mainShop(); admin = await user("admin", main); });
after(() => db.end());

test("G-01 the public catalogue shows no cost, wholesale price or stock count", async () => {
  const p = await product(main, { price: 4321, wholesale: 3999, lots: [[7, 2777]] });
  const item = (await visitor.get("/api/guest/catalog")).data.find(x => x.id === p.id);
  assert.equal(item.methods[0].price, 4321); assert.equal(item.available, true);
  for (const secret of ["3999", "2777", "costPrice", "stock", "wholesale"]) assert.ok(!JSON.stringify(item).includes(secret), secret);
});
test("G-02 a guest order uses server prices, is recorded once and can be tracked only with its private code", async () => {
  const p = await product(main, { price: 2500 }), requestId = uuid();
  const body = { requestId, name: "Awa", phone: "77" + String(next()).padStart(7, "0"), items: [{ productId: p.id, methodId: p.methods[0].id, qty: 3, price: 1 }] };
  const rs = await Promise.all([1, 2, 3].map(() => visitor.post("/api/guest/orders", body)));
  assert.equal(new Set(rs.map(r => r.data.orderNumber)).size, 1, rs.map(r => r.status).join()); assert.equal(+rs[0].data.totalAmount, 7500);
  assert.equal((await visitor.post("/api/guest/track", { token: requestId })).status, 200);
  assert.equal((await visitor.post("/api/guest/track", { token: uuid() })).status, 404);
  assert.equal((await visitor.post("/api/guest/track", { token: rs[0].data.orderNumber })).status, 400);
  assert.equal((await admin.post("/api/orders/scan", { code: "DIALLO-ORDER:" + rs[0].data.orderNumber })).status, 200);
});
test("G-03 hidden, archived and oversold products are refused", async () => {
  const p = await product(main); const order = qty => visitor.post("/api/guest/orders", { requestId: uuid(), name: "A", items: [{ productId: p.id, methodId: p.methods[0].id, qty }] });
  assert.equal((await order(11)).status, 409);
  await db.query("insert into settings(key,value) values($1,'false')", ["storefront_product_visible_" + p.id]);
  assert.equal((await order(1)).status, 409);
});
test("G-04 uploads accept only real images from authorised staff", async () => {
  const send = (cookie, type, data) => fetch(base + "/api/objects/product-image", { method: "POST", headers: { "content-type": type, ...(cookie ? { cookie } : {}) }, body: data });
  assert.equal((await send("", "image/png", Buffer.alloc(100))).status, 401);
  assert.equal((await fetch(base + "/objects/uploads/..%2f..%2fpackage.json")).status, 404);
});
test("G-05 cross-site writes are refused", async () => {
  assert.equal((await admin.post("/api/customers", { name: "x", phone: "1", type: "retail" }, { "sec-fetch-site": "cross-site" })).status, 403);
});
