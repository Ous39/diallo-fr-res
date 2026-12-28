// Upgrades an existing installation: verified backup first, then additive migrations in one transaction.
import "dotenv/config";
import fs from "node:fs"; import path from "node:path"; import { spawnSync } from "node:child_process";
import pg from "pg";
const url = new URL(process.env.DATABASE_URL || "missing:");
if (!/^\/diallo_freres_(?:db|test_[a-z0-9_]+)$/.test(url.pathname)) { console.error("DATABASE_URL must point to diallo_freres_db."); process.exit(1); }
const database = url.pathname.slice(1), user = decodeURIComponent(url.username);
const folder = path.resolve(process.env.BACKUP_DIR || "backups"); fs.mkdirSync(folder, { recursive: true });
const file = path.join(folder, `${database}-${new Date().toISOString().replace(/[:.]/g, "-")}.dump`);
const env = { ...process.env, PGPASSWORD: decodeURIComponent(url.password) };
const attempts = [
  ["pg_dump", ["-h", url.hostname, "-p", url.port || "5432", "-U", user, "-Fc", database]],
  ["docker", ["compose", "exec", "-T", "db", "pg_dump", "-U", user, "-Fc", database]],
];
let saved = false;
for (const [command, args] of attempts) {
  const out = fs.openSync(file, "w", 0o600);
  const run = spawnSync(command, args, { env, stdio: ["ignore", out, "pipe"] }); fs.closeSync(out);
  const head = Buffer.alloc(5); const fd = fs.openSync(file, "r"); fs.readSync(fd, head, 0, 5, 0); fs.closeSync(fd);
  if (run.status === 0 && head.toString() === "PGDMP") { saved = true; break; }
  console.warn(`${command}: ${run.error?.code || run.stderr?.toString().trim().split("\n")[0] || "no backup produced"}`);
}
if (!saved) { fs.rmSync(file, { force: true }); console.error("No backup could be made, so nothing was changed. Install the PostgreSQL client tools or start the Docker database."); process.exit(1); }
console.log(`Backup saved: ${file} (${fs.statSync(file).size} bytes)`);
const client = new pg.Client({ connectionString: url.toString() }); await client.connect();
try {
  await client.query("BEGIN"); await client.query("SET LOCAL lock_timeout = '10s'");
  for (const name of ["0023_quick_checkout.sql", "0024_sale_cancellation.sql", "0025_order_factor_precision.sql", "0026_barcodes_and_indexes.sql"]) {
    await client.query(fs.readFileSync(path.join("migrations", name), "utf8")); console.log("Applied", name);
  }
  await client.query("COMMIT"); console.log("Database is up to date.");
} catch (error) { await client.query("ROLLBACK"); console.error("Upgrade cancelled, nothing was changed:", error.message); process.exitCode = 1; }
finally { await client.end(); }
