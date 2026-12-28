import puppeteer, { Browser } from "puppeteer";
import { renderReceiptHTML, type ReceiptData } from "./receipt-layout";
export { renderReceiptHTML } from "./receipt-layout";
import { execSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

function commandExists(command: string): boolean {
  try {
    const checkCommand = process.platform === "win32" ? `where ${command}` : `command -v ${command}`;
    execSync(checkCommand, { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

async function findChromiumPath(): Promise<string | undefined> {
  const envPath = process.env.PUPPETEER_EXECUTABLE_PATH || process.env.CHROME_BIN;
  if (envPath && fs.existsSync(envPath)) {
    return envPath;
  }

  try {
    const bundledPath = await puppeteer.executablePath();
    if (bundledPath && fs.existsSync(bundledPath)) {
      return bundledPath;
    }
  } catch {
    // Ignore and continue to OS-specific lookup.
  }

  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || "";
    const programFiles = process.env.PROGRAMFILES || "C:\\Program Files";
    const programFilesX86 = process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)";

    const candidates = [
      path.join(programFiles, "Google", "Chrome", "Application", "chrome.exe"),
      path.join(programFilesX86, "Google", "Chrome", "Application", "chrome.exe"),
      path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe"),
      path.join(programFiles, "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(programFilesX86, "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(localAppData, "Microsoft", "Edge", "Application", "msedge.exe"),
    ];

    return candidates.find((candidate) => candidate && fs.existsSync(candidate));
  }

  if (process.platform === "darwin") {
    const candidates = [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ];

    return candidates.find((candidate) => fs.existsSync(candidate));
  }

  const linuxCommands = ["chromium-browser", "chromium", "google-chrome", "google-chrome-stable", "microsoft-edge"];
  for (const command of linuxCommands) {
    if (!commandExists(command)) continue;
    try {
      const resolved = execSync(`command -v ${command}`, { encoding: "utf-8" }).trim();
      if (resolved && fs.existsSync(resolved)) {
        return resolved;
      }
    } catch {
      // Ignore and try the next candidate.
    }
  }

  return undefined;
}

export async function launchBrowser(): Promise<Browser> {
  const executablePath = await findChromiumPath();

  const args = [
    "--disable-dev-shm-usage",
    "--disable-extensions",
    "--disable-features=Translate,BackForwardCache,AcceptCHFrame,MediaRouter",
    "--disable-gpu",
    "--hide-scrollbars",
    "--mute-audio",
    "--no-first-run",
    "--no-default-browser-check",
  ];

  try {
    return await puppeteer.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
      args,
      protocolTimeout: 120000,
    });
  } catch (error) {
    console.error("Failed to launch Chromium for receipt rendering", {
      platform: os.platform(),
      executablePath: executablePath || "bundled-default",
      error,
    });
    throw error;
  }
}

export async function generateReceiptPDF(data: ReceiptData, lang: "fr" | "en" = "fr"): Promise<Buffer> {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage();
    await page.setJavaScriptEnabled(false);
    const paper=data.businessProfile?.receiptFormat;
    await page.setViewport({ width: paper==="A4" ? 794 : 420, height: 800 });
    await page.emulateMediaType("print");
    await page.setContent(renderReceiptHTML(data, {lang}), { waitUntil: "load" });
    const root = await page.$("[data-receipt-root]");
    const box = await root?.boundingBox();
    if (!box) throw Error("Receipt layout unavailable");
    // Keep short receipts compact and let long baskets paginate between items.
    const pdf = await page.pdf({
      ...(paper==="A4" ? {format:"A4" as const,preferCSSPageSize:true} : {
        width: paper || "420px", height: Math.min(1122, Math.ceil(box.height) + 4) + "px"
      }),
      printBackground: true,
    });
    return Buffer.from(pdf);
  } finally {
    await browser.close().catch(() => undefined);
  }
}

export async function generateReceiptImage(data: ReceiptData, lang: "fr" | "en" = "fr"): Promise<Buffer> {
  const browser = await launchBrowser();
  const page = await browser.newPage();

  try {
    const html = renderReceiptHTML(data, { paperWidth: "standard",lang });
    await page.setViewport({ width: 460, height: 800, deviceScaleFactor: 2 });
    await page.setContent(html, { waitUntil: "load" });
    await page.emulateMediaType("screen");

    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve(true))));

    const root = await page.$('[data-receipt-root]');
    if (!root) throw new Error('Receipt layout unavailable');
    const screenshot = await root.screenshot({type:'png',omitBackground:false});

    return Buffer.from(screenshot);
  } finally {
    await page.close().catch(() => undefined);
    await browser.close().catch(() => undefined);
  }
}
export async function renderShopPosterPng(svg:string):Promise<Buffer> {
  const browser=await launchBrowser();
  try {
    const page=await browser.newPage();
    await page.setJavaScriptEnabled(false);
    await page.setViewport({width:840,height:1188,deviceScaleFactor:3});
    await page.setContent('<style>body{margin:0}</style>'+svg,{waitUntil:"load"});
    return Buffer.from(await page.screenshot({type:"png"}));
  } finally { await browser.close().catch(()=>undefined); }
}
