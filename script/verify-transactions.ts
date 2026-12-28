// Offline UI regression test. Run after npm run build. No network or live records.
import {build} from "esbuild";
import puppeteer from "puppeteer";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const views=await build({
  stdin:{resolveDir:process.cwd(),loader:"tsx",contents:`
    import {createRoot} from "react-dom/client";
    import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
    import {AuthProvider} from "./client/src/lib/auth-context";
    import OrderDetails from "./client/src/pages/order-details";
    import Invoice from "./client/src/pages/sale-receipt";
    import {Route,Router} from "wouter";
    import {memoryLocation} from "wouter/memory-location";
    import Sales from "./client/src/pages/sales";
    import Orders from "./client/src/pages/orders";
    import {GuestOrderTicket} from "./client/src/components/guest-order-ticket";
    const client=new QueryClient({defaultOptions:{queries:{staleTime:Infinity,retry:false,queryFn:async({queryKey})=>queryKey.length===1 ? client.getQueryData(queryKey) : details}}});
    const params=new URL(location.href).searchParams, fr=params.get("lang")==="fr";
    const view=params.get("view");
    const user={id:1,role:params.get("role")||"admin"};
    client.setQueryData(["/api/auth/me"],user);
    client.setQueryData(["/api/transaction-windows"],{saleEdit:1,orderEdit:1,saleCancel:1,orderCancel:1});
    client.setQueryData(["/api/action-permissions","user",1],[]);
    const rows=Array.from({length:13},(_,i)=>({
      id:i+1,orderNumber:i?"ORD-2612-"+(9100+i):"QR-4C1BCFD449DC3BA8C60941CE",
      status:["pending","confirmed","processing","processing","cancelled","completed"][i%6],
      totalAmount:"24500",total:"24500",itemCount:i+1,
      invoiceNumber:"INV-2612-"+(4601+i),paymentStatus:["paid","pending","partial","overdue"][i%4],
      customerName:["Aïssatou Diallo","Moussa Ba","Entreprise générale des travaux et matériaux","Cheikh Ndiaye"][i%4],
      customerPhone:i===0?"77 555 21 45":"",createdBy:i===0?1:2,
      amountPaid:["24500","0","10000","0"][i%4],balance:["0","24500","14500","24500"][i%4],
      createdAt:new Date(Date.now()-i*86400000),scheduledDate:i===2?new Date():null
    }));
    client.setQueryData(["/api/sales"],rows);
    client.setQueryData(["/api/orders"],rows.map(r=>({...r,saleId:["processing","completed"].includes(r.status)?1:null,
      balance:r.id%6===3?"14500":"0",amountPaid:r.id%6===3?"10000":"24500"})));
    const order={...rows[0],trackingCode:"DO-NOT-SHARE",items:[{name:"Silicone transparent",quantity:"2",unit:"tube",unitPrice:"12250",total:"24500"}]};
    const item={id:11,productId:123,productName:"Silicone transparent",productSku:"SIL-12",quantity:"2",saleQuantity:"2",salesMethodName:"tube",unitPrice:"12250",totalPrice:"24500"};
    const review=view.endsWith("-review");
    const details={...rows[0],items:[item],notes:"Store pickup",paymentStatus:"pending",amountPaid:"0",balance:"24500",
      ...(review?{saleId:1,needsOrderReview:true,amountPaid:null,balance:null}:{})};
    if(view==="sales") Object.assign(details,{paymentStatus:"paid",balance:"0",amountPaid:"24500"});
    if(view==="orders" && innerWidth===338) {
      details.items=Array.from({length:10},(_,i)=>({...item,id:i+1,quantity:"1",saleQuantity:"1",unitPrice:"2450",totalPrice:"2450"}));
    }
    client.setQueryData(["/api/sales",1,"details"],details);
    window.fetch=async(url,options)=>{
      if(url.endsWith("/convert-to-sale")){
        window.submitted=JSON.parse(options.body);
        await new Promise(resolve=>window.finishPayment=resolve);
        Object.assign(details,{saleId:1,status:"completed",paymentStatus:"paid",amountPaid:"24500",balance:"0"});
        return Response.json({created:true,change:"500"});
      }
      if (url.includes("/image?")) return new Response(new Blob(["mock attachment"],{type:"image/png"}));
      return new Response(JSON.stringify(details),{headers:{"Content-Type":"application/json"}});
    };
    const memory=memoryLocation({path:"/orders/1"});
    createRoot(document.getElementById("view")).render(<QueryClientProvider client={client}><AuthProvider>
      {view==="order-detail"||view==="invoice"||review?<Router hook={memory.hook}><Route path="/orders/:id">{view.startsWith("invoice")?<Invoice/>:<OrderDetails/>}</Route></Router>:view==="sales"?<Sales/>:view==="orders"?<Orders/>:<div className="guest-store"><div className="gs-panel-body gs-receipt"><GuestOrderTicket order={order} fr={fr}
        shop="Diallo & Frères" phone="+221 70 836 56 57" statusLabel="Pending" logo="/logo.png"/></div></div>}
    </AuthProvider></QueryClientProvider>);
  `},
  bundle:true,jsx:"automatic",platform:"browser",write:false,loader:{".css":"empty"},define:{"process.env.NODE_ENV":'"production"'}
});
const assets="dist/public/assets/";
const css=fs.readdirSync(assets).filter(n=>n.endsWith(".css")).map(n=>fs.readFileSync(assets+n,"utf8")).join("\n");
const browser=await puppeteer.launch({headless:true});
try{
  const page=await browser.newPage();
  page.setDefaultTimeout(15000);
  const errors:string[]=[];
  page.on("pageerror",e=>errors.push(String(e)));
  await page.setRequestInterception(true);
  page.on("request",req=>{
    const url=new URL(req.url());
    if(url.protocol==="data:"||url.protocol==="blob:")return void req.continue();
    if(url.origin!=="https://pos.invalid")return void req.abort();
    if(url.pathname==="/logo.png")return void req.respond({contentType:"image/png",body:fs.readFileSync("client/public/logo.png")});
    if(url.pathname.endsWith("/print"))return void req.respond({contentType:"text/html",
      body:'<div data-receipt-root></div><script>window.print=()=>parent.printed=location.pathname</script>'});
    if(url.pathname!=="/")return void req.abort();
    void req.respond({contentType:"text/html",body:'<meta name="viewport" content="width=device-width,initial-scale=1"><div class="workspace"><main class="app-main p-3 md:p-6" id="view"></main></div>'});
  });
  for(const [width,lang,role] of [[1130,"en","admin"],[390,"en","admin"],[338,"en","admin"],[320,"fr","admin"],[760,"fr","employee"]] as const){
    await page.setViewport({width,height:850,isMobile:width<500,hasTouch:width<500});
    for(const view of ["invoice","order-detail","orders","sales","ticket","order-review","invoice-review"]){
      await page.goto("https://pos.invalid/?lang="+lang+"&role="+role+"&view="+view);
      await page.evaluate((l,dark)=>{localStorage.setItem("diallo-language",l);document.documentElement.classList.toggle("dark",dark)},lang,width===760);
      await page.addScriptTag({content:`
        const w=${width};
        document.addEventListener("click",e=>{if(e.target.closest("a[download]"))e.preventDefault()},true);
        Object.defineProperty(navigator,"canShare",{value:(data)=>w!==1130&&!!data.files?.length});
        Object.defineProperty(navigator,"share",{value:async({files,text})=>{
          const file=files[0], image=await createImageBitmap(file);
          window.attachment={width:image.width,height:image.height,type:file.type,name:file.name,text};
        }});
      `});
      await page.addStyleTag({content:css});
      await page.addScriptTag({content:views.outputFiles[0].text});
      const detail=view==="order-detail"||view==="invoice"||view.endsWith("-review");
      await page.waitForSelector(detail?"[data-testid$=product-name]":view==="ticket"?"a[download]":".tx-row",{visible:true}).catch(async err=>{console.log(view,errors,await page.evaluate(()=>document.body.innerText.slice(0,250)));throw err});
      if(process.env.CAPTURE_LISTS==="1")await page.screenshot({path:path.join(os.tmpdir(),"pos-rc9-"+view+width+".png")});
      const overflow=await page.evaluate(()=>Array.from(document.querySelectorAll(".tx-panel,.tx-tools,.tx-row,.tx-amount,.tx-metric,.tx-actions,.gs-pickup-qr,body"))
        .filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.className));
      assert.deepEqual(overflow,[],view+" "+width+" overflow: "+overflow);
      if(detail){
        assert.match(await page.$eval("[data-testid$=product-name]",n=>n.textContent!),/Silicone transparent/);
        assert.equal(await page.$("details:not([open]) [data-testid$=product-name]"),null);
        if(view.endsWith("-review")){
          await page.waitForSelector('[role="alert"]');
          assert.equal(await page.$("form"),null);
          assert.equal(await page.$$eval("header button",buttons=>buttons.length),1);
        }
        if(view==="order-detail"&&role==="admin"){
          await page.type("input[inputmode=decimal]","25000");
          await page.waitForSelector("button[type=submit]:enabled");
          assert.match(await page.$eval("form",el=>el.innerText),/500/);
        }
        continue;
      }
      if(view==="ticket"){
        assert.equal(await page.$("[data-testid=open-shop-chat]"),null);
        if(width!==1130){
          await page.click("[data-testid=share-with-shop]");
          await page.waitForFunction(()=>!!(window as any).attachment);
          const sent=await page.evaluate(()=>(window as any).attachment);
          assert.equal(sent.width,840);
          assert.ok(sent.height>1000);
          assert.equal(sent.type,"image/png");
          assert.match(sent.text,/Silicone transparent/);
          assert.doesNotMatch(sent.text+sent.name,/DO-NOT-SHARE/);
        }
        await page.click("a[download]");
        const url=new URL(await page.$eval("[data-testid=open-shop-chat]",a=>a.getAttribute("href")!));
        assert.equal(url.origin+url.pathname,"https://wa.me/221708365657");
        assert.match(url.searchParams.get("text")!,/Silicone transparent/);
        assert.doesNotMatch(url.href,/DO-NOT-SHARE/);
        assert.match(url.searchParams.get("text")!,/24[,\s]?500/);
        assert.ok(await page.$("a[download$='.png']"));
        assert.match(url.searchParams.get("text")!,/QR-4C1BCFD449DC3BA8C60941CE/);
        assert.equal(await page.$$eval(".gs-pickup-qr a",a=>a.length),2);
        assert.ok(await page.$("[data-testid=open-shop-chat] svg"));
        continue;
      }
      assert.ok(await page.$(".tx-search input"));
      for(const viewport of [width, ...(width===338?[310,330,350,365,412,460,500,540,560,620]:[])]){
        await page.setViewport({width:viewport,height:850,isMobile:width<500,hasTouch:width<500});
        const fits=await page.evaluate(()=>Array.from(document.querySelectorAll(".tx-picker")).every(el=>el.clientWidth>=90 && el.clientHeight<=62));
        assert.ok(fits,view+" picker collapsed at "+viewport);
      }
      await page.setViewport({width,height:850,isMobile:width<500,hasTouch:width<500});
      await page.select(".tx-picker:nth-child(3) select","today");
      assert.equal(await page.$$eval(".tx-row",rs=>rs.length),1);
      await page.select(".tx-picker:nth-child(3) select","all");
      if(view==="orders"){
        await page.click(".tx-metric[data-tone=amber]");
        assert.equal(await page.$$eval(".tx-row",rs=>rs.length),2);
        assert.ok(await page.$(".tx-due"));
        await page.click(".tx-metric[data-tone=amber]");
        await page.type(".tx-search input","aissatou");
        assert.ok(await page.$(".tx-row"));

      } else {
        assert.equal(await page.$$eval(".tx-row",rs=>rs.length),10);
        if(role==="employee"){
          const personal=await page.$eval(".tx-metric:nth-child(2)",el=>el.textContent!);
          assert.match(personal,/Mes ventes/);
          assert.match(personal,/24\s?500/);
        }
        await page.click(".tx-pagination button:last-child");
        assert.equal(await page.$$eval(".tx-row",rs=>rs.length),3);
        await page.select("[data-testid=select-status-filter]","overdue");
        assert.equal(await page.$$eval(".tx-row",rs=>rs.length),3);
        await page.select("[data-testid=select-status-filter]","outstanding");
        assert.equal(await page.$$eval(".tx-row",rs=>rs.length),9);
        await page.select("[data-testid=select-status-filter]","all");
        await page.type(".tx-search input","775552145");
        assert.equal(await page.$$eval(".tx-row",rs=>rs.length),1);
      }
      const original=page.url();
      const query=await page.$eval(".tx-search input",el=>(el as HTMLInputElement).value);
      await page.focus(".tx-body");
      const top=await page.evaluate(()=>window.scrollY);
      await page.click(".tx-body");
      const popup=".tx-popup-"+view;
      await page.waitForSelector(popup+" [data-testid$=product-name]",{visible:true});
      assert.equal(page.url(),original);
      assert.match(await page.$eval(popup,n=>n.textContent!),/Silicone transparent/);
      if(view==="sales")assert.match(await page.$eval(".tx-popup h1",el=>el.textContent!),/Receipt|Reçu/);
      if(process.env.POS_CAPTURE)await page.screenshot({path:process.env.POS_CAPTURE+"-"+view+width+".png"});
      const tooWide=await page.evaluate(()=>Array.from(document.querySelectorAll(".tx-popup,.tx-document,.tx-document > header,.tx-document-body,.tx-document form"))
        .filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className));
      assert.deepEqual(tooWide,[],view+" dialog overflow at "+width);
      if(view==="orders"&&role==="admin"){
        if(width===338){
          await page.click(".tx-popup article button");
          assert.ok(await page.$eval(".tx-document-body",el=>el.scrollTop>200));
        }
        await page.type(".tx-popup input[inputmode=decimal]","25000");
        await page.waitForSelector(".tx-popup button[type=submit]:enabled");
        assert.match(await page.$eval(".tx-popup form",el=>el.innerText),/500/);
        await page.mouse.click(2,2);
        assert.ok(await page.$(".tx-popup"));
      }
      await page.click(popup+" [data-testid^=button-share]");
      await page.waitForFunction(()=>[...document.querySelectorAll('[role="dialog"] b')].some(el=>el.textContent?.endsWith(".png")));
      await page.keyboard.press("Escape");
      await page.waitForSelector('[role="dialog"]:not(.tx-popup)',{hidden:true});
      await page.click(popup+" [data-testid^=button-print]");
      await page.waitForFunction(()=>!!(window as any).printed);
      assert.equal(await page.evaluate(()=>(window as any).printed),view==="sales"?"/api/sales/1/receipt/print":"/api/orders/1/print");
      await page.click("[data-testid=close-preview]");
      if(view==="orders"&&role==="admin"){
        assert.equal(await page.$eval(".tx-popup input[inputmode=decimal]",el=>(el as HTMLInputElement).value),"25000");
      }
      await page.click(".tx-popup-close");
      await page.waitForFunction(()=>document.activeElement?.classList.contains("tx-body"));
      assert.equal(await page.$(".tx-popup"),null);
      assert.equal(page.url(),original);
      assert.equal(await page.evaluate(()=>window.scrollY),top);
      assert.equal(await page.$eval(".tx-search input",el=>(el as HTMLInputElement).value),query);
      await page.focus(".tx-search input");
      if(view==="orders"){
        await page.click(".tx-body");
      }else{
        await page.keyboard.press("Enter");
      }
      await page.waitForSelector(popup+" [data-testid$=product-name]");
      if(view==="orders"&&role==="admin"){
        assert.equal(await page.$eval(".tx-popup input[inputmode=decimal]",el=>(el as HTMLInputElement).value),"");
      }
      if(view==="orders" && width===390){
        await page.type(".tx-popup input[inputmode=decimal]","25000");
        await page.click(".tx-popup button[type=submit]");
        await page.waitForSelector(".tx-popup-close:disabled");
        await page.keyboard.press("Escape");
        assert.ok(await page.$(".tx-popup-close:disabled"));
        const request=await page.evaluate(()=>(window as any).submitted);
        assert.equal(request.tender,"25000");
        assert.equal(request.expectedBalance,"24500");
        await page.evaluate(()=>{(window as any).finishPayment()});
        await page.waitForSelector(".tx-popup-close:enabled");
        await page.waitForSelector('.tx-popup [role="status"]');
        assert.match(await page.$eval('.tx-popup [role="status"]',el=>el.textContent!),/500/);
        assert.equal(await page.$(".tx-popup form"),null);
        assert.match(await page.$eval(".tx-popup",el=>el.textContent!),/Completed/);
      }
      await page.keyboard.press("Escape");
      await page.waitForSelector(popup,{hidden:true});
    }
    console.log("PASS",width,lang,role,"filters, layout, popups, checkout, print, sharing and PNG");
  }
  assert.deepEqual(errors,[]);
}finally{await browser.close();}
