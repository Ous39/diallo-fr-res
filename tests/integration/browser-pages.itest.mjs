// Screens that were wrong before the audit. See AUDIT.md, IDs U-xx and M-20.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import puppeteer from "puppeteer";
import { base, branch, customer, db, grant, PASSWORD, product, user, line, saleBody, cash } from "./harness.mjs";

let browser, shop, admin, clerk;
before(async () => {
  shop = await branch(); admin = await user("admin", shop); clerk = await user("employee", shop); await product(shop);
  browser = await puppeteer.launch({ headless: true, ...(process.env.PUPPETEER_EXECUTABLE_PATH ? { executablePath: process.env.PUPPETEER_EXECUTABLE_PATH } : {}), args: ["--disable-dev-shm-usage"] });
});
after(async () => { await browser?.close(); await db.end(); });
async function visit(who) {
  const context = await browser.createBrowserContext(), page = await context.newPage();
  await page.setViewport({ width: 1366, height: 800 }); await page.goto(base + "/login");
  if (who) await page.evaluate(() => localStorage.setItem("diallo-language", "fr"));
  if (who) await page.evaluate((email, password) => fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) }), who.email, PASSWORD);
  // Wait for the app's own requests only: the development server keeps other connections open.
  const busy = new Set(); let last = Date.now();
  const api = request => request.url().includes("/api/");
  page.on("request", request => { if (api(request)) { busy.add(request); last = Date.now(); } });
  for (const event of ["requestfinished", "requestfailed"]) page.on(event, request => { if (busy.delete(request)) last = Date.now(); });
  const settle = async () => { for (let i = 0; i < 200; i++) { if (!busy.size && Date.now() - last > 500 && await page.$("#root h1, #root h2")) return; await new Promise(done => setTimeout(done, 50)); } };
  const open = async path => { busy.clear(); last = Date.now(); await page.goto(base + path); await settle(); return page.evaluate(() => document.body.innerText); };
  return { page, open, settle, close: () => context.close() };
}

test("U-01 a new device opens in French", async () => {
  const view = await visit(); await view.page.waitForSelector("input[type=password]");
  assert.equal(await view.page.$eval("html", el => el.lang), "fr"); assert.match(await view.page.evaluate(() => document.body.innerText), /Mot de passe/i); await view.close();
});
test("U-16 the show-password button sits inside its field", async () => {
  const view = await visit(); await view.page.waitForSelector("[data-testid=button-toggle-password]");
  const inside = await view.page.evaluate(() => {
    const field = document.querySelector("[data-testid=input-password]").getBoundingClientRect(), eye = document.querySelector("[data-testid=button-toggle-password]").getBoundingClientRect();
    return eye.top >= field.top - 1 && eye.bottom <= field.bottom + 1 && eye.right <= field.right + 1 && eye.left > field.left + field.width / 2;
  });
  assert.ok(inside); await view.close();
});
test("U-07 staff do not see buttons the server would refuse; they appear with the permission", async () => {
  let view = await visit(clerk);
  assert.doesNotMatch(await view.open("/expenses"), /Ajouter une dépense/); assert.doesNotMatch(await view.open("/debtors"), /\nEncaisser\n/);
  assert.equal(await view.page.$$eval("[data-testid^=button-page-action]", all => all.length), 0);
  await view.close();
  const chief = await user("employee", shop); await grant(await user("back_desk", shop), chief.id, ["expenses.create"]);
  view = await visit(chief); assert.match(await view.open("/expenses"), /Ajouter une dépense/); await view.close();
});
test("U-08, U-09, U-13 no dead button, no page of another business, a clear message for a missing customer", async () => {
  const view = await visit(admin);
  assert.doesNotMatch(await view.open("/currency"), /Actualiser les taux/);
  assert.doesNotMatch(await view.open("/public"), /Branding|Web Design|Jallow/i);
  assert.match(await view.open("/customers/99999999/edit"), /introuvable/i);
  await view.close();
});
test("M-20 a manual debt can be recorded for a customer who owes nothing yet", async () => {
  const c = await customer(shop, { name: "Nouveau Débiteur" }), view = await visit(admin);
  await view.page.evaluate(id => localStorage.setItem("activeShopId", String(id)), shop); await view.open("/debtors");
  await view.page.evaluate(() => [...document.querySelectorAll("button")].find(b => /Créance manuelle/.test(b.textContent)).click());
  await view.page.waitForSelector("[role=dialog] [role=combobox]"); await view.settle();
  await view.page.click("[role=dialog] [role=combobox]"); await view.page.waitForSelector("[role=option]");
  assert.ok((await view.page.$$eval("[role=option]", all => all.map(o => o.textContent))).some(text => text.includes(c.name)));
  await view.close();
});
test("U-11 every visible button on the main pages has a name", async () => {
  const view = await visit(admin), unnamed = [];
  for (const path of ["/dashboard", "/sales/new", "/sales", "/orders", "/products", "/products/new", "/inventory", "/warehouse", "/suppliers", "/customers", "/payments", "/expenses", "/settlements", "/debtors", "/creditors", "/currency", "/notifications", "/profile", "/settings", "/help", "/users"]) {
    await view.open(path);
    unnamed.push(...(await view.page.$$eval("button,a[href],[role=combobox]", (all, at) => all.filter(el => el.checkVisibility() && !(el.innerText.trim() || el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") || el.title || el.querySelector("img[alt]:not([alt=''])") || el.labels?.length || el.querySelector(".sr-only"))).map(el => at + " " + el.outerHTML.slice(0, 120)), path)));
  }
  assert.deepEqual(unnamed, []); await view.close();
});
test("R-06, S-25 long lists are compressed and the session cookie belongs to this POS", async () => {
  const response = await fetch(base + "/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: admin.email, password: PASSWORD }) });
  const cookie = response.headers.getSetCookie()[0]; assert.match(cookie, /^diallo\.sid=.*HttpOnly/i);
  for (let i = 0; i < 12; i++) await product(shop);
  const list = await fetch(base + "/api/products", { headers: { cookie: cookie.split(";")[0], "accept-encoding": "gzip" } });
  assert.equal(list.headers.get("content-encoding"), "gzip"); assert.ok((await list.json()).length > 10);
});
test("U-17 stock pages, notifications, the owner console and the shop speak plain French", async () => {
  await product(shop, { name: "Brique U17", unit: "piece" });
  const sold = await product(shop, { name: "Ciment U17", unit: "bag" }), c = await customer(shop, { name: "Client U17", creditLimit: 500000 }), chief = await user("back_desk", shop), seller = await user("employee", shop);
  await grant(chief, seller.id, ["sales.create", "payments.create"]);
  assert.equal((await seller.post("/api/sales", saleBody([line(sold, 1)], 1000, { customerId: c.id }))).status, 201);
  assert.equal((await seller.post("/api/sales", saleBody([line(sold, 1)], 1000, cash(1000)))).status, 201);
  const view = await visit(chief); await view.page.evaluate(id => localStorage.setItem("activeShopId", String(id)), shop);
  const seen = {};
  for (const path of ["/products", "/inventory", "/warehouse", "/debtors", "/notifications", "/backdesk-console", "/activity-log"]) seen[path] = await view.open(path);
  assert.match(seen["/products"], /10 pièces/); assert.match(seen["/inventory"], /8 \/ 10 sacs/);
  assert.doesNotMatch(seen["/products"] + seen["/inventory"] + seen["/warehouse"], /\d (piece|bag|Piece|Bag)\b/);
  assert.match(seen["/warehouse"], /Vente/); assert.doesNotMatch(seen["/warehouse"], /FIFO/);
  assert.doesNotMatch(Object.values(seen).join("\n"), /(janv|févr|mars|avr|mai|juin|juil|août|sept|oct|nov|déc)\.? \d{1,2}, \d{4}/, "day before month");
  assert.doesNotMatch(seen["/notifications"], /Walk-in|\.00 (bag|piece)/); assert.match(seen["/notifications"], /comptoir/);
  await view.page.setViewport({ width: 390, height: 844 }); await view.open("/warehouse");
  assert.ok(await view.page.$eval(".page-header h1", el => { const range = document.createRange(), text = el.firstChild; range.setStart(text, 0); range.setEnd(text, "Mouvements".length); return range.getClientRects().length === 1; }), "a title word is not cut in two on a phone");
  assert.doesNotMatch(seen["/backdesk-console"], /\bD\d|Database connection|healthy|Session security|Low stock|Fix supplier/);
  await view.close();
});
test("U-19 the reports title keeps its place beside the buttons", async () => {
  const view = await visit(await user("back_desk", shop)); await view.page.setViewport({ width: 826, height: 690 }); await view.open("/reports");
  assert.equal(await view.page.$eval(".page-header h1", el => { const range = document.createRange(); range.selectNodeContents(el); return range.getClientRects().length; }), 1, "title on one line");
  assert.ok(await view.page.$eval(".page-header p", el => el.clientWidth >= 200), "description readable");
  await view.close();
});
test("U-20 staff and customers each get their own installable app", async () => {
  const view = await visit();
  for (const [path, start] of [["/login", "/login"], ["/shop", "/shop"]]) {
    await view.page.goto(base + path);
    const app = await view.page.evaluate(async () => (await fetch(document.querySelector("link[rel=manifest]").href)).json());
    assert.equal(app.start_url, start); assert.equal(app.display, "standalone");
    for (const icon of app.icons) {
      const size = await view.page.evaluate(async src => { const image = new Image(); image.src = src; await image.decode(); return image.naturalWidth + "x" + image.naturalHeight; }, icon.src);
      assert.equal(size, icon.sizes);
    }
  }
  await view.page.goto(base + "/login"); await view.page.waitForSelector("[data-testid=button-install-app]"); await view.page.click("[data-testid=button-install-app]");
  if (await view.page.$("[role=dialog]")) assert.match(await view.page.$eval("[role=dialog]", el => el.innerText), /Safari|Chrome/);
  await view.close();
});
test("U-21 one tap sends the receipt link to the customer's WhatsApp", async () => {
  const seller = await user("employee", shop), chief = await user("back_desk", shop); await grant(chief, seller.id, ["sales.create", "payments.create"]);
  const p = await product(shop), c = await customer(shop, { name: "Client WhatsApp", phone: "771234567", creditLimit: 5000 });
  const sale = (await seller.post("/api/sales", saleBody([line(p, 1)], 1000, { customerId: c.id }))).data;
  const view = await visit(seller); await view.open("/sales/" + sale.id);
  await view.page.click(`[data-testid=button-share-receipt-${sale.id}]`); await view.page.waitForSelector("[data-testid=receipt-whatsapp]");
  const url = new URL(await view.page.$eval("[data-testid=receipt-whatsapp]", el => el.href));
  assert.equal(url.host + url.pathname, "wa.me/221771234567");
  const link = url.searchParams.get("text").match(/https?:\S+\/receipt\/share\/\S+/)[0];
  const receipt = await fetch(base + new URL(link).pathname); assert.equal(receipt.status, 200); assert.match(await receipt.text(), /Client WhatsApp/);
  assert.doesNotMatch(await view.page.$eval("[data-sidebar=sidebar]", el => el.innerText), /Rapports/, "a page the employee may not open is not in the menu");
  await view.close();
});
test("U-23 a logo chosen in Settings is used by the whole application, and the original one comes back", async () => {
  const chief = await user("back_desk", shop), page = await visit();
  const red = await page.page.evaluate(() => { const c = document.createElement("canvas"); c.width = 300; c.height = 150; const x = c.getContext("2d"); x.fillStyle = "#c80000"; x.fillRect(0, 0, 300, 150); return c.toDataURL("image/png"); });
  assert.equal((await chief.post("/api/settings", { key: "business_logo", value: red })).status, 200);
  await page.page.goto(base + "/login"); await page.page.waitForSelector("img[alt='Diallo & Frères']");
  const pixel = src => page.page.evaluate(async src => {
    const image = new Image(); image.src = src; await image.decode();
    const c = document.createElement("canvas"); c.width = image.naturalWidth; c.height = image.naturalHeight; const x = c.getContext("2d"); x.drawImage(image, 0, 0);
    return [c.width, c.height, x.getImageData(c.width / 2, c.height / 2, 1, 1).data.slice(0, 3).join()];
  }, src);
  const shown = await page.page.$eval("img[alt='Diallo & Frères']", el => el.src), tab = await page.page.$eval("link[rel=icon]", el => el.href), phone = await page.page.$eval("link[rel=apple-touch-icon]", el => el.href);
  assert.deepEqual(await pixel(shown), [300, 150, "200,0,0"]); assert.deepEqual(await pixel(tab), [64, 64, "200,0,0"]); assert.deepEqual(await pixel(phone), [180, 180, "200,0,0"]);
  const app = await page.page.evaluate(async () => (await fetch("/staff.webmanifest")).json());
  for (const icon of app.icons) assert.deepEqual(await pixel(icon.src), [...icon.sizes.split("x").map(Number), "200,0,0"]);
  await page.close();
  const view = await visit(await user("employee", shop)); await view.open("/dashboard");
  assert.match(await view.page.$eval("[data-sidebar=header] img", el => el.src), /\/brand\/logo\.png/); await view.close();
  assert.equal((await chief.post("/api/settings", { key: "business_logo", value: "" })).status, 200);
  assert.doesNotMatch(await (await fetch(base + "/staff.webmanifest")).text(), /\/brand\//); assert.equal((await fetch(base + "/brand/icon-192.png")).status, 200);
});
test("U-24 the role list shows every role and says why one cannot be chosen; the owner's choice is saved", async () => {
  const boss = await user("admin", shop), chief = await user("back_desk", shop), person = await user("employee", shop);
  let view = await visit(boss); await view.open("/users"); await view.page.click(`[data-testid=button-edit-${person.id}]`); await view.page.waitForSelector("select[data-testid=select-role]");
  const options = () => view.page.$$eval("[data-testid=select-role] option", all => all.map(o => [o.value, o.disabled, o.textContent]));
  assert.deepEqual((await options()).map(o => o.slice(0, 2)), [["admin", true], ["employee", false]]); assert.match((await options())[0][2], /autorisation du propriétaire/); await view.close();
  view = await visit(chief); await view.open("/users"); await view.page.click(`[data-testid=button-edit-${person.id}]`); await view.page.waitForSelector("select[data-testid=select-role]");
  assert.ok((await options()).every(o => !o[1])); await view.page.select("[data-testid=select-role]", "admin"); await view.page.click("[role=dialog] button[type=submit]");
  await view.page.waitForSelector("[role=dialog]", { hidden: true });
  assert.equal((await db.query("select role from users where id=$1", [person.id])).rows[0].role, "admin"); await view.close();
});
