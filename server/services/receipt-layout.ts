import { missingReceiptPage, receiptMarkup, type ReceiptOptions } from "../../shared/receipt-layout.ts";
import type { ReceiptData } from "../../shared/receipt-content.ts";
export { missingReceiptPage };
export type { ReceiptOptions } from "../../shared/receipt-layout.ts";
export { receiptMessage, type ReceiptData, type ReceiptLanguage, type BusinessProfile } from "../../shared/receipt-content.ts";
import fs from "node:fs";
import path from "node:path";

const logoPath = ["dist/public/logo.png","client/public/logo.png"].map(file=>path.resolve(file)).find(file=>fs.existsSync(file)) || "";
const logo = fs.existsSync(logoPath) ? fs.readFileSync(logoPath).toString("base64") : "";

export function renderReceiptHTML(data: ReceiptData, options: ReceiptOptions = {}) {
  return receiptMarkup(data,options,logo ? "data:image/png;base64," + logo : "");
}
