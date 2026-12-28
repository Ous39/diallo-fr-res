import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { db, user, grant, mainShop, product, customer, line, saleBody, cash, today } from "./harness.mjs";
let main, clerk; const month = today().slice(2, 7).replace("-", "");
before(async () => { main = await mainShop(); clerk = await user("employee", main); await grant(await user("back_desk", main), clerk.id, ["sales.create", "payments.create"]); });
after(() => db.end());
const sell = (who, items, total, extra) => who.post("/api/sales", saleBody(items, total, extra));
// Runs after the other money tests because it uses up every four-digit number of the month.
test("M-01 a sale still succeeds when invoice numbers of the month collide", async () => {
  const c = await customer(main);
  await db.query(`insert into sales(invoice_number,customer_id,subtotal,total,amount_paid,balance,shop_id,created_at)
    select 'INV-${month}-'||lpad(g::text,4,'0'),$1,0,0,0,0,$2,now()-interval '20 years' from generate_series(0,9999) g on conflict do nothing`, [c.id, main]);
  const p = await product(main);
  const r = await sell(clerk, [line(p, 1)], 1000, cash(1000));
  assert.equal(r.status, 201, JSON.stringify(r.data)); assert.match(r.data.invoiceNumber, /^INV-\d{4}-\d{4,}$/);
});

