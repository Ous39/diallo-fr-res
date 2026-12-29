import puppeteer, { Browser, type Page } from "puppeteer";
import { renderReceiptHTML, type ReceiptData } from "./receipt-layout";
export { missingReceiptPage, renderReceiptHTML } from "./receipt-layout";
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

async function launchBrowser(): Promise<Browser> {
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
      // The browser stops with the server, and does not hold up a restart.
      pipe: true, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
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

// Starting Chromium takes seconds, so one is kept ready between documents and closed when idle.
const idleMs = 30 * 60_000;
let shared: Promise<Browser> | undefined, idle: NodeJS.Timeout | undefined, busy = 0;

async function readyBrowser(): Promise<Browser> {
  const starting = shared ??= launchBrowser();
  const forget = () => { if (shared === starting) shared = undefined; };
  const browser = await starting.catch(error => { forget(); throw error; });
  if (browser.connected) return browser;
  forget(); // it crashed since the last document
  return readyBrowser();
}

/** Runs one document in its own page of the shared browser. */
export async function withPage<T>(work: (page: Page) => Promise<T>): Promise<T> {
  clearTimeout(idle);
  busy++;
  let page: Page | undefined;
  try {
    page = await (await readyBrowser()).newPage();
    return await work(page);
  } finally {
    await page?.close().catch(() => undefined);
    if (--busy === 0) {
      idle = setTimeout(() => { const old = shared; shared = undefined; void old?.then(browser => browser.close()).catch(() => undefined); }, idleMs);
      idle.unref();
    }
  }
}

export async function generateReceiptPDF(data: ReceiptData, lang: "fr" | "en" = "fr"): Promise<Buffer> {
  return withPage(async page => {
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
  });
}

export async function generateReceiptImage(data: ReceiptData, lang: "fr" | "en" = "fr"): Promise<Buffer> {
  return withPage(async page => {
    const html = renderReceiptHTML(data, { paperWidth: "standard",lang });
    await page.setViewport({ width: 460, height: 800, deviceScaleFactor: 2 });
    await page.setContent(html, { waitUntil: "load" });
    await page.emulateMediaType("screen");

    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve(true))));

    const root = await page.$('[data-receipt-root]');
    if (!root) throw new Error('Receipt layout unavailable');
    const screenshot = await root.screenshot({type:'png',omitBackground:false});

    return Buffer.from(screenshot);
  });
}
export async function renderShopPosterPng(svg:string):Promise<Buffer> {
  return withPage(async page => {
    await page.setJavaScriptEnabled(false);
    await page.setViewport({width:840,height:1188,deviceScaleFactor:3});
    await page.setContent('<style>body{margin:0}</style>'+svg,{waitUntil:"load"});
    return Buffer.from(await page.screenshot({type:"png"}));
  });
}
