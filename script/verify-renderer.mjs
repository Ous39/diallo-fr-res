import puppeteer from "puppeteer";
import assert from "node:assert/strict";
const executablePath=process.env.PUPPETEER_EXECUTABLE_PATH || process.env.CHROME_BIN;
const browser=await puppeteer.launch({headless:true,...(executablePath?{executablePath}:{}),args:["--disable-dev-shm-usage"]});
try {
  const page=await browser.newPage();
  await page.setContent("<!doctype html><meta charset=utf-8><p>Reçu • 1 500 FCFA</p>");
  const png=await page.screenshot({type:"png"});
  const pdf=await page.pdf({format:"A4"});
  assert.equal(Buffer.from(png).readUInt32BE(0),0x89504e47);
  assert.equal(Buffer.from(pdf).subarray(0,5).toString(),"%PDF-");
  console.log("PASS Chromium PNG and PDF");
} finally { await browser.close(); }
