// Run separately against local PostgreSQL. Only temporary tables are accessible to the test session.
import "dotenv/config";
import assert from "node:assert/strict";
import {db,pool} from "../server/db";
import {storage} from "../server/storage";
import {drizzle} from "drizzle-orm/node-postgres";

assert.ok(["127.0.0.1","localhost","[::1]"].includes(new URL(process.env.DATABASE_URL!).hostname));
const session=await pool.connect();
try {
  const local=drizzle(session);
  // Pin storage queries and transactions to the session with the temporary schema.
  db.select=local.select.bind(local);
  db.transaction=local.transaction.bind(local);
  await session.query(`
    set search_path to pg_temp;
    create temp table notifications(id int primary key, user_id int, type text, title text, message text,
      data text, shop_id int, is_read boolean default false, created_at timestamp default now());
    create temp table notification_reads(notification_id int, user_id int, read_at timestamp default now());
    create temp table orders(id int, order_number text, shop_id int);
    insert into orders values(321,'QR-4C1BCFD449DC3BA8C60941CE',1);
    insert into notifications(id,type,title,message,data,shop_id)
      select i,'sale','Sale','Example','{"entity":"sale","id":12}',1 from generate_series(1,59) i;
    insert into notifications(id,type,title,message,data,shop_id) values
      (60,'order','Online','Commande QR-4C1BCFD449DC3BA8C60941CE','{"entity":"order","source":"guest"}',1),
      (61,'order','Online','Commande QR-4C1BCFD449DC3BA8C60941CE','{"entity":"order","source":"guest"}',2);
    insert into notification_reads(notification_id,user_id) values (59,1),(59,1);
  `);
  storage.getUser=async(id)=>({id,role:"admin"} as any);
  const alerts=await storage.getUserNotifications(1,1);
  assert.equal(alerts.length,50);
  const older=await storage.getUserNotifications(1,1,alerts.at(-1)!.id);
  assert.equal(older.length,10);
  assert.equal(older.at(-1)!.id,1);
  assert.equal(alerts[0].data.id,321);
  assert.equal(alerts[0].unreadCount,59);
  assert.equal(new Set(alerts.map(a=>a.id)).size,50);
  assert.equal((await storage.getUserNotifications(1,2))[0].data.id,undefined);
  await storage.markNotificationReadForUser(60,1,1);
  assert.equal(await storage.getUnreadNotificationCount(1,1),58);
  await storage.markNotificationUnreadForUser(60,1,1);
  assert.equal(await storage.getUnreadNotificationCount(1,1),59);
  await storage.markAllNotificationsReadForUser(1,1);
  assert.equal(await storage.getUnreadNotificationCount(1,1),0);
  assert.equal(await storage.getUnreadNotificationCount(1,2),1);
  assert.equal(await storage.getUnreadNotificationCount(2,1),60);
  assert.equal((await session.query("select count(distinct notification_id) from notification_reads")).rows[0].count,"60");
  console.log("PASS alert links, duplicate reads, personal read/unread and all 60 branch alerts");
} finally {
  session.release(true);
  await pool.end();
}
