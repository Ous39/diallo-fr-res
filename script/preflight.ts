// Read-only deployment checks. Never print connection strings, emails or secrets.
import "dotenv/config";
import pg from "pg";
import fs from "node:fs";
import {productionIssues,uploadsAccessible} from "../server/services/deployment.ts";
const issues=productionIssues(process.env);
const warn=(s:string)=>console.log("REVIEW",s);
for(const file of ["dist/index.cjs","dist/public/index.html","dist/public/logo.png","dist/table.sql"]){
  if(!fs.existsSync(file))issues.push("Missing "+file+". Build this release first.");
}
if (!uploadsAccessible()) issues.push("Check read/write permissions on the product upload directory.");
if(!process.env.PRODUCT_UPLOAD_DIR)warn("Using ./uploads. Confirm that it survives deployments.");
if(!process.env.WHATSAPP_ACCESS_TOKEN || !process.env.WHATSAPP_PHONE_NUMBER_ID)
  warn("Direct WhatsApp Cloud delivery is not configured. Test device file sharing.");
const vars=fs.existsSync(".env")?fs.readFileSync(".env","utf8").matchAll(/^\s*(?:export\s+)?(\w+)\s*=/gm):[];
const seen=new Set<string>();
for(const entry of vars){
  if(seen.has(entry[1]))warn("Duplicate .env setting "+entry[1]+". Keep one value.");
  seen.add(entry[1]);
}
let client:pg.Client|undefined;
try {
  const url=new URL(process.env.DATABASE_URL || "");
  if(!["postgresql:","postgres:"].includes(url.protocol)||url.pathname!=="/diallo_freres_db")throw Error();
  client=new pg.Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:5000});
  await client.connect();
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  await client.query("SET LOCAL statement_timeout='8s'");
  await client.query("select s.checkout_request_id, s.cancelled_at, o.sale_id, c.locked_period, a.action_key from sales s, orders o, cash_settlements c, action_permissions a limit 0");
  await client.query('select sid, sess, expire from public.session limit 0');
  const {rows:[state]}=await client.query(`select
    exists(select from users where is_active and role::text in ('admin','back_desk')) as admin,
    exists(select from shops where is_active) as branch,
    exists(select from pg_roles where rolname=current_user and (rolsuper or rolcreaterole or rolcreatedb or rolreplication or rolbypassrls)) as privileged,
    exists(select from users where is_active and role::text='employee' and shop_id is null) as unassigned,
    exists(select from orders o join sales s on s.id=o.sale_id where o.total_amount<>s.total or o.customer_id<>s.customer_id or o.shop_id is distinct from s.shop_id) as mismatch`);
  const {rows:[grants]} = await client.query(`select
    has_schema_privilege(current_user,'public','CREATE') as can_create,
    exists(select from pg_tables where schemaname='public' and tablename in
      ('users','orders','order_items','sales','sale_items','settings','shops','payments','cash_settlements','session','stock_movements','inventory_batches')
      and (not has_table_privilege(current_user,format('public.%I',tablename),'SELECT')
        or not has_table_privilege(current_user,format('public.%I',tablename),'INSERT')
        or not has_table_privilege(current_user,format('public.%I',tablename),'UPDATE')
        or not has_table_privilege(current_user,format('public.%I',tablename),'DELETE'))) as missing_dml,
    exists(select from pg_sequences where schemaname='public' and not has_sequence_privilege(current_user,format('public.%I',sequencename),'USAGE')) as missing_sequence,
    (select count(*) from information_schema.columns where table_schema='public' and numeric_scale>=6 and
      ((table_name in ('order_items','sale_items') and column_name='sales_method_factor') or
       (table_name='product_sales_methods' and column_name='factor'))) as factors`);
  if(grants.can_create)issues.push("Use a non-owner application role without CREATE on public.");
  if(grants.missing_dml || grants.missing_sequence)issues.push("Check application table and sequence grants.");
  if(Number(grants.factors)!==3)issues.push("Check unit precision migrations through 0025.");
  if(!state.admin)issues.push("No active administrator.");
  if(!state.branch)issues.push("No active branch.");
  if(state.privileged)issues.push("Choose a dedicated application database role without elevated privileges.");
  if(state.unassigned)warn("Assign a branch to every cashier before testing.");
  if(state.mismatch)issues.push("Review conflicting orders and sales before importing this database.");
  await client.query("ROLLBACK");
  console.log("Database schema and account checks completed.");
} catch (err) {
  issues.push("Database connection or schema check failed ("+((err as NodeJS.ErrnoException).code || "configuration")+").");
} finally {
  await client?.end().catch(()=>{});
}
for(const issue of issues)console.error("BLOCKED",issue);
if(issues.length)process.exitCode=1;
else console.log("Configuration checks passed. Verify reconciliation, backups, HTTPS sign-in and device tests separately.");
