import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { db, client, user, grant, mainShop, branch, customer, row, next, PASSWORD } from "./harness.mjs";

let main, other, admin, owner, clerk, outsider;
before(async () => {
  main = await mainShop(); other = await branch();
  admin = await user("admin", main); owner = await user("back_desk", main);
  clerk = await user("employee", main); outsider = await user("employee", other);
});
after(() => db.end());

test("S-01 an administrator cannot lift the limits set by the owner through generic settings", async () => {
  for (const [key, value] of [["admin_can_create_admins", "true"], ["admin_admin_creation_limit", "99"], ["admin_user_creation_limit", "999"], ["branch_management_enabled_for_admin", "true"]]) {
    const before = (await db.query("select value from settings where key=$1", [key])).rows[0]?.value;
    const r = await admin.post("/api/settings", { key, value });
    assert.equal(r.status, 403, key);
    assert.equal((await db.query("select value from settings where key=$1", [key])).rows[0]?.value, before);
  }
  assert.equal((await admin.post("/api/settings", { key: "business_opening_hours", value: "8h-19h" })).status, 200);
});

test("S-02 an employee cannot approve or reassign an expense by editing it", async () => {
  await grant(owner, clerk.id, ["expenses.create", "expenses.edit"]);
  const made = await clerk.post("/api/expenses", { category: "fuel", amount: "5000", description: "Gasoil", expenseDate: new Date().toISOString() });
  assert.equal(made.status, 201, JSON.stringify(made.data));
  await clerk.patch("/api/expenses/" + made.data.id, { isApproved: true, approvedBy: clerk.id, createdBy: admin.id, shopId: other, description: "Gasoil camion" });
  const saved = await row("expenses", made.data.id);
  assert.equal(saved.is_approved, false); assert.equal(saved.created_by, clerk.id); assert.equal(saved.shop_id, main);
});

test("S-03 expense amounts must be positive", async () => {
  for (const amount of ["-5000", "0", "abc", "1.005"]) {
    const r = await clerk.post("/api/expenses", { category: "fuel", amount, description: "x", expenseDate: new Date().toISOString() });
    assert.equal(r.status, 400, amount + " " + r.status);
  }
  const ok = await clerk.post("/api/expenses", { category: "fuel", amount: "100", description: "x", expenseDate: new Date().toISOString() });
  assert.equal((await clerk.patch("/api/expenses/" + ok.data.id, { amount: "-1" })).status, 400);
});

test("S-04 the owner (Back Desk) can open and edit any expense", async () => {
  const made = await clerk.post("/api/expenses", { category: "fuel", amount: "700", description: "x", expenseDate: new Date().toISOString() });
  assert.equal((await owner.get("/api/expenses/" + made.data.id)).status, 200);
  assert.equal((await owner.patch("/api/expenses/" + made.data.id, { description: "corrigé" })).status, 200);
});

test("S-05 customer records of another branch are not readable by ID", async () => {
  const c = await customer(main, { name: "Private customer" });
  await db.query("insert into follow_ups(customer_id,type,subject,due_date,shop_id,created_by) values($1,'call','secret',now(),$2,$3)", [c.id, main, clerk.id]);
  for (const path of [`/api/customers/${c.id}`, `/api/customers/${c.id}/follow-ups`, `/api/customers/${c.id}/custom-fields`, `/api/customers/${c.id}/appointments`, `/api/debtors/${c.id}/sales`])
    assert.equal((await outsider.get(path)).status, 404, path);
  assert.equal((await clerk.get(`/api/customers/${c.id}`)).status, 200);
});

test("S-06 follow-ups obey page permission and branch, and cannot be mass-assigned", async () => {
  const c = await customer(main);
  const { rows: [f] } = await db.query("insert into follow_ups(customer_id,type,subject,due_date,shop_id,created_by) values($1,'call','secret',now(),$2,$3) returning id", [c.id, main, clerk.id]);
  assert.equal((await outsider.get("/api/follow-ups/" + f.id)).status, 404);
  assert.equal((await outsider.put("/api/follow-ups/" + f.id, { subject: "hacked" })).status, 404);
  assert.equal((await outsider.post(`/api/follow-ups/${f.id}/complete`)).status, 404);
  assert.equal((await outsider.del("/api/follow-ups/" + f.id)).status, 404);
  assert.equal((await row("follow_ups", f.id)).subject, "secret");
  await clerk.put("/api/follow-ups/" + f.id, { subject: "ok", shopId: other, createdBy: admin.id });
  const saved = await row("follow_ups", f.id);
  assert.deepEqual([saved.subject, saved.shop_id, saved.created_by], ["ok", main, clerk.id]);
  const blocked = await user("employee", main);
  await owner.put("/api/page-permissions/user/" + blocked.id, { permissions: [{ pagePath: "/follow-ups", canAccess: false }] });
  assert.equal((await blocked.get("/api/follow-ups")).status, 403);
});

test("S-07 appointments are limited to staff allowed to use them, within the branch", async () => {
  const c = await customer(main);
  const { rows: [a] } = await db.query("insert into appointments(customer_id,title,start_time,end_time,created_by) values($1,'secret',now(),now(),$2) returning id", [c.id, clerk.id]);
  assert.ok([403, 404].includes((await outsider.get("/api/appointments/" + a.id)).status));
  assert.ok([403, 404].includes((await outsider.del("/api/appointments/" + a.id)).status));
  const list = await outsider.get("/api/appointments");
  assert.ok(list.status === 403 || !list.data.some(x => x.id === a.id));
  assert.ok(await row("appointments", a.id));
});

test("S-08 settlement history of colleagues is private", async () => {
  await db.query("insert into settlement_history(user_id,period_from,period_to,total_sales,total_payments,total_expenses,net_amount,settled_by) values($1,now(),now(),1,1,0,1,$1)", [admin.id]);
  const r = await clerk.get("/api/settlement-history");
  assert.ok(r.status === 403 || r.data.every(x => x.userId === clerk.id), "leaks " + r.status);
  const byUser = await clerk.get("/api/settlement-history?userId=" + admin.id);
  assert.ok(byUser.status === 403 || byUser.data.length === 0);
});

test("S-09 unpublished pages stay hidden from employees", async () => {
  const { rows: [p] } = await db.query("insert into custom_pages(title,slug,content,is_published) values('Draft',$1,'x',false) returning id,slug", ["draft" + next()]);
  assert.equal((await clerk.get("/api/custom-pages/" + p.id)).status, 404);
  assert.equal((await clerk.get("/api/custom-pages/slug/" + p.slug)).status, 404);
  assert.equal((await admin.get("/api/custom-pages/" + p.id)).status, 200);
});

test("S-10 password change enforces a minimum and never reports a change that did not happen", async () => {
  const u = await user("employee", main);
  assert.equal((await u.patch("/api/auth/password", { currentPassword: PASSWORD, newPassword: "1" })).status, 400);
  assert.equal((await u.patch("/api/auth/password", { currentPassword: PASSWORD })).status, 400);
  assert.equal((await client().login(u.email)).status, 200);
});

test("S-11 employees cannot change their identity through the legacy profile route", async () => {
  const u = await user("employee", main);
  await u.patch("/api/auth/profile", { email: "stolen" + next() + "@test.local", firstName: "Boss" });
  const saved = await row("users", u.id);
  assert.equal(saved.email, u.email); assert.equal(saved.first_name, "Test");
});

test("S-12 an administrator resetting a password signs out the old sessions", async () => {
  const u = await user("employee", main);
  assert.equal((await owner.patch("/api/users/" + u.id, { password: "New-password-1" })).status, 200);
  assert.equal((await u.get("/api/auth/me")).status, 401);
});

test("S-13 repeated wrong passwords are slowed down for the account, without telling who exists", async () => {
  const u = await user("employee", main); const c = client(); const codes = [];
  for (let i = 0; i < 12; i++) codes.push((await c.login(u.email, "wrong-password")).status);
  assert.ok(codes.includes(429), codes.join());
  const ghost = "ghost" + next() + "@test.local"; const g = [];
  for (let i = 0; i < 12; i++) g.push((await c.login(ghost, "wrong-password")).status);
  assert.deepEqual(g, codes);
});

test("S-14 sign-in ignores capital letters in the email address", async () => {
  const email = "Moussa" + next() + "@Test.local"; await user("employee", main, { email });
  assert.equal((await client().login(email.toLowerCase())).status, 200);
  assert.equal((await owner.post("/api/users", { email: email.toUpperCase(), password: PASSWORD, firstName: "A", lastName: "B", role: "employee", shopId: main })).status, 400);
});

test("S-15 employees cannot raise a credit limit", async () => {
  const c = await customer(main, { creditLimit: 1000 });
  await clerk.patch("/api/customers/" + c.id, { creditLimit: "99999999", address: "Dakar" });
  assert.equal(Number((await row("customers", c.id)).credit_limit), 1000);
  const made = await clerk.post("/api/customers", { name: "Nouveau", phone: "78" + String(next()).padStart(7, "0"), type: "retail", creditLimit: "5000000" });
  assert.ok(made.status === 403 || Number((await row("customers", made.data.id)).credit_limit) === 0);
  assert.equal((await admin.patch("/api/customers/" + c.id, { creditLimit: "2000" })).status, 200);
});

test("S-16 supplier balances come only from purchases and payments", async () => {
  const s = await admin.post("/api/suppliers", { name: "Fournisseur " + next(), currentBalance: "123456", shopId: main });
  assert.equal(s.status, 201, JSON.stringify(s.data));
  assert.equal(Number((await row("suppliers", s.data.id)).current_balance), 0);
  await admin.patch(`/api/suppliers/${s.data.id}?shopId=${main}`, { currentBalance: "999", phone: "770000000" });
  const saved = await row("suppliers", s.data.id);
  assert.equal(Number(saved.current_balance), 0); assert.equal(saved.phone, "770000000");
});

test("S-17 creating a manual debt needs an explicit permission", async () => {
  const u = await user("employee", main), c = await customer(main);
  const body = { customerId: c.id, debtType: "cash_loan", amount: "1000" };
  assert.equal((await u.post("/api/manual-debts", body)).status, 403);
  await grant(owner, u.id, ["payments.create"]);
  assert.equal((await u.post("/api/manual-debts", body)).status, 201);
});

test("S-18 developer hand-off notes are not shown to every employee", async () => {
  await db.query("insert into settings(key,value) values('developer_handoff_notes','server password hint') on conflict(key) do update set value=excluded.value");
  assert.ok(!JSON.stringify((await clerk.get("/api/ui-config")).data).includes("server password hint"));
  assert.ok(JSON.stringify((await owner.get("/api/ui-config")).data).includes("server password hint"));
});

test("S-23 the approve-expenses permission works, within the branch and never for one's own expense", async () => {
  const other = await branch(), seller = await user("employee", main), chief = await user("employee", main), outsider = await user("employee", other);
  await grant(owner, seller.id, ["expenses.create"]);
  for (const one of [chief, outsider]) await grant(owner, one.id, ["expenses.create", "expenses.approve"]);
  const spend = async who => (await who.post("/api/expenses", { category: "fuel", amount: "500", description: "essence", expenseDate: new Date().toISOString() })).data;
  const theirs = await spend(seller), own = await spend(chief);
  assert.equal((await seller.post(`/api/expenses/${theirs.id}/approve`)).status, 403);
  assert.equal((await outsider.post(`/api/expenses/${theirs.id}/approve`)).status, 404);
  assert.equal((await chief.post(`/api/expenses/${own.id}/approve`)).status, 403);
  assert.equal((await chief.post(`/api/expenses/${theirs.id}/approve`)).status, 200);
  assert.equal((await row("expenses", theirs.id)).is_approved, true);
});

test("S-24 two-step sign-in: codes, single-use backup codes, five attempts, no readable backup codes", async () => {
  const { authenticator } = (await import("otplib")).default ?? await import("otplib");
  const person = await user("employee", main);
  const setup = await person.post("/api/auth/2fa/setup");
  assert.equal(setup.status, 200); assert.equal(setup.data.backupCodes.length, 8);
  assert.equal((await person.post("/api/auth/2fa/verify", { code: "000000" })).status, 400);
  assert.equal((await person.post("/api/auth/2fa/verify", {})).status, 400);
  assert.equal((await person.post("/api/auth/2fa/verify", { code: authenticator.generate(setup.data.secret) })).status, 200);
  const stored = (await row("users", person.id)).two_factor_backup_codes;
  for (const code of setup.data.backupCodes) assert.ok(!JSON.stringify(stored).includes(code), "backup codes are not readable in the database");
  const signIn = async code => { const c = client(), first = await c.login(person.email); assert.equal(first.data.requiresTwoFactor ?? first.data.twoFactorRequired ?? true, true); assert.equal((await c.get("/api/products")).status, 401); return { c, r: await c.post("/api/auth/verify-2fa", { code }) }; };
  assert.equal((await signIn(authenticator.generate(setup.data.secret))).r.status, 200);
  assert.equal((await signIn(setup.data.backupCodes[0].toLowerCase())).r.status, 200);
  assert.equal((await signIn(setup.data.backupCodes[0])).r.status, 401, "a backup code works once");
  await db.query("update users set two_factor_backup_codes=array['OLDCODE1'] where id=$1", [person.id]);
  assert.equal((await signIn("OLDCODE1")).r.status, 200, "codes issued before the update still work");
  const { c, r } = await signIn("111111"); assert.equal(r.status, 401);
  for (let i = 0; i < 4; i++) await c.post("/api/auth/verify-2fa", { code: "111111" });
  assert.equal((await c.post("/api/auth/verify-2fa", { code: authenticator.generate(setup.data.secret) })).status, 400, "back to the password step");
});

test("S-19 every staff endpoint refuses a visitor who is not signed in", async () => {
  const anonymous = client();
  for (const p of ["products", "inventory/batches", "suppliers", "customers", "sales", "sales/1", "sales/1/receipt/pdf", "payments", "orders", "orders/1", "orders/qr-poster", "notifications", "settlements", "settlements/advanced", "reports/stats", "reports/export/sales", "users", "settings", "expenses", "follow-ups", "appointments", "stock-movements", "creditors", "debtors", "manual-debts", "settlement-history", "activity-logs", "backdesk/overview", "backdesk/table/users", "ui-config", "shops", "profile", "page-permissions", "currency-rates", "custom-pages"])
    assert.equal((await anonymous.get("/api/" + p)).status, 401, p);
});
test("S-20 an employee has no write access by default", async () => {
  const u = await user("employee", main);
  for (const [m, p] of [["post", "products"], ["post", "inventory/batches"], ["post", "sales"], ["post", "payments"], ["post", "orders"], ["post", "expenses"], ["post", "stock-movements"], ["post", "supplier-payments"], ["post", "users"], ["post", "settings"], ["post", "shops"], ["post", "backdesk/table/payments"], ["post", "settlements/advanced"], ["put", "currency-rates/EUR"], ["post", "objects/product-image"]])
    assert.equal((await u[m]("/api/" + p, {})).status, 403, p);
});
test("S-21 a sale or order of another branch cannot be opened, paid or printed", async () => {
  const c = await customer(main);
  const { rows: [s] } = await db.query("insert into sales(invoice_number,customer_id,subtotal,total,amount_paid,balance,shop_id) values($1,$2,100,100,0,100,$3) returning id", ["INV-X-" + next(), c.id, main]);
  const { rows: [o] } = await db.query("insert into orders(order_number,customer_id,total_amount,shop_id) values($1,$2,100,$3) returning id", ["ORD-X-" + next(), c.id, main]);
  for (const p of [`sales/${s.id}`, `sales/${s.id}/details`, `sales/${s.id}/receipt/print`, `orders/${o.id}`, `orders/${o.id}/print`]) assert.equal((await outsider.get("/api/" + p)).status, 404, p);
  await grant(owner, outsider.id, ["payments.create"]);
  assert.equal((await outsider.post("/api/payments", { saleId: s.id, amount: "100", paymentMethod: "cash", expectedBalance: "100.00" })).status, 403);
});
