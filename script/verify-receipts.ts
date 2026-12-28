// Offline browser checks. Run after npm run build with node --import tsx script/verify-receipts.ts.
import assert from "node:assert/strict";
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer";
import { renderReceiptHTML, receiptMessage, type ReceiptData } from "../server/services/receipt-layout";
import { generateReceiptPDF, generateReceiptImage } from "../server/services/receiptRenderer";

const sale: ReceiptData = {
  sale: {
    invoiceNumber:"INV-TEST", createdAt:new Date("2026-12-26T09:25:00Z"), subtotal:"1200", total:"1200",
    discount:"0", amountPaid:"500", balance:"700", walkInLabel:null, paymentStatus:"partial",
  },
  items:[{productName:"Câble électrique · 2,5 mm²", saleQuantity:"12", quantity:"0.12", salesMethodName:"metre", unitPrice:"100", totalPrice:"1200"}],
  customer:{name:"Client comptoir",phone:"0000000"},
};
const order: ReceiptData = {
  ...sale, order:{orderNumber:"ORD-TEST",status:"pending",saleId:null},
  sale:{...sale.sale,invoiceNumber:"ORD-TEST",paymentStatus:"pending",amountPaid:"0",balance:"1200"},
};
const cssDir = "dist/public/assets";
const css = fs.readdirSync(cssDir).filter(n => n.endsWith(".css")).map(n => fs.readFileSync(path.join(cssDir,n),"utf8")).join("\n");
assert.ok(css.includes(".bg-background"),"Build the app before testing receipts");
const bundle = await build({
  stdin: {resolveDir:process.cwd(),loader:"tsx",contents:`
    import {createRoot} from "react-dom/client";
    import {ReceiptActions} from "./client/src/components/share-receipt";
    createRoot(document.getElementById("test")).render(<ReceiptActions target={{kind:window.kind,id:7}}/>);
  `},
  jsx:"automatic",bundle:true,write:false,platform:"browser",define:{"process.env.NODE_ENV":'"production"'},
});
const browser = await puppeteer.launch({headless:true});
try {
  for (const [kind,lang,width,fixture] of [["sales","en",1100,sale],["orders","fr",320,order]] as const) {
    const configured={...fixture,businessProfile:{receiptFormat:kind==="sales"?"A4" as const:"58mm" as const}};
    const pdf = await generateReceiptPDF(configured,lang);
    const image = await generateReceiptImage(configured,lang);
    assert.equal(image.subarray(1,4).toString(),"PNG");
    assert.equal(pdf.subarray(0,4).toString(),"%PDF");
    assert.ok(pdf.length>5000);
    console.log("Prepared PDF",kind,pdf.length);
    const page = await browser.newPage();
    const errors:string[] = [];
    let cloud=false, sent=0;
    page.on("pageerror",e => {errors.push(String(e)); console.error(e);});
    await page.setViewport({width,height:760,isMobile:width<600,hasTouch:width<600});
    await page.setRequestInterception(true);
    // Serve only synthetic content and keep all requests inside the test.
    page.on("request", req => {
      const url = new URL(req.url());
      if (url.origin !== "https://pos.invalid") return void req.abort();
      if (url.pathname === "/") return void req.respond({contentType:"text/html", body:'<meta name="viewport" content="width=device-width,initial-scale=1"><div id="test"></div>'});
      if (url.pathname === "/api/"+kind+"/7/receipt/share" && req.method()==="POST") {
        return void req.respond({contentType:"application/json",body:JSON.stringify({
          cloud, number:fixture.sale.invoiceNumber, phone:"0000000", mode:"items", text:receiptMessage(fixture,lang),
        })});
      }
      if(url.pathname==="/api/"+kind+"/7/share/whatsapp"&&req.method()==="POST"){
        const body=JSON.parse(req.postData()!);
        if(body.format==="image"&&body.to==="77 123 45 67")sent++;
        return void req.respond({contentType:"application/json",body:'{"sent":true,"attached":true}'});
      }
      if (url.pathname.endsWith("/print")) return void req.respond({contentType:"text/html",
        body:'<script>window.print=()=>parent.framePrints=(parent.framePrints||0)+1</script>'+renderReceiptHTML(fixture,{lang})});
      if (url.pathname.endsWith("/image")) return void req.respond({contentType:"image/png",body:image});
      if (url.pathname.endsWith("/pdf")) return void req.respond({contentType:"application/pdf",body:pdf});
      return void req.respond({status:404});
    });
    await page.goto("https://pos.invalid/");
    await page.addScriptTag({content:`
      const testKind = ${JSON.stringify(kind)}, testLang = ${JSON.stringify(lang)};
      localStorage.setItem("diallo-language",testLang);
      localStorage.setItem("activeShopId","2");
      document.addEventListener("click",e=>{if(e.target.closest("a[download]"))e.preventDefault()},true);
      Object.assign(window,{kind:testKind, printed:0, print(){window.printed++;}});
      Object.defineProperty(navigator,"canShare",{value:() => !window.manual});
      Object.defineProperty(navigator,"share",{value:async ({files,text})=>{window.shared=files[0].size;window.mime=files[0].type;window.caption=text;}});
    `});
    await page.addStyleTag({content:css});
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    const print = await page.waitForSelector('[data-testid="button-print-invoice-7"]');
    await print!.click();
    await page.waitForFunction(()=>(window as any).framePrints===1);
    const link = new URL(await page.$eval("iframe",el=>el.src));
    assert.ok(await page.$eval('[role="dialog"]',el=>el.scrollWidth<=el.clientWidth+1),"Print controls must fit a phone");
    await page.click('[data-testid="close-preview"]');
    await page.waitForSelector("iframe",{hidden:true});
    assert.equal(link.pathname,kind==="sales"?"/api/sales/7/receipt/print":"/api/orders/7/print");
    for(const [key,val] of Object.entries({shopId:"2",embedded:"1",lang})) assert.equal(link.searchParams.get(key),val);
    await page.click('[data-testid="button-share-receipt-7"]');
    const wa='[data-testid="receipt-whatsapp"]', file='[data-testid="receipt-pdf"]';
    const png='[data-testid="receipt-png"]';
    await page.waitForSelector(png+":enabled");
    assert.equal(await page.$(wa),null);
    await page.click(png);
    await page.waitForFunction(()=>(window as any).mime==="image/png");
    assert.equal(await page.evaluate(()=>window.shared),image.length);
    assert.equal(await page.evaluate(()=>(window as any).caption),receiptMessage(fixture,lang));
    await page.select('[role="dialog"] select',"pdf");
    await page.waitForSelector(file+":enabled");
    await page.click(file);
    await page.waitForFunction(()=>(window as any).mime==="application/pdf");
    assert.equal(await page.evaluate(()=>window.shared),pdf.length);
    assert.ok(await page.$eval('[role="dialog"]',el=>el.scrollWidth<=el.clientWidth+1));
    async function reopen(){
      await page.keyboard.press("Escape");
      await page.waitForSelector('[role="dialog"]',{hidden:true});
      await page.click('[data-testid="button-share-receipt-7"]');
      await page.waitForSelector(png+":enabled");
    }
    await page.evaluate(()=>{(window as any).manual=true});
    await reopen();
    await page.type("input","77 123 45 67");
    assert.equal(await page.$(wa),null);
    await page.click(png);
    await page.waitForSelector(wa);
    const draft = new URL(await page.$eval(wa,el=>el.getAttribute("href")!));
    assert.equal(draft.origin,"https://wa.me");
    assert.equal(draft.pathname,"/221771234567");
    assert.equal(draft.searchParams.get("text"),receiptMessage(fixture,lang));
    cloud=true;
    await reopen();
    await page.type("input","77 123 45 67");
    await page.click(png);
    await page.waitForSelector('[role="dialog"] [role="status"]');
    assert.equal(sent,1);
    await page.setContent(renderReceiptHTML(fixture,{lang,autoPrint:true,paperWidth:"88mm"}));
    await page.waitForFunction(()=>window.printed===1);
    await page.click("#print");
    assert.equal(await page.evaluate(()=>window.printed),2);
    await page.emulateMediaType("print");
    assert.ok(await page.evaluate(()=>getComputedStyle(document.querySelector("nav")!).display==="none" && document.documentElement.scrollWidth<=innerWidth));
    if(process.env.RECEIPT_TEST_CAPTURE==="1") await (await page.$("main"))!.screenshot({path:"docs/rc4/"+kind+"-receipt.png"});
    assert.deepEqual(errors,[]);
    await page.close();
    console.log("PASS",kind,lang,width,"WhatsApp draft, PDF and PNG files, simulated device sharing and print",pdf.length,"bytes");
  }
} finally {await browser.close();}
