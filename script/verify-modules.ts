// MODULES_ONLY=1 node --import tsx script/verify-mobile-open.ts after a build.
import type {Page} from "puppeteer";
import assert from "node:assert/strict";
const now=new Date();
const rows=Array.from({length:26},(_,i)=>({
  id:i+1,name:"Diallo & Frères "+(i+1),contactPerson:"Adama Jallow",phone:"7701234"+String(i).padStart(2,"0"),
  email:"contact"+i+"@example.test",address:"Sangalkam",currentBalance:"125000",type:"retail",creditLimit:"250000",
  customerName:"Adama Jallow",customerId:i+1, balance:"125000",isActive:true,openInvoices:1,partialInvoices:0,totalSales:"125000",totalPaid:"0",
  createdAt:now,date:now,expenseDate:now,receivedDate:now,amount:"125000", category:"transport", description:"Local delivery "+i,createdByName:"Test admin",
  sku:"ART-"+i, productName:"Cable électrique 2.5 mm²",productSku:"ART-"+i,productId:i+1,quantity:"12",remainingQuantity:"10",initialQuantity:"12",
  unit:"piece",batchNumber:"BN-"+i,costPrice:"2500",purchasePrice:"2500",unitCost:"2500",totalValue:"30000",movementType:i===0?"adjustment":"in",referenceNumber:"REF-"+i,
  status:"pending",dueDate:now,subject:"Contact customer",priority:"medium",followUpType:"call",
  revenue:125000,collected:100000,profit:115000,expenses:10000,salesCount:2,userCount:4,productCount:12,inventoryValue:210000
}));
const summary={count:rows.length,totalBalance:"3250000",openInvoices:26,partialInvoices:0};
export const fixtures:Record<string,unknown>={
  "/api/manual-debts":rows.map(row=>({...row,status:"unpaid",amountPaid:"0",debtType:"loan"})),
  "/api/shops/performance":{branches:rows}, "/api/suppliers":rows, "/api/expenses":rows, "/api/stock-movements":rows, "/api/inventory/batches":rows,
  "/api/creditors":{creditors:rows,summary}, "/api/debtors":{debtors:rows,summary},"/api/follow-ups":rows,
  "/api/settlements":{sales:{total:3250000,count:26,collected:2500000,outstanding:750000},payments:{count:25,total:2500000},expenses:{pending:0,approved:250000,total:250000,count:2},netPosition:2250000},
  "/api/settlements/advanced-summary":{counts:{sales:26,payments:25},cashAccountability:{expectedCash:2250000,totalNonCashCollections:0},totals:{pendingExpenses:0,outstanding:750000},paymentBreakdown:{cash:2500000}},
  "/api/reports/stats":{salesSummary:{totalSales:26,totalRevenue:"3250000",averageOrder:"125000",topProducts:rows},
    customerStats:{totalCustomers:26,newCustomers:5,topCustomers:rows},inventoryStats:{totalProducts:26,lowStockCount:4,totalValue:"3250000"},
    paymentStats:{totalCollected:"2500000",pendingAmount:"750000",overdueAmount:"0"}},
  "/api/reports/charts":{salesTrend:[{date:"2026-12-01",sales:10,revenue:1250000},{date:"2026-12-02",sales:16,revenue:2000000}],paymentMethods:[{name:"Cash",value:2500000}],customerTypes:[{name:"Retail",value:3250000}],orderStatusTrend:[],trends:{}},
  "/api/reports/conversion":{pendingToConfirmed:50,confirmedToProcessing:40,processingToDelivered:25,conversionRate:25,averageProcessingTime:1},
  "/api/reports/orders":{totalOrders:0,orderTimeline:[]},
};
export async function verifyModules(page:Page,open:(p:string)=>Promise<unknown>){
  const routes="products inventory warehouse suppliers branches customers follow-ups creditors debtors expenses settlements reports".split(" ");
  const issues:string[]=[];
  page.on("pageerror",e=>console.log("error",String(e).slice(0,150)));
  for(const width of (process.env.FINANCE_ONLY?[320,1440]:[320,1440,390])){
    await page.setViewport({width,height:width===320?640:820,isMobile:width<500,hasTouch:width<500});
    for(const route of (process.env.FINANCE_ONLY?["reports","settlements"]:routes)){
      await open("/"+route+"?lang="+(width===320?"fr":"en"));
      try{await page.waitForSelector(".app-main h1",{visible:true,timeout:6000})}catch{
        issues.push(route+" missing title");console.log(route,await page.evaluate(()=>document.body.innerText.slice(-180)));continue;
      }
      await new Promise(resolve=>setTimeout(resolve,350));
      const info=await page.evaluate(()=>{
        const main=document.querySelector(".app-main")!;
        const out=[...main.querySelectorAll("h1,button,input,select,[role=tablist],.shadcn-card,article,.record-table")].filter(el=>{
          const r=el.getBoundingClientRect();
          return r.width && (r.left< -1 || r.right>innerWidth+1) && !el.closest("td,[role=tablist] [role=tab],.recharts-wrapper");
        });
        const list=main.querySelector(".module-records,.record-table");
        const footer=main.querySelector(".module-pager");
        const bottom=document.querySelector(".pos-dock")?.getBoundingClientRect().top || innerHeight;
        const clipped=footer && Math.round(footer.getBoundingClientRect().bottom-bottom)>0;
        const wide=list && list.scrollWidth>list.clientWidth+2;
        const bad=main.innerText.includes("NaN");
        return {clipped,wide,bad,title:main.querySelector("h1")?.textContent,width:main.scrollWidth,overflow:out.slice(0,3).map(n=>n.tagName+"."+n.className.toString().slice(0,25)),list:list&&[Math.round(list.getBoundingClientRect().top),list.clientHeight,list.scrollHeight]};
      });
      console.log(width,route,info.list?.join("/")??info.title,info.overflow,info.clipped?"pager":"",info.wide?"wide":"",info.bad?"NaN":"");
      if(info.overflow.length||!info.title||info.clipped||info.bad||width<500&&info.wide)issues.push(width+" "+route);
      if(process.env.POS_CAPTURE && width!==390)await page.screenshot({path:process.env.POS_CAPTURE+"-"+route+width+".png"});
      if(route==="settlements"||route==="reports"){
        if(width===320 && info.title){
          const selector=".finance-page>select";
          const values=await page.$$eval(selector+" option",nodes=>nodes.map(n=>(n as HTMLOptionElement).value));
          if(!values.length)issues.push(route+" section menu");
          for(const value of values){
            await page.select(selector,value);
            await new Promise(resolve=>setTimeout(resolve,120));
            const valid=await page.evaluate(()=>{
              const main=document.querySelector(".finance-page");
              return !!main && main.scrollWidth<=main.clientWidth+2 && !main.textContent?.includes("NaN");
            });
            if(!valid)issues.push(route+" section "+value);
            if(!await page.$(selector))break;
          }
        }
        continue;
      }
      if(route==="warehouse"){
        const movement=width===1440?"[data-testid=row-movement-1]":"[data-testid=card-movement-1]";
        const adjustment=await page.$eval(movement,el=>el.textContent);
        if(!adjustment?.includes("+12"))issues.push(route+" adjustment sign");
      }
      if(!await page.$(".module-pager")){issues.push(route+" missing records");continue}
      const scroll=await page.evaluate(()=>{
        const pane=document.querySelector(".module-records")!;
        const controls=[...document.querySelectorAll(".page-header,.module-tools,.module-summary,.module-pager,.module-records thead")];
        const before=controls.map(n=>n.getBoundingClientRect().top);
        pane.scrollTop=pane.scrollHeight;
        return pane.scrollTop>0 && controls.every((n,i)=>n.clientWidth<=1||Math.abs(n.getBoundingClientRect().top-before[i])<2);
      });
      if(!scroll)issues.push(width+" "+route+" scroll");
      const previous=await page.$eval(".module-pager span",n=>n.textContent);
      await page.click(".module-pager button:last-child");
      await page.waitForFunction(previous=>document.querySelector(".module-pager span")?.textContent!==previous,{},previous);
      if(await page.$eval(".module-records",n=>n.scrollTop)!==0)issues.push(route+" page reset");
      if(width===320 && await page.$(".more-filters")){
        await page.click(".more-filters");
        await page.waitForSelector(".module-tools [role=combobox]",{visible:true});
        await page.click(".more-filters");
      }
      if(width===320 && route==="creditors"){
        await page.click("[data-testid=select-status-filter]");
        await page.waitForSelector("[role=option]",{visible:true});
        const choices=await page.$$("[role=option]");
        await choices[1].click();
        await page.waitForSelector("[role=option]",{hidden:true});
        await page.waitForSelector(".module-pager",{visible:true});
        if(!(await page.$eval(".module-pager",el=>el.textContent))?.includes("26"))issues.push("High balances missed");
      }
      if(width===320 && route==="expenses"){
        await page.type(".module-expenses input[type=search]","delivery 25");
        await page.waitForSelector("[data-testid=row-expense-26]");
        if(await page.$(".module-records tbody tr:nth-child(2)"))issues.push("expense search");
      }
      if(width===320 && route==="debtors"){
        await page.click(".module-switch button:last-child");
        await page.waitForSelector(".module-records td[colspan],.module-records td:nth-child(9)",{visible:true});
      }
    }
  }
  assert.deepEqual(issues,[],"Module layouts");
}
