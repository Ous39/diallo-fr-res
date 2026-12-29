// Run after npm run build. Test the full application, including entry scripts and routes.
// Every resource request is satisfied by local build artifacts or synthetic responses.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer";

const root=path.resolve("dist/public");
const browser=await puppeteer.launch({headless:true});
try{
  const page=await browser.newPage();
  const errors:string[]=[];
  page.on("pageerror",err=>errors.push(String(err)));
  page.setDefaultTimeout(15000);
  await page.setViewport({width:338,height:740,hasTouch:true,isMobile:true});
  await page.evaluateOnNewDocument(()=>{
    Object.defineProperty(window,"localStorage",{get(){throw new DOMException("Storage unavailable","SecurityError")}});
  });
  await page.emulateMediaFeatures([{name:"prefers-color-scheme", value:"light"}]);
  await page.setRequestInterception(true);
  let session=401;
  let missingEntry=false;
  const product={id:1,sku:"DEMO",name:"Test item",unit:"piece",category:"tools",isActive:true,currentStock:6,retailPrice:"250",wholesalePrice:"200"};
  const catalogue=["tools","electrical","cables","lighting","plumbing","sanitary","cement","steel","construction","paint","adhesives","other"]
    .map((category,index)=>({...product,category,id:index+1,sku:"POS-"+index,name:"Product "+index}));
  let savedStyle="classic";
  let policy={saleEdit:1,orderEdit:1,orderCancel:1,saleCancel:1};
  let cancelled=0;
  const edits=new Set<string>();
  const updatedAt=new Date().toISOString();
  const invoice={id:3,customerId:7,customerName:"Test customer",invoiceNumber:"INV-TEST-3",amountPaid:"0.00",balance:"24500.00",
    total:"24500.00",paymentStatus:"pending",createdAt:new Date(),updatedAt:new Date()};
  let receipts=Array.from({length:6},(_,index)=>({id:index+1,saleId:2,customerId:7,invoiceNumber:"INV-TEST-"+(index+5),
    customerName:"Test customer",createdAt:new Date(),paymentMethod:index%2?"cash":"mobile_money",amount:"1000.00",referenceNumber:"REF-00"+index}));
  const alerts=["order","sale","payment"].map((type,i)=>({
    id:101+i,title:"New "+type,message:"Alert for "+type,type,isReadByUser:false,isRead:false,
    createdAt:new Date(),data:{entity:type,id:i+1,saleId:type==="payment"?2:undefined}
  }));
  const doc={customerId:7,customerType:"retail",updatedAt,discount:"0",subtotal:"250",customerName:"Test customer",paymentStatus:"paid",amountPaid:"250",balance:"0",total:"250",
    status:"pending",createdAt:new Date(),totalAmount:"250",invoiceNumber:"INV-123",orderNumber:"ORD-999",
    items:[{id:1,productName:"Test item",productId:1,saleQuantity:"1",salesMethodId:1,salesMethodName:"piece",quantity:"1",unitPrice:"250",totalPrice:"250"}]};
  const method={id:1,productId:1,methodName:"piece",factor:"1",retailPrice:"250",wholesalePrice:"200",isActive:true,isDefault:true};
  const modules=process.env.MODULES_ONLY==="1"?await import("./verify-modules"):null;
  const scrolling=!!modules||process.env.SCROLL_ONLY==="1";
  const testLines=Array.from({length:14},(_,i)=>({...doc.items[0],id:i+1,productId:i%4+1,productName:["Disjoncteur 32A","Prise électrique double","Ampoule LED 12W","Coude PVC 90 degrés"][i%4]}));
  if(scrolling){
    testLines.slice(0,4).forEach((item,i)=>{catalogue[i].name=item.productName});
    receipts=Array.from({length:25},(_,i)=>({...receipts[0],id:i+1,invoiceNumber:"INV-"+(i+100)}));
  }
  page.on("request",req=>{
    const url=new URL(req.url());
    const p=url.pathname;
    if(url.protocol==="data:"||url.protocol==="blob:")return void req.continue();
    if(url.origin!=="https://pos.invalid")return void req.abort();
    if(p.startsWith("/api/")){
      const json=(body:unknown,status=200)=>req.respond({status,contentType:"application/json",body:JSON.stringify(body)});
      if(p==="/api/auth/me")return void json(session===200?{id:1,role:"admin",firstName:"Demo",lastName:"Admin"}:{},session);
      if(p==="/api/shops/access-control")return void json({enabledForAdmin:true});
      if(p==="/api/shops")return void json([{id:1,name:"Test branch",isActive:true}]);
      if(p==="/api/ui-config")return void json({});
      if(p==="/api/guest/config")return void json({name:"Test shop",address:"",phone:"",ordersEnabled:true});
      if(p==="/api/notifications")return void json(alerts);
      if(p.startsWith("/api/notifications/")){
        const alert=alerts.find(a=>a.id===Number(p.split("/")[3]));
        if(alert)alert.isRead=alert.isReadByUser=true;
        return void json({});
      }
      if(modules && p in modules.fixtures)return void json(modules.fixtures[p]);
      if(scrolling){
        if(p==="/api/users")return void json(Array.from({length:24},(_,i)=>({
          id:i+10,firstName:"Team",lastName:String(i+1),email:"staff"+i+"@example.test",role:"staff",isActive:true
        })));
        if(p==="/api/customers")return void json(Array.from({length:28},(_,i)=>({
          id:i+1,type:"retail",name:"Customer "+(i+1),phone:"77000400"+i,currentBalance:"0",creditLimit:"0",isActive:true
        })));
        if(p==="/api/products")return void json(Array.from({length:28},(_,i)=>({...catalogue[i%12],id:i+1,sku:"POS-"+i})));
        if(p==="/api/sales"||p==="/api/orders")return void json(Array.from({length:25},(_,i)=>({...doc,id:i+1,
          customerName:["Mariama Diallo","Adama Jallow","Fanta Jarra"][i%3],invoiceNumber:"INV-2612-"+(1210+i),orderNumber:"ORD-3172B2B46E8C9D"+i,itemCount:14,
          amountPaid:p==="/api/orders"?"0":"250",balance:p==="/api/orders"?"250":"0"})));
        if(/^\/api\/(sales|orders)\/\d+\/details$/.test(p))return void json({...doc,id:Number(p.split("/")[3]),items:testLines,
          amountPaid:p.includes("orders")?"0":"3500",balance:p.includes("orders")?"3500":"0",totalAmount:"3500",total:"3500",subtotal:"3500"});
      }
      if(p==="/api/orders/1/details")return void json({...doc,id:1,amountPaid:"0",balance:"250"});
      if(p==="/api/sales/2/details")return void json({...doc,id:2,orderNumber:undefined});
      if(p==="/api/customers"&&req.method()==="GET")return void json([{id:7,name:"Test customer",phone:"770000000",type:"retail",isActive:true,currentBalance:"24500"}]);
      if(p==="/api/sales"&&req.method()==="GET")return void json([{...doc,id:2,orderNumber:undefined}]);
      if(p==="/api/orders"&&req.method()==="GET")return void json([{...doc,id:1,amountPaid:"0",balance:"250",itemCount:1}]);
      if(req.method()==="PUT" && (p==="/api/orders/1"||p==="/api/sales/2")){
        const body=JSON.parse(req.postData()!);
        assert.equal(body.expectedUpdatedAt,updatedAt);
        assert.equal(body.items[0].salesMethodId,1);
        assert.equal(body.expectedTotal,"500.00");
        assert.equal(body.items[0].saleQuantity,"2");
        edits.add(p);
        return void json({...doc,id:p.endsWith("1")?1:2});
      }
      if(p==="/api/orders"&&req.method()==="POST")return void json({...doc,id:1});
      if(p==="/api/customers"&&req.method()==="POST")return void json({name:"Test customer",id:7});
      if(p==="/api/transaction-windows")return void json(policy);
      if(p==="/api/sales"&&req.method()==="POST")return void json({...doc,orderNumber:undefined,id:2,change:"50"});
      if(p==="/api/sales/unpaid")return void json([invoice]);
      if(p==="/api/sales/3/details")return void json({...invoice,items:doc.items});
      if(p==="/api/sales/3/cancel"){cancelled++;return void json({cancelled:true});}
      if(p==="/api/payments" && req.method()==="POST"){
        const body=JSON.parse(req.postData()!);
        assert.equal(body.expectedBalance,"24500.00");
        assert.equal(body.amount,"4500.00");
        invoice.amountPaid="4500.00";invoice.balance="20000.00";invoice.paymentStatus="partial";
        const payment={...receipts[0],amount:body.amount,id:66,saleId:3,invoiceNumber:invoice.invoiceNumber};
        receipts=[payment,...receipts];
        return void json({sale:invoice,payment});
      }
      if(p==="/api/payments")return void json(receipts);
      if(p==="/api/products")return void json(catalogue);
      if(p==="/api/settings"){
        if(req.method()==="POST"){
          const body=JSON.parse(req.postData()||"{}");
          if(body.key==="receipt_style")savedStyle=body.value;
          if(body.key==="transaction_windows")policy=JSON.parse(body.value);
          return void json(body);
        }
        return void json([{key:"receipt_style",value:savedStyle}]);
      }
      if(p.endsWith("/sales-methods"))return void json([method]);
      return void json([]);
    }
    if(missingEntry&&p.endsWith(".js"))return void req.abort();
    const ext=path.extname(p);
    const file=path.resolve(root,ext?"."+p:"index.html");
    if(!file.startsWith(root+path.sep)||!fs.existsSync(file))return void req.respond({status:404});
    const mime:Record<string,string>={".js":"text/javascript",".css":"text/css",".png":"image/png",".svg":"image/svg+xml"};
    void req.respond({contentType:mime[ext]||"text/html",body:fs.readFileSync(file)});
  });
  const open=async(p:string)=>page.goto("https://pos.invalid"+p,{waitUntil:"domcontentloaded"});
  const visible=async(selector:string)=>{
    try{await page.waitForSelector(selector,{visible:true});}
    catch(e){console.error(selector,errors,await page.evaluate(()=>document.body.innerText.slice(0,320)));throw e;}
  };
  if(scrolling){
    session=200;
    const {checkScroll}=await import("./verify-scroll");
    if(modules)await modules.verifyModules(page,open);
    else await checkScroll(page,open,visible);
    assert.deepEqual(errors,[]);
  }else{
  if (process.env.PAY_ONLY!=="1"&&process.env.EDIT_ONLY!=="1"){
  await open("/staff");await visible("[data-testid=input-email]");
  await open("/orders");await visible("[data-testid=input-email]");
  assert.equal(new URL(page.url()).pathname,"/staff");
  await open("/shop");await visible(".gs-header");
  console.log("PASS staff and store launch without storage, signed-out route");
  session=503;
  await open("/orders");await visible("[role=alert]");
  assert.equal(new URL(page.url()).pathname,"/orders");
  session=200;
  await page.tap("[role=alert] + button");
  await visible(".tx-orders");
  await visible(".branch-picker [role=combobox]:enabled");
  await page.tap(".branch-picker [role=combobox]");
  await visible("[role=option]");
  await page.keyboard.press("Escape");
  await page.waitForSelector("[role=option]",{hidden:true});
  await visible('.pos-dock a[href="/sales"]');
  await page.tap('.pos-dock a[href="/sales"]');
  await visible(".tx-sales");
  await page.tap('.pos-dock a[href="/orders"]');
  await visible(".tx-orders");
  assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth && document.querySelector(".tx-picker")!.clientWidth>90));
  await page.tap(".tx-create");
  await visible(".df-order");
  async function checkout(){
    await visible("[data-product]");
    await visible(".pos-dock");
    await visible("#df-category");
    assert.equal(await page.$$eval(".pos-dock [aria-current]",nodes=>nodes.length),1);
    const chips=await page.$$eval("[data-category]",nodes=>nodes.map(el=>[el.clientWidth,el.scrollWidth,el.getBoundingClientRect().height]));
    assert.ok(chips.length>10 && chips.every(([w,scroll,h])=>scroll<=w+1&&h>=42),JSON.stringify(chips));
    assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));
    await page.select("#df-category","construction");
    await visible('[data-category="construction"][aria-pressed="true"]');
    assert.equal((await page.$$("[data-product]")).length,1);
    await page.select("#df-category","all");
    if(process.env.POS_CAPTURE)await page.screenshot({path:process.env.POS_CAPTURE+"-"+page.viewport()!.width+".png"});
    await page.tap("[data-product]");
    await visible('[data-act="review"]');
    assert.ok(await page.evaluate(()=>document.querySelector(".df-review-button")!.getBoundingClientRect().bottom<=document.querySelector(".pos-dock")!.getBoundingClientRect().top));
    if(process.env.POS_CAPTURE)await page.screenshot({path:process.env.POS_CAPTURE+"-cart-"+page.viewport()!.width+".png"});
    await page.tap('[data-act="review"]');
    await visible(".df-review");
    await visible(".pos-dock");
    // Leaving keeps the unfinished cart on hold instead of losing it.
    await page.tap('[data-act="hold"]');
    await visible("[data-held]");
    await page.tap("[data-held]");
    await visible('[data-act="review"]');
  }
  await checkout();
  for (const width of [320,390]){
    await page.setViewport({width,height:740,hasTouch:true,isMobile:true});
    await open("/sales/new?lang=fr");
    await checkout();
  }
  await open("/settings?lang=fr");
  await visible("[data-testid=tab-receipts]");
  await page.tap("[data-testid=tab-receipts]");
  await visible("#receipt-format");
  await page.select("#receipt-format","58mm");
  for(const style of ["studio","heritage","compact","classic","ledger"]){
    await page.click('label:has(input[value="'+style+'"])');
    await page.waitForFunction(key=>document.querySelector<HTMLIFrameElement>("iframe[sandbox]")?.srcdoc.includes('data-style="'+key+'"'),{},style);
  }
  if(process.env.POS_CAPTURE)await page.screenshot({path:process.env.POS_CAPTURE+"-settings.png",fullPage:true});
  await page.tap("[data-testid=save-design]");
  await page.waitForNetworkIdle({idleTime:450});
  assert.equal(savedStyle,"ledger");
  await open("/settings?lang=fr");
  await visible("[data-testid=tab-receipts]");
  await page.tap("[data-testid=tab-receipts]");
  await page.waitForSelector('input[value="ledger"]:checked');
  assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));
  console.log("PASS category sizes, cart and dock at 320, 338, 390; five receipt previews and mocked save/reload");
  console.log("PASS session retry, branch menu, mobile navigation and checkout");
  assert.deepEqual(errors,[]);
  for(const [width,height] of [[1592,820],[1070,680],[390,760]]){
    await page.setViewport({width,height,isMobile:width<500,hasTouch:width<500});
    for(const kind of ["sales","orders"]){
      await open("/"+kind+"/new?lang="+(width===1070?"fr":"en"));
      await visible(".df-products [data-product]");
      await page.waitForFunction(()=>getComputedStyle(document.querySelector(".df-products")!).display==="grid");
      if(width>=1000){
        await page.evaluate(()=>{document.querySelector(".df-products")!.scrollTop=160});
        await page.click("[data-act=list]");
        assert.equal(await page.$eval(".df-products",el=>el.scrollTop),0);
        await page.click("[data-act=grid]");
      }
      await page.click("[data-product]");
      await visible(".df-in-cart");
      if(width<500)await page.click("[data-act=review]");
      await visible(".df-lines .df-line");
      if(process.env.POS_CAPTURE)await page.screenshot({path:process.env.POS_CAPTURE+"-"+kind+width+".png"});
      if(width>=1000){
        const layout=await page.evaluate(()=>{
          return {fits:[".df-confirm",".df-products"].every(s=>document.querySelector(s)!.getBoundingClientRect().bottom<=innerHeight),
            overflow:[".df-cart-fields",".df-products",".df-pos"].filter(s=>{
              const el=document.querySelector(s)!;return el.scrollWidth>el.clientWidth+1;
            })};
        });
        assert.deepEqual(layout,{fits:true,overflow:[]});
        if(kind==="sales"){
          await page.click('[data-act=payment]');
          assert.ok(await page.evaluate(()=>document.querySelector("#df-paid")!.getBoundingClientRect().bottom <= document.querySelector(".df-confirm")!.getBoundingClientRect().top));
        }
      }
      const before=page.url();
      for(const id of (kind==="orders"?[101]:[102,103])){
        await page.click("[data-testid=button-notifications]");
        const alert='[role="dialog"] [data-testid="notification-'+id+'"]';
        await visible(alert);
        if(process.env.POS_CAPTURE && id===101)await page.screenshot({path:process.env.POS_CAPTURE+"-bell"+width+".png"});
        await page.click(alert);
        const popup=id===101?".tx-popup-orders":".tx-popup-sales";
        await visible(popup+" [data-testid$=product-name]");
        assert.match(await page.$eval(popup+" h1",el=>el.textContent!),id===101?/ORD-999/:/INV-123/);
        assert.equal(page.url(),before);
        await page.click(".tx-popup-close");
        await page.waitForSelector(popup,{hidden:true});
        await visible(".df-line");
      }
      if(kind==="orders" && width===1592){
        await new Promise(done=>setTimeout(done,500)); // popup closing animation
        await page.click("#df-customer");
        await visible("[data-testid=customer-search]");
        await page.type("[data-testid=customer-search]","Test customer");
        await page.click("[data-testid=new-customer]");
        await visible("[data-testid=save-new-customer]:enabled");
        await page.click("[data-testid=save-new-customer]");
        await visible("[data-act=submit]:enabled");
        await page.click("[data-act=submit]");
        await visible(".tx-popup-orders");
        await page.click(".tx-popup-close");
        await visible(".df-success");
        assert.equal(await page.$(".df-line"),null);
      }
    }
    console.log("PASS checkout layout and alert popups with cart preserved",width);
  }
  }else{session=200;}
  if(process.env.EDIT_ONLY!=="1")for (const width of [1250,320,390]){
    await page.setViewport({width,height:820,isMobile:width<500,hasTouch:width<500});
    await open("/payments?lang="+(width===320?"fr":"en"));
    await visible(".tx-payments article");
    if(process.env.POS_CAPTURE)await page.screenshot({path:process.env.POS_CAPTURE+"-payments-"+width+".png"});
    const overflow=await page.evaluate(()=>[...document.querySelectorAll(".tx-panel,.tx-metric,.tx-payments article,body")].filter(n=>n.scrollWidth>n.clientWidth+2).map(n=>n.className));
    assert.deepEqual(overflow,[]);
    if(width===320)assert.ok(await page.$eval(".payment-tools",n=>Math.abs(n.querySelector("label")!.getBoundingClientRect().top-n.querySelector(":scope > button")!.getBoundingClientRect().top)<3));
    await page.click("[data-testid=tab-outstanding]");
    await visible("[data-testid=button-pay-3]");
    if(width===1250){
      await page.click(".tx-payments article button");
      await visible("[data-testid=cancel-document]");
      await page.click("[data-testid=cancel-document]");
      await visible("textarea");
      await page.type("textarea","Customer cancelled");
      await page.click('[role=dialog]:not(.tx-popup) button.bg-destructive');
      await page.waitForSelector(".tx-popup",{hidden:true});
      assert.equal(cancelled,1);
    }
    await page.click("[data-testid=button-pay-3]");
    await visible("[data-testid=input-amount]");
    await page.type("[data-testid=input-amount]","25000");
    assert.ok(await page.$("[data-testid=button-submit-payment]:disabled"));
    await page.$eval("[data-testid=input-amount]",el=>(el as HTMLInputElement).select());
    await page.keyboard.press("Backspace");
    await page.type("[data-testid=input-amount]","4500");
    assert.equal(await page.$eval("[data-testid=input-amount]",el=>(el as HTMLInputElement).value),"4500");
    await visible("[data-testid=button-submit-payment]:enabled");
    await page.select("[data-testid=select-method]","bank_transfer");
    assert.ok(await page.$("[data-testid=button-submit-payment]:disabled"));
    await page.select("[data-testid=select-method]","cash");
    if(process.env.POS_CAPTURE)await page.screenshot({path:process.env.POS_CAPTURE+"-collect-"+width+".png"});
    if(width===390){
      await page.click("[data-testid=button-submit-payment]");
      await visible(".tx-payments [role=status]");
      assert.match(await page.$eval(".tx-payments [role=status]",el=>el.textContent!),/20[,\\s]?000/);
    }
    await open("/sales/new?lang=en");
    await visible("[data-product]");
    await page.click("[data-product]");
    await visible(".df-in-cart");
    if(width<500)await page.click("[data-act=review]");
    await visible(".df-primary:enabled");
    await page.click("[data-act=submit]");
    await visible(".result-card");
    assert.match(await page.$eval(".result-card",el=>el.textContent!),/50/);
    if(process.env.POS_CAPTURE)await page.screenshot({path:process.env.POS_CAPTURE+"-success-"+width+".png"});
    await page.click(".result-actions button:first-child");
    await visible(".tx-popup-sales");
    assert.equal(await page.$("[data-testid=cancel-document]"),null);
    await page.click(".tx-popup-close");
    await page.click(".result-actions button:last-child");
    await page.waitForSelector(".result-card",{hidden:true});
  }
  if(process.env.EDIT_ONLY!=="1")console.log("PASS payment validation, partial collection, cancellation confirmation, sale results");
  await page.setViewport({width:390,height:820,hasTouch:true,isMobile:true});
  await open("/settings?lang=en");
  await visible("[data-testid=tab-preferences]");
  await page.click("[data-testid=tab-preferences]");
  await visible("[data-testid=orderCancel]");
  await page.select("[data-testid=orderCancel]","168");
  const saveLimits="section:has([data-testid=orderCancel]) > button";
  const press=async(selector:string)=>{
    await page.$eval(selector,n=>n.scrollIntoView({block:"center",behavior:"instant"}));
    await page.click(selector);
  };
  const saveRules=async()=>{
    await press(saveLimits);
    await page.waitForFunction(()=>document.querySelector("[data-testid=orderCancel]")?.closest("section")?.querySelector("[role=status]")?.textContent==="Saved");
  };
  for(const key of ["saleEdit","orderEdit"]){
    await press("[data-testid="+key+"Enabled]");
    await visible("[data-testid="+key+"]:disabled");
  }
  if(process.env.POS_CAPTURE)await page.screenshot({path:process.env.POS_CAPTURE+"-limits.png"});
  await saveRules();
  const enabled={saleEdit:1,orderEdit:1,orderCancel:168,saleCancel:1};
  assert.deepEqual(policy,{...enabled,disabled:["saleEdit","orderEdit"]});
  for(const url of ["/sales/2/edit","/orders/1/edit"]){
    await open(url+"?lang=en");
    await page.waitForFunction(()=>document.body.innerText.includes("turned off editing"));
    assert.equal(await page.$(".tx-editor"),null);
  }
  await open("/settings?lang=en");
  await visible("[data-testid=tab-preferences]");
  await press("[data-testid=tab-preferences]");
  await visible("[data-testid=orderEdit]:disabled");
  for(const key of ["saleEdit","orderEdit"])await press("[data-testid="+key+"Enabled]");
  await saveRules();
  assert.deepEqual(policy,{...enabled,disabled:[]});
  console.log("PASS disabled edit switches, locked direct routes, retained settings");
  catalogue[0].name="Coude PVC 90 degrés • Raccord pour tuyau de plomberie - 120 mm";
  for(const width of [320,1450]){
    await page.setViewport({width,height:880,isMobile:width<500,hasTouch:width<500});
    for(const [kind,docId,button] of [["sales",2,"sale"],["orders",1,"order"]]){
      await open("/"+kind+"/"+docId+"/edit?lang="+(width===320?"fr":"en"));
      const selector="[data-testid=button-submit-"+button+"]";
      await visible(selector+":enabled");
      if(process.env.POS_CAPTURE)await page.screenshot({path:process.env.POS_CAPTURE+"-"+kind+"-edit-"+width+".png"});
      const overflow=await page.evaluate(()=>[...document.querySelectorAll(".ed-main,.ed-fields,.tx-editor,.ed-summary,body")].filter(n=>n.scrollWidth>n.clientWidth+2).map(n=>n.className));
      assert.deepEqual(overflow,[]);
      const qty="[data-testid=input-sale-quantity-0]";
      const input=async(value:string)=>{
        await page.$eval(qty,n=>(n as HTMLInputElement).select());
        await page.keyboard.press("Backspace");
        await page.keyboard.type(value);
      };
      await input(kind==="sales"?"0.5":"0");
      await visible(selector+":disabled");
      await input("2");
      await visible(selector+":enabled");
      assert.match(await page.$eval("[data-testid=edit-total]",n=>n.textContent!),/500/);
      if(kind==="sales")assert.match(await page.$eval("[data-testid=edit-balance]",n=>n.textContent!),/250/);
      await press("[data-testid=button-add-item]");
      await visible("[data-testid=edit-search]");
      await page.type("[data-testid=edit-search]","POS-2");
      await press("[data-testid=choice-3]");
      await visible("[data-testid=button-remove-item-1]");
      await page.waitForSelector("[data-testid=edit-search]",{hidden:true});
      await page.$eval("[data-testid=button-remove-item-1]",n=>n.scrollIntoView({block:"center",behavior:"instant"}));
      if(process.env.POS_CAPTURE)await page.screenshot({path:process.env.POS_CAPTURE+"-before-remove-"+width+".png"});
      await press("[data-testid=button-remove-item-1]");
      if(process.env.POS_CAPTURE)await page.screenshot({path:process.env.POS_CAPTURE+"-after-remove-"+width+".png"});
      await page.waitForSelector("[data-testid=button-remove-item-1]",{hidden:true});
      assert.match(await page.$eval("[data-testid=edit-total]",n=>n.textContent!),/500/);
      await visible(selector+":enabled");
      await press(selector);
      await visible("[data-testid=transaction-result]");
      assert.ok(edits.has("/api/"+kind+"/"+docId));
      assert.match(await page.$eval(".result-summary",el=>el.textContent!),/updated|modifi/i);
      console.log("PASS",kind,width);
    }
  }
  console.log("PASS independent admin limits, sale and order edit submissions and confirmation cards");
  await open("/notifications");
  await visible('[data-testid="open-alert-101"]');
  await page.click('[data-testid="open-alert-101"]');
  await visible(".tx-popup-orders [data-testid$=product-name]");
  await page.keyboard.press("Escape");
  if(process.env.PAY_ONLY!=="1"&&process.env.EDIT_ONLY!=="1")assert.ok(alerts.every(n=>n.isRead));
  assert.deepEqual(errors,[]);
  missingEntry=true;
  await open("/staff");
  await page.evaluate(()=>window.dispatchEvent(new Event("pos-start-failed")));
  await visible("#startup-retry");
  missingEntry=false;
  await page.tap("#startup-retry");
  await visible("[data-testid=input-email],.workspace");
  console.log("PASS startup retry");
  }
}finally{await browser.close();}
