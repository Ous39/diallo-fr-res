// Render only sample data and check the paper edges with Chromium's print styles.
import assert from "node:assert/strict";
import puppeteer from "puppeteer";
import { receiptStyles, type ReceiptData } from "../shared/receipt-content";
import { renderReceiptHTML } from "../server/services/receipt-layout";
const data:ReceiptData={
  sale:{invoiceNumber:"INV-DEMO",createdAt:new Date("2026-12-27T10:35Z"),walkInLabel:null,
    subtotal:"6500",total:"6000",amountPaid:"6000",discount:"500",balance:"0.00",paymentStatus:"paid"},
  employee:{name:"A. Diallo"},customer:null,
  items:[{productName:"Ampoule LED 12 W",saleQuantity:"3",quantity:"3",salesMethodName:"piece",unitPrice:"1500",totalPrice:"4500"},
    {productName:"Silicone transparent",saleQuantity:"1",quantity:"1",salesMethodName:"tube",unitPrice:"2000",totalPrice:"2000"}],
};
const browser=await puppeteer.launch({headless:true});
try{
  const page=await browser.newPage();
  const sheets:string[]=[];
  for(const receiptStyle of receiptStyles){
    for(const receiptFormat of ["58mm","80mm","88mm","A4"] as const){
      const html=renderReceiptHTML({...data,businessProfile:{receiptStyle,receiptFormat,tagline:"Quincaillerie générale",address:"Sangalkam, Sénégal"}});
      await page.setViewport({width:receiptFormat==="A4"?794:Math.floor(parseInt(receiptFormat)*96/25.4),height:1000});
      await page.emulateMediaType("print");
      await page.setContent(html);
      const checked=await page.evaluate(()=>{
        const root=document.querySelector("main")!;
        const bounds=root.getBoundingClientRect();
        const outside=Array.from(root.querySelectorAll("img,svg,li,h1,h2,.row,.value,.status,.thanks")).filter(n=>{
          const box=n.getBoundingClientRect();
          return box.left<bounds.left-1||box.right>bounds.right+1;
        });
        return {outside:outside.map(n=>n.tagName),fit:document.body.scrollWidth<=innerWidth,qr:!!document.querySelector(".receipt-qr svg"),logo:document.images[0]?.naturalWidth>0};
      });
      assert.deepEqual(checked,{outside:[],fit:true,qr:true,logo:true},receiptStyle+" "+receiptFormat+" "+JSON.stringify(checked));
      if(receiptFormat==="80mm")sheets.push(html);
    }
    console.log("PASS",receiptStyle,"58 / 80 / 88 mm and A4");
  }
  if(process.env.DESIGN_CAPTURE){
    await page.emulateMediaType("screen");
    await page.setViewport({width:1576,height:900});
    await page.setContent('<body style="background:#e6ebf1;display:flex;gap:14px;padding:16px;margin:0;font:600 18px Arial;color:#173557;text-align:center">');
    await page.evaluate(({sheets,names})=>{
      sheets.forEach((html,i)=>{
        const column=document.createElement("div"),frame=document.createElement("iframe");
        column.textContent=names[i];frame.srcdoc=html;
        frame.style.cssText="margin-top:14px;display:block;border:0;width:296px;height:820px;background:white;border-radius:6px";
        column.append(frame);document.body.append(column);
      });
    },{sheets,names:["Classic","Modern","Compact","Ledger","Heritage"]});
    await page.waitForFunction(()=>Array.from(document.querySelectorAll("iframe")).every(f=>f.contentDocument?.images[0]?.naturalWidth));
    await page.screenshot({path:process.env.DESIGN_CAPTURE});
  }
}finally{await browser.close();}
