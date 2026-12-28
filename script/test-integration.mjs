// Creates its own database, tests against it, then removes only that database.
// TEST_ADMIN_DATABASE_URL: a LOCAL PostgreSQL role allowed to CREATE DATABASE (never the live database user on a server).
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import crypto from "node:crypto"; import net from "node:net";
import pg from "pg";
const raw = process.env.TEST_ADMIN_DATABASE_URL;
if (!raw) { console.error("Set TEST_ADMIN_DATABASE_URL to a local PostgreSQL role that may create databases. See README, “Integration tests”."); process.exit(2); }
const admin = new URL(raw);
if (!["127.0.0.1", "localhost", "[::1]"].includes(admin.hostname)) { console.error("Integration tests only run against a local PostgreSQL server."); process.exit(2); }
const name = "diallo_freres_test_" + Date.now().toString(36) + crypto.randomBytes(2).toString("hex");
const target = new URL(raw); target.pathname = "/" + name;
const control = new pg.Client({ connectionString: raw }); await control.connect();
const uploads = fs.mkdtempSync(path.join(os.tmpdir(), "diallo-uploads-"));
const port = await new Promise(r => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
const env = { ...process.env, DATABASE_URL: target.toString(), NODE_ENV: "development", PORT: String(port), HOST: "127.0.0.1", TZ: "Africa/Dakar", TRUST_PROXY: "false",
  SESSION_SECRET: crypto.randomBytes(32).toString("hex"), RECEIPT_SHARE_SECRET: crypto.randomBytes(32).toString("hex"), PUBLIC_APP_URL: "http://localhost:" + port,
  ENABLE_GUEST_ORDERS: "true", ENABLE_PUBLIC_STOREFRONT: "true", ENABLE_GUEST_DELIVERY: "true", ENABLE_SEED_DATA: "false", PRODUCT_UPLOAD_DIR: uploads, SENSITIVE_ROUTE_RATE_MAX: "1000000",
  OWNER_EMAIL: "owner@test.local", OWNER_PASSWORD: crypto.randomBytes(12).toString("hex"), WHATSAPP_ACCESS_TOKEN: "", WHATSAPP_PHONE_NUMBER_ID: "" };
let server, code = 1; const tsx = path.resolve("node_modules/tsx/dist/cli.mjs"); let log = "";
try {
  await control.query(`create database "${name}"`);
  // Hosted servers often run on another clock than Dakar. The POS must not depend on it.
  await control.query(`alter database "${name}" set timezone to 'Europe/Berlin'`);
  const setup = spawnSync(process.execPath, [tsx, "script/setup-local.ts"], { env, encoding: "utf8" });
  if (setup.status) throw Error("Setup failed\n" + setup.stdout + setup.stderr);
  server = spawn(process.execPath, [tsx, "server/index.ts"], { env, stdio: ["ignore", "pipe", "pipe"] });
  server.stdout.on("data", d => log += d); server.stderr.on("data", d => log += d);
  const base = "http://127.0.0.1:" + port; let up = false;
  for (let i = 0; i < 120 && !up; i++) { await new Promise(r => setTimeout(r, 250)); up = await fetch(base + "/healthz").then(r => r.ok, () => false); }
  if (!up) throw Error("Server did not start\n" + log);
  const files = fs.readdirSync("tests/integration").filter(f => f.endsWith(".itest.mjs") && (!process.argv[2] || f.includes(process.argv[2]))).sort().map(f => "tests/integration/" + f);
  code = await new Promise(r => spawn(process.execPath, ["--test", "--test-concurrency=1", "--test-reporter=spec", ...files], { stdio: "inherit", env: { ...env, TEST_BASE_URL: base, TEST_DATABASE_URL: target.toString() } }).on("exit", c => r(c ?? 1)));
  if (code && process.env.TEST_SHOW_LOG) console.log(log.slice(-6000));
} catch (error) { console.error(error.message); }
finally {
  if (server) { server.kill(); await new Promise(r => { server.exitCode !== null || server.signalCode ? r() : server.once("exit", r); }); }
  if (/^diallo_freres_test_/.test(name)) await control.query(`drop database if exists "${name}" with (force)`);
  await control.end(); fs.rmSync(uploads, { recursive: true, force: true });
}
process.exit(code);
