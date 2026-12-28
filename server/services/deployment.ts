import fs from "node:fs";
import path from "node:path";
import { publicShopUrl } from "./shop-poster.ts";

type Environment = Record<string,string|undefined>;

export function usableSecret(value?:string) {
  return !!value && value.trim().length>=32 && !/^(?:replace[_ -]|change[_ -]?me|example[_ -])/i.test(value.trim());
}

// All browser-facing paths in this build are rooted at the origin.
export function publicOrigin(value?:string) {
  const shop = publicShopUrl(value);
  if (!shop || !value) return null;
  const url = new URL(value);
  if (url.pathname!=="/" || url.search || url.hash || url.hostname.endsWith(".")) return null;
  return url.origin;
}

export function productionIssues(env:Environment) {
  const issues:string[]=[];
  if (!publicOrigin(env.PUBLIC_APP_URL)) issues.push("Set PUBLIC_APP_URL to the public HTTPS origin without a path.");
  if (!usableSecret(env.SESSION_SECRET)) issues.push("Set a generated SESSION_SECRET of at least 32 characters.");
  if (!usableSecret(env.RECEIPT_SHARE_SECRET) || env.RECEIPT_SHARE_SECRET===env.SESSION_SECRET)
    issues.push("Use a separate generated RECEIPT_SHARE_SECRET of at least 32 characters.");
  if (env.TRUST_PROXY!=="true") issues.push("Put the HTTP server behind one trusted HTTPS proxy and set TRUST_PROXY=true.");
  if (env.OWNER_PASSWORD) issues.push("Remove the bootstrap OWNER_PASSWORD from the production environment.");
  if (env.ENABLE_SEED_DATA==="true" || env.ENABLE_DEV_SETUP==="true") issues.push("Disable development setup and seed data.");
  if (env.TZ!=="Africa/Dakar" && env.TZ!=="UTC" && env.TZ!=="Etc/UTC") issues.push("Set TZ=Africa/Dakar for business dates.");
  if (env.RECEIPT_SHARE_TOKEN_TTL_DAYS !== undefined && !/^[1-9]\d{0,2}$/.test(env.RECEIPT_SHARE_TOKEN_TTL_DAYS))
    issues.push("Use a whole number of days from 1 to 999 for receipt links.");
  return issues;
}

export function productDirectory(env:Environment=process.env) {
  return path.resolve(env.PRODUCT_UPLOAD_DIR || "uploads");
}

export function uploadsAccessible(env:Environment=process.env) {
  try {
    const folder=productDirectory(env);
    if (!fs.statSync(folder).isDirectory()) return false;
    fs.accessSync(folder, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK);
    return true;
  } catch { return false; }
}
