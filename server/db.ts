import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is required");
}

const databaseUrl = new URL(process.env.DATABASE_URL);
// Automated tests use their own throwaway databases; everything else must be the business database.
const allowed = databaseUrl.pathname === "/diallo_freres_db" ||
  (process.env.NODE_ENV !== "production" && /^\/diallo_freres_test_[a-z0-9_]+$/.test(databaseUrl.pathname));
if (!allowed) throw new Error("This client edition requires diallo_freres_db; do not connect to another business database.");

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 5000,
  // Dates are stored without a time zone and read as Dakar time (UTC+0), whatever clock the server uses.
  options: "-c timezone=Africa/Dakar",
});

pool.on("error", (error:NodeJS.ErrnoException)=>console.error("Database connection interrupted",error.code||"unknown"));
export const db = drizzle(pool);
export { pool };