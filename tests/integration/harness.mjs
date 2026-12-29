// HTTP + PostgreSQL helpers. script/test-integration.mjs creates a throwaway database and starts the server.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import bcrypt from "bcrypt";
import pg from "pg";

export const base = process.env.TEST_BASE_URL;
const url = new URL(process.env.TEST_DATABASE_URL || "postgres://missing/none");
if (!base || !["127.0.0.1", "localhost"].includes(new URL(base).hostname) || !/^\/diallo_freres_test_[a-z0-9_]+$/.test(url.pathname))
  throw Error("Run these tests with: npm run test:integration (they refuse any database that is not a throwaway test database)");
export const db = new pg.Pool({ connectionString: url.toString(), max: 5, options: "-c timezone=Africa/Dakar" });
export const PASSWORD = "Integration-Test-1";
export const uuid = () => crypto.randomUUID();
let n = Date.now() % 1e6;
export const next = () => ++n;

export function client() {
  let cookie = "";
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, {
      method, redirect: "manual",
      headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.getSetCookie?.() ?? [];
    for (const c of set) if (/\.sid=/.test(c)) cookie = c.split(";")[0];
    const text = await res.text();
    let data = text; try { data = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, data, headers: res.headers };
  };
  return {
    get: (p, h) => call("GET", p, undefined, h), post: (p, b = {}, h) => call("POST", p, b, h), put: (p, b, h) => call("PUT", p, b, h),
    patch: (p, b, h) => call("PATCH", p, b, h), del: (p, b, h) => call("DELETE", p, b, h),
    login: async (email, password = PASSWORD) => call("POST", "/api/auth/login", { email, password }),
  };
}
const hash = bcrypt.hashSync(PASSWORD, 4);
export async function user(role, shopId, extra = {}) {
  const email = extra.email || `${role}${next()}@test.local`;
  const { rows: [row] } = await db.query(
    "insert into users(email,password,first_name,last_name,role,shop_id,is_active) values($1,$2,'Test',$3,$4,$5,true) returning *", [email, hash, role + n, role, shopId]);
  const c = client();
  const r = await c.login(email);
  assert.equal(r.status, 200, "login " + JSON.stringify(r.data));
  return Object.assign(c, { id: row.id, email });
}
export async function grant(admin, id, keys) {
  const r = await admin.put("/api/action-permissions/user/" + id, { permissions: keys.map(actionKey => ({ actionKey, canAccess: true })) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
}
export async function mainShop() { return (await db.query("select id from shops where is_default")).rows[0].id; }
export async function branch() {
  const { rows: [s] } = await db.query("insert into shops(name,code,is_active) values($1,$2,true) returning id", ["Branch " + next(), "B" + n]);
  await db.query("insert into settings(key,value) values('branch_management_enabled_for_admin','true') on conflict(key) do update set value='true'");
  return s.id;
}
/** Product with one or more stock lots: [[qty,cost],...] */
export async function product(shopId, { price = 1000, wholesale = 900, lots = [[10, 600]], unit = "piece", methods, ...extra } = {}) {
  const id = next();
  const { rows: [p] } = await db.query(
    `insert into products(name,sku,category,unit,retail_price,wholesale_price,cost_price,shop_id,sub_unit_name,sub_units_per_unit)
     values($1,$2,'tools',$3,$4,$5,$6,$7,$8,$9) returning *`,
    [extra.name || "Article " + id, "SKU" + id, unit, price, wholesale, lots[0]?.[1] ?? 0, shopId, extra.subUnitName ?? null, extra.subUnitsPerUnit ?? null]);
  const list = methods || [[unit, 1, price, wholesale]];
  p.methods = [];
  for (const [name, factor, r, w] of list) p.methods.push((await db.query(
    "insert into product_sales_methods(product_id,method_name,factor,retail_price,wholesale_price,is_default) values($1,$2,$3,$4,$5,$6) returning *",
    [p.id, name, factor, r, w, p.methods.length === 0])).rows[0]);
  for (const [i, [q, c]] of lots.entries()) await db.query(
    "insert into inventory_batches(product_id,batch_number,quantity,remaining_quantity,cost_price,total_cost,amount_paid,shop_id,received_date) values($1,$2,$3,$3,$4,$5,$5,$6,now()-($7||' days')::interval)",
    [p.id, `LOT${id}-${i}`, q, c, q * c, shopId, lots.length - i]);
  return p;
}
export async function customer(shopId, extra = {}) {
  return (await db.query("insert into customers(name,type,phone,shop_id,credit_limit) values($1,$2,$3,$4,$5) returning *",
    [extra.name || "Client " + next(), extra.type || "retail", extra.phone || "77" + String(next()).padStart(7, "0"), shopId, extra.creditLimit ?? 0])).rows[0];
}
export const line = (p, qty, method = 0) => ({ productId: p.id, salesMethodId: p.methods[method].id, saleQuantity: String(qty) });
export const saleBody = (items, total, extra = {}) => ({ checkoutRequestId: uuid(), expectedTotal: Number(total).toFixed(2), items, ...extra });
export const cash = amount => ({ payment: { amount: String(amount), paymentMethod: "cash" } });
export const stock = async id => Number((await db.query("select coalesce(sum(remaining_quantity),0) q from inventory_batches where product_id=$1", [id])).rows[0].q);
export const row = async (table, id) => (await db.query(`select * from ${table} where id=$1`, [id])).rows[0];
export const today = () => new Date().toISOString().slice(0, 10);
