import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { db, base, user, mainShop } from "./harness.mjs";
let admin, clerk; before(async () => { admin = await user("admin", await mainShop()); clerk = await user("employee", await mainShop()); });
after(() => db.end());
test("R-01 losing the database for a moment gives an error, and the POS keeps running", async () => {
  // Rename one table for an instant: every permission lookup fails exactly like a dropped connection.
  await db.query("alter table page_permissions rename to page_permissions_away");
  let codes;
  try { codes = await Promise.all(["sales", "products", "orders"].map(p => Promise.race([clerk.get("/api/" + p), new Promise((_, no) => setTimeout(no, 5000))]).then(r => r.status, () => "connection lost"))); }
  finally { await db.query("alter table page_permissions_away rename to page_permissions"); }
  assert.ok(codes.every(c => c >= 500), codes.join());
  assert.equal(await fetch(base + "/healthz").then(r => r.status, () => "server stopped"), 200);
  assert.equal((await admin.get("/api/sales")).status, 200);
});
test("R-02 malformed identifiers are answered with 4xx, not a server error", async () => {
  for (const p of ["products/abc", "customers/abc", "sales/abc", "orders/abc", "expenses/abc", "users/abc", "follow-ups/abc", "manual-debts/abc", "customers/99999999999", "expenses/99999999999", "shops/performance?from=zzz"])
    { const r = await admin.get("/api/" + p); assert.ok(r.status >= 400 && r.status < 500, p + " " + r.status); }
});
