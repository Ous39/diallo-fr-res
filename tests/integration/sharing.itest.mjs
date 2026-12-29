// Devices per account and public receipts. See AUDIT.md, S-28, U-25 to U-27.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import puppeteer from "puppeteer";
import { base, branch, cash, client, customer, db, grant, line, product, saleBody, user } from "./harness.mjs";

let shop, chief, boss;
before(async () => { shop = await branch(); chief = await user("back_desk", shop); boss = await user("admin", shop); });
after(async () => { await chief.post("/api/backdesk/client-controls", { devices: { all: 1 } }); await db.end(); });
const alive = async device => (await device.get("/api/auth/me")).status === 200;
const signIn = async who => { const device = client(); assert.equal((await device.login(who.email)).status, 200); return device; };

test("S-28 the owner decides on how many devices an account stays signed in; the oldest is signed out", async () => {
  const person = await user("employee", shop), other = await user("employee", shop);
  const second = await signIn(person); assert.equal(await alive(person), false, "one device by default"); assert.ok(await alive(second));
  assert.equal((await boss.post("/api/backdesk/client-controls", { devices: { all: 5 } })).status, 403, "an administrator cannot change it");
  assert.equal((await boss.post("/api/settings", { key: "session_limit", value: "5" })).status, 403);
  for (const devices of [{ all: 0 }, { all: 6 }, { all: 1.5 }, { user: { id: person.id, limit: 9 } }]) assert.equal((await chief.post("/api/backdesk/client-controls", { devices })).status, 400);
  assert.equal((await chief.post("/api/backdesk/client-controls", { devices: { user: { id: person.id, limit: 2 } } })).status, 200);
  await new Promise(done => setTimeout(done, 1100));
  const third = await signIn(person); assert.ok(await alive(second)); assert.ok(await alive(third));
  await new Promise(done => setTimeout(done, 1100));
  const fourth = await signIn(person); assert.deepEqual(await Promise.all([second, third, fourth].map(alive)).then(a => a.filter(Boolean).length), 2); assert.ok(await alive(fourth));
  const again = await signIn(other); assert.equal(await alive(other), false, "other accounts keep one device"); assert.ok(await alive(again));
  assert.equal((await chief.post("/api/backdesk/client-controls", { devices: { user: { id: person.id, limit: null } } })).status, 200);
  assert.equal((await Promise.all([second, third, fourth].map(alive))).filter(Boolean).length, 1, "a lower limit applies at once");
  assert.ok(await alive(chief));
});

test("U-25 a public receipt can be sent on as an image, and the private link protects its files", async () => {
  const seller = await user("employee", shop); await grant(chief, seller.id, ["sales.create", "payments.create"]);
  const p = await product(shop), sale = (await seller.post("/api/sales", saleBody([line(p, 1)], 1000, cash(1000)))).data;
  const link = new URL((await seller.post(`/api/sales/${sale.id}/receipt/share-link`, {})).data.link).pathname;
  const page = await (await fetch(base + link)).text();
  assert.match(page, new RegExp(`property="og:image" content="https://pos\\.example\\.sn${link.replace(/[.]/g, "\\.")}/image\\.png"`));
  const image = await fetch(base + link + "/image.png"), pdf = await fetch(base + link + "/receipt.pdf?download=1");
  assert.equal(image.headers.get("content-type"), "image/png"); assert.ok((await image.arrayBuffer()).byteLength > 5000);
  assert.equal(pdf.headers.get("content-type"), "application/pdf"); assert.match(pdf.headers.get("content-disposition"), /^attachment/);
  const wrong = link.slice(0, -4) + "AAAA";
  for (const path of ["", "/image.png", "/receipt.pdf"]) assert.equal((await fetch(base + wrong + path)).status, 404);
  assert.equal((await fetch(base + link + "/other.txt")).status, 404); assert.match(await (await fetch(base + wrong)).text(), /n’est plus valide/);

  const browser = await puppeteer.launch({ headless: true, ...(process.env.PUPPETEER_EXECUTABLE_PATH ? { executablePath: process.env.PUPPETEER_EXECUTABLE_PATH } : {}), args: ["--disable-dev-shm-usage"] });
  try {
    const phone = await browser.newPage(); await phone.setViewport({ width: 375, height: 740 });
    await phone.setRequestInterception(true); phone.on("request", r => r.url().startsWith("https://pos.example.sn") ? r.continue({ url: r.url().replace("https://pos.example.sn", base) }) : r.continue());
    await phone.evaluateOnNewDocument(() => { navigator.canShare = data => data.files?.length === 1; navigator.share = async data => { window.sent = [data.files[0].type, data.files[0].size]; }; const load = window.fetch; window.fetch = url => load(String(url).replace("https://pos.example.sn", location.origin)); });
    await phone.goto(base + link); await phone.waitForSelector("#share:not([hidden])"); await phone.click("#share");
    const sent = await phone.evaluate(() => window.sent); assert.equal(sent[0], "image/png"); assert.ok(sent[1] > 5000);
    assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  } finally { await browser.close(); }
});

test("U-26 a phone shows at least four products, sales or customers at once, and the page scrolls", async () => {
  const seller = await user("employee", shop); await grant(chief, seller.id, ["sales.create", "payments.create"]);
  for (let i = 0; i < 8; i++) { const p = await product(shop); await customer(shop); assert.equal((await seller.post("/api/sales", saleBody([line(p, 1)], 1000, cash(1000)))).status, 201); }
  const browser = await puppeteer.launch({ headless: true, ...(process.env.PUPPETEER_EXECUTABLE_PATH ? { executablePath: process.env.PUPPETEER_EXECUTABLE_PATH } : {}), args: ["--disable-dev-shm-usage"] });
  try {
    const phone = await browser.newPage(); await phone.setViewport({ width: 375, height: 740, isMobile: true, hasTouch: true }); await phone.goto(base + "/login");
    await phone.evaluate(email => fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: "Integration-Test-1" }) }), seller.email);
    for (const [path, row] of [["/products", "[data-testid^=product-card]"], ["/sales", ".tx-row"], ["/customers", "[data-testid^=customer-card]"], ["/sales/new", ".df-product-wrap"]]) {
      await phone.goto(base + path); await phone.waitForSelector(row); await new Promise(done => setTimeout(done, 400));
      const seen = await phone.$$eval(row, all => { const dock = [...document.querySelectorAll("nav")].map(n => n.getBoundingClientRect()).filter(r => r.top > innerHeight / 2 && r.bottom >= innerHeight - 2).map(r => r.top)[0] ?? innerHeight; return all.filter(el => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= dock; }).length; });
      assert.ok(seen >= 4, `${path}: ${seen} rows visible`);
      assert.ok(await phone.evaluate(() => document.documentElement.scrollHeight > innerHeight && document.documentElement.scrollWidth <= innerWidth), path + " scrolls");
    }
  } finally { await browser.close(); }
});
