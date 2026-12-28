import "dotenv/config";
import { Pool } from "pg";
import bcrypt from "bcrypt";
import fs from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";

async function main() {
  const url = new URL(process.env.DATABASE_URL || "");
  if (!/^\/diallo_freres_(?:db|test_[a-z0-9_]+)$/.test(url.pathname) || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) throw new Error("Setup requires a dedicated local database named diallo_freres_db");
  const email = process.env.OWNER_EMAIL?.trim().toLowerCase();
  const password = process.env.OWNER_PASSWORD;
  if (!email || !email.includes("@") || !password || password.length < 12 || password.startsWith("REPLACE_")) throw new Error("Set OWNER_EMAIL and OWNER_PASSWORD (12+ characters) in .env");
  const pool = new Pool({connectionString: url.toString(), options: "-c timezone=Africa/Dakar"});
  try {
    const existing = await pool.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'");
    if (existing.rows[0].n !== 0) throw new Error("Database is not empty. Setup stopped to protect your data. Use a fresh dedicated database.");
    const result = spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "db:push"], {stdio:"inherit", shell:process.platform === "win32"});
    if (result.status !== 0) throw new Error("Schema setup failed");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const filename of ["0016_security_single_device_admin_limits.sql", "0017_saas_business_subscription_audit_stock_transfer.sql", "0018_database_per_business_tenant_isolation.sql", "0019_tenant_workability_fixes.sql", "0020_developer_role_and_ui_settings.sql", "0021_action_permissions_reports_orders.sql", "0026_barcodes_and_indexes.sql"]) {
        let sql = await fs.readFile(path.join("migrations",filename), "utf8");
        // No legacy tenant data exists in this newly-created database. Skip backfills.
        if (filename.startsWith("0018")) sql = sql.replace(/^UPDATE .*;\s*$/gm, "");
        await client.query(sql);
      }
      // Create session storage with the setup role before granting the application DML access.
      const sessionTable=await client.query("select to_regclass('public.session') as name");
      if(!sessionTable.rows[0].name)await client.query(await fs.readFile(path.join("node_modules","connect-pg-simple","table.sql"),"utf8"));
      const shop = await client.query("INSERT INTO shops(name,code,location,is_default,is_active) VALUES($1,$2,$3,true,true) ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name RETURNING id", ["Boutique principale","MAIN","Sangalkam"]);
      await client.query("INSERT INTO users(email,password,first_name,last_name,role,shop_id,is_active) VALUES($1,$2,$3,$4,'admin',$5,true)",[email,await bcrypt.hash(password,12),"Abdallah","Diallo",shop.rows[0].id]);
      const settings: Record<string,string> = { business_name:"Diallo & Frères", business_phone:"+221 70 836 56 57", business_phone_secondary:"77 721 55 17 / 76 265 44 34", business_address:"Sangalkam, Sénégal", business_tagline:"Quincaillerie générale · Matériaux de construction", receipt_footer_line1:"Merci pour votre confiance !", receipt_footer_line2:"Développé par OceanBrown", default_currency:"XOF", ui_primary_hsl:"211 71% 31%", ui_sidebar_title:"Diallo & Frères", ui_sidebar_subtitle:"Quincaillerie générale", company_name:"Diallo & Frères", company_address:"Sangalkam, Sénégal" };
      for (const [key,value] of Object.entries(settings)) await client.query("INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value",[key,value]);
      await client.query("COMMIT");
      console.log("Setup complete. Remove OWNER_PASSWORD from .env, then run npm run dev.");
    } catch(e) { await client.query("ROLLBACK"); throw e; } finally { client.release(); }
  } finally { await pool.end(); }
}
main().catch(e=>{ console.error(e); process.exitCode=1; });
