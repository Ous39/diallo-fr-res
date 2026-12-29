// The checkout in a real browser against the real server. Set PUPPETEER_EXECUTABLE_PATH if Chrome is not found.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import puppeteer from "puppeteer";
import { base, branch, customer, db, grant, PASSWORD, product, row, stock, user } from "./harness.mjs";

let browser, shop, clerk, owner;
const clean = text => text.replace(/[\s\u202f\u00a0]+/g, " ").trim();
before(async () => {
  shop = await branch(); owner = await user("back_desk", shop); clerk = await user("employee", shop);
  await grant(owner, clerk.id, ["sales.create", "sales.edit", "payments.create", "orders.create"]);
  browser = await puppeteer.launch({ headless: true, ...(process.env.PUPPETEER_EXECUTABLE_PATH ? { executablePath: process.env.PUPPETEER_EXECUTABLE_PATH } : {}), args: ["--disable-dev-shm-usage"] });
});
after(async () => { await browser?.close(); await db.end(); });

async function open(who, path, { width = 1366, height = 768, lang = "fr" } = {}) {
  const context = await browser.createBrowserContext(), page = await context.newPage(), errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error" && !/40[0-9]|Failed to load resource/.test(message.text())) errors.push(message.text()); });
  await page.setViewport({ width, height, isMobile: width < 800, hasTouch: width < 800 });
  await page.evaluateOnNewDocument(value => localStorage.getItem("diallo-language") ?? localStorage.setItem("diallo-language", value), lang);
  await page.goto(base + "/login");
  const status = await page.evaluate(async (email, password) => (await fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) })).status, who.email, PASSWORD);
  assert.equal(status, 200);
  await page.goto(base + path);
  await page.waitForSelector("[data-product]");
  const text = selector => page.$eval(selector, el => el.textContent).then(clean);
  const value = selector => page.$eval(selector, el => el.value);
  const scan = async code => { await page.evaluate(keys => { // 5 ms between keys, like a USB scanner
    const target = document.activeElement ?? document.body; let at = performance.now();
    for (const key of [...keys, "Enter"]) { const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }); Object.defineProperty(event, "timeStamp", { value: at += 5 }); target.dispatchEvent(event); }
  }, code); };
  const settled = (check, ...args) => page.waitForFunction(check, { timeout: 8000 }, ...args);
  return { page, errors, text, value, scan, settled, close: () => context.close() };
}
const barcode = async (p, code) => db.query("update products set barcode=$1 where id=$2", [code, p.id]);

test("B-01 scan, cash button, change, sale and stock (French, desktop)", async () => {
  const p = await product(shop, { name: "Marteau 500 g", price: 3650, lots: [[10, 2000]] }); await barcode(p, "6001234567890");
  const view = await open(clerk, "/sales/new");
  await view.page.evaluate(() => document.activeElement?.blur());
  for (let i = 0; i < 2; i++) await view.scan("6001234567890");
  await view.settled(() => document.querySelector("[data-qty]")?.value === "2");
  await view.page.focus("[data-qty]"); await view.scan("6001234567890");
  await view.settled(() => document.querySelector("[data-qty]")?.value === "3");
  assert.equal((await view.page.$$(".df-line")).length, 1);
  assert.match(await view.text(".df-final-total strong"), /^10 950 F/);
  await view.page.click('[data-cash="15000"]');
  assert.match(await view.text("[data-testid=change]"), /4 050 F/);
  await view.page.keyboard.press("F9");
  await view.page.waitForSelector("[data-testid=transaction-result]");
  assert.match(await view.text("[data-testid=transaction-result]"), /Vente enregistrée.*Monnaie · 4 050/);
  assert.equal(await stock(p.id), 7);
  const { rows: [sale] } = await db.query("select total, amount_paid from sales where shop_id=$1 order by id desc limit 1", [shop]);
  assert.deepEqual(sale, { total: "10950.00", amount_paid: "10950.00" });
  assert.equal(await view.page.$(".df-line"), null);
  await view.scan("0000000000000");
  await view.settled(() => /0000000000000/.test(document.querySelector("[role=alert]")?.textContent));
  assert.deepEqual(view.errors, []); await view.close();
});

test("B-02 hold, serve someone else, resume with today's price, and survive a reload", async () => {
  const a = await product(shop, { name: "Pelle ronde", price: 5000 }), b = await product(shop, { name: "Seau maçon", price: 1500 });
  const view = await open(clerk, "/sales/new", { lang: "en" });
  await view.page.click(`[data-product="${a.id}"]`); await view.page.waitForSelector(".df-line");
  await view.page.click("[data-plus]");
  await view.page.keyboard.press("F8");
  await view.page.waitForSelector("[data-held]"); assert.equal(await view.page.$(".df-line"), null);
  await view.page.click(`[data-product="${b.id}"]`); await view.page.waitForSelector(".df-line");
  await db.query("update product_sales_methods set retail_price=5200 where product_id=$1", [a.id]);
  await view.page.click("[data-held]");
  await view.settled(id => document.querySelector("[data-qty]")?.value === "2" && document.querySelectorAll("[data-held]").length === 1, a.id);
  assert.match(await view.text(".df-line"), /10,400/, "the price of today, not the one when held");
  await view.page.reload(); await view.settled(() => document.querySelectorAll("[data-held]").length === 2);
  assert.match(await view.text(".df-held"), /On hold/);
  assert.deepEqual(view.errors, []); await view.close();
});

test("B-03 quick customer and credit sale on a phone", async () => {
  const p = await product(shop, { name: "Brouette", price: 20000 });
  const view = await open(clerk, "/sales/new", { width: 390, height: 780 });
  await view.page.tap(`[data-product="${p.id}"]`); await view.page.waitForSelector("[data-act=review]:enabled"); await view.page.tap("[data-act=review]");
  await view.page.tap('[data-paymode="credit"]');
  assert.match(await view.text(".df-warning"), /Choisissez un client/);
  assert.ok(await view.page.$("[data-act=submit]:disabled"));
  await view.page.tap("#df-customer"); await view.page.type("[data-testid=customer-search]", "Fatou Sarr"); await view.page.tap("[data-testid=new-customer]");
  assert.equal(await view.value("[data-testid=new-customer-name]"), "Fatou Sarr");
  await view.page.type("[data-testid=new-customer-phone]", "781112233"); await view.page.tap("[data-testid=save-new-customer]");
  await view.settled(() => document.querySelector("#df-customer")?.textContent.includes("Fatou Sarr") && !document.querySelector("dialog[open]"));
  const { rows: [c] } = await db.query("update customers set credit_limit=50000 where name='Fatou Sarr' and shop_id=$1 returning id", [shop]);
  await view.page.tap("[data-act=submit]"); await view.page.waitForSelector("[data-testid=transaction-result]");
  assert.equal((await row("customers", c.id)).current_balance, "20000.00");
  assert.ok(await view.page.evaluate(() => document.body.scrollWidth <= innerWidth));
  assert.deepEqual(view.errors, []); await view.close();
});

test("B-04 minus removes the last unit; the unit can change; too much stock is refused", async () => {
  const p = await product(shop, { name: "Vis bois", price: 100, lots: [[30, 40]], methods: [["piece", 1, 100, 90], ["box", 12, 1000, 900]] });
  const view = await open(clerk, "/sales/new");
  await view.page.click(`[data-product="${p.id}"]`); await view.page.waitForSelector(".df-line");
  await view.page.select("[data-method]", String(p.methods[1].id));
  assert.match(await view.text(".df-line-controls > strong"), /^1 000/);
  await view.page.click("[data-plus]"); assert.equal(await view.page.$(".df-warning"), null);
  await view.page.click("[data-plus]"); assert.match(await view.text(".df-warning"), /stock/);
  await view.page.click("[data-minus]"); await view.page.click("[data-minus]"); await view.page.click("[data-minus]");
  assert.equal(await view.page.$(".df-line"), null, "no hidden 0.01 left");
  await view.close();
});

test("B-05 order from the checkout, and a lost answer that is retried", async () => {
  const p = await product(shop, { name: "Tôle ondulée", price: 7000 }), c = await customer(shop, { name: "Chantier Lô" });
  const view = await open(clerk, "/orders/new");
  await view.page.click(`[data-product="${p.id}"]`); await view.page.waitForSelector(".df-line");
  assert.equal(await view.page.$("#df-payment"), null);
  await view.page.keyboard.press("F4"); await view.page.waitForSelector(`[data-customer="${c.id}"]`); await view.page.click(`[data-customer="${c.id}"]`);
  // The server saves the order, but the answer never reaches the till.
  let lost = 0; await view.page.setRequestInterception(true);
  view.page.on("request", async request => {
    if (request.method() !== "POST" || !request.url().endsWith("/api/orders") || lost++) return request.continue();
    await fetch(request.url(), { method: "POST", headers: request.headers(), body: request.postData() }); await request.abort();
  });
  await view.page.click("[data-act=submit]"); await view.settled(() => /deux fois/.test(document.querySelector("[role=alert]")?.textContent));
  assert.equal((await view.page.$$(".df-line")).length, 1, "the cart is still there");
  await view.page.click("[data-act=submit]"); await view.page.waitForSelector(".tx-popup-orders");
  assert.equal(Number((await db.query("select count(*) n from orders where customer_id=$1", [c.id])).rows[0].n), 1);
  await view.close();
});

test("B-06 without the discount or payment right those controls are absent, and walk-in sales work without the customers page", async () => {
  await product(shop); const limited = await user("employee", shop);
  await grant(owner, limited.id, ["sales.create"]);
  await db.query("insert into action_permissions(user_id,action_key,can_access) values($1,'payments.create',false),($1,'sales.edit',false) on conflict(user_id,action_key) do update set can_access=false", [limited.id]);
  assert.equal((await owner.put("/api/page-permissions/user/" + limited.id, { permissions: [{ pagePath: "/customers", canAccess: false }] })).status, 200);
  const view = await open(limited, "/sales/new");
  assert.equal(await view.page.$("#df-discount"), null); assert.equal(await view.page.$('[data-paymode="full"]'), null);
  await view.settled(() => !document.querySelector("#df-customer"));
  assert.ok(await view.page.$("[data-product]"));
  await view.close();
});
