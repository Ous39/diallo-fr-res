import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { db, base, client, user, mainShop, product, customer, line, saleBody, cash, today, next } from "./harness.mjs";
let main, admin, sale;
before(async () => {
  main = await mainShop(); admin = await user("admin", main);
  const p = await product(main, { name: "Ciment <b>CEM II</b> & Fils", price: 4500 });
  sale = (await admin.post("/api/sales?shopId=" + main, saleBody([line(p, 2)], 9000, cash(10000)))).data;
  assert.ok(sale.id, JSON.stringify(sale));
});
after(() => db.end());
const bytes = async path => { // binary body with the same session
  const r = await admin.get(path); return r;
};
test("D-01 the receipt shows the total, the tender and French or English labels, with product names escaped", async () => {
  const fr = (await admin.get(`/api/sales/${sale.id}/receipt/print`)).data, en = (await admin.get(`/api/sales/${sale.id}/receipt/print?lang=en`)).data;
  assert.ok(fr.includes(sale.invoiceNumber)); assert.ok(!fr.includes("<b>CEM II</b>")); assert.match(fr, /9\s?000/);
  assert.match(fr, /lang="fr"/); assert.match(en, /lang="en"/);
});
test("D-02 receipt PDF and image, and report PDF, CSV and Excel are produced", async () => {
  const q = `startDate=${today()}&endDate=${today()}&lang=fr`;
  for (const [path, type] of [[`/api/sales/${sale.id}/receipt/pdf`, "application/pdf"], [`/api/sales/${sale.id}/receipt/image`, "image/png"], [`/api/reports/export/sales?format=pdf&${q}`, "application/pdf"],
    [`/api/reports/export/products?format=csv&${q}`, "text/csv"], [`/api/reports/export/sales?format=xlsx&${q}`, "application/vnd.ms-excel"], [`/api/settlements/export?format=pdf&from=${today()}&to=${today()}`, "application/pdf"], ["/api/orders/qr-poster", "text/html"]]) {
    const r = await bytes(path); assert.equal(r.status, 200, path + " " + JSON.stringify(r.data).slice(0, 200)); assert.ok(r.headers.get("content-type").startsWith(type), path);
  }
});
test("D-03 a forged or altered public receipt link is refused", async () => {
  const anonymous = client();
  assert.equal((await anonymous.get("/receipt/share/abc.def")).status, 404);
  assert.equal((await anonymous.get("/receipt/share/" + Buffer.from(JSON.stringify({ s: sale.id, e: Date.now() + 1e9 })).toString("base64url") + ".AAAA")).status, 404);
});
test("D-04 spreadsheet cells cannot start a formula", async () => {
  const p = await product(main, { name: "=HYPERLINK(1)", price: 100 });
  await admin.post("/api/sales?shopId=" + main, saleBody([line(p, 1)], 100, cash(100)));
  const csv = (await admin.get(`/api/reports/export/products?format=csv&startDate=${today()}&endDate=${today()}`)).data;
  assert.ok(csv.includes("HYPERLINK")); assert.ok(!/(^|[,;"\n])=HYPERLINK/.test(csv), csv.slice(0, 300));
});
test("D-05 a barcode finds one product per branch", async () => {
  const code = "613" + String(next()).padStart(10, "0"), body = n => ({ name: "Scan " + n, sku: "SC" + next(), barcode: code, category: "tools", unit: "piece", retailPrice: "100", wholesalePrice: "90", costPrice: "50", pricingMethods: [{ methodName: "piece", factor: 1, retailPrice: "100", wholesalePrice: "90", isDefault: true }] });
  const a = await admin.post("/api/products?shopId=" + main, body(1)); assert.equal(a.status, 201, JSON.stringify(a.data)); assert.equal(a.data.barcode, code);
  const b = await admin.post("/api/products?shopId=" + main, body(2)); assert.equal(b.status, 409); assert.equal(b.data.code, "DUPLICATE_BARCODE");
  assert.equal((await admin.patch(`/api/products/${a.data.id}?shopId=${main}`, { barcode: "" })).data.barcode, null);
});
test("S-22 an unknown branch in the address is refused instead of showing every branch", async () => {
  assert.equal((await admin.get("/api/sales?shopId=999999")).status, 400);
});
