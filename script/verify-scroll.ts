// Run SCROLL_ONLY=1 with verify-mobile-open after building. All data is simulated.
import assert from "node:assert/strict";
import type {Page} from "puppeteer";

export async function checkScroll(page:Page,open:(path:string)=>Promise<unknown>,visible:(s:string)=>Promise<void>){
  const snap=async(name:string)=>{if(process.env.POS_CAPTURE)await page.screenshot({path:process.env.POS_CAPTURE+"-"+name+".png"})};
  const move=async(y:number)=>page.evaluate(async y=>{
    window.scrollTo({top:y,behavior:"instant"});
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  },y);
  for(const [width,height] of [[1592,820],[390,740],[1024,600],[320,640]]){
    await page.setViewport({width,height,isMobile:width<500,hasTouch:width<500});
    for(const kind of ["orders","sales","payments"]){
      await open("/"+kind+"?lang="+(width===320?"fr":"en"));
      const row=kind==="payments"?".tx-panel article":".tx-row";
      await visible(row);
      await snap(kind+width);
      const bounds=()=>page.evaluate(()=>{
        const viewport=document.querySelector(".tx-records")!;
        const positions=[".tx-heading",".tx-metrics",".tx-tools,.payment-tools",".tx-columns,.payment-sum",".tx-pagination"]
          .map(selector=>document.querySelector(selector)?.getBoundingClientRect().top);
        return {positions, height:viewport.clientHeight, top:window.scrollY};
      });
      const before=await bounds();
      console.log(width,kind,JSON.stringify(before));
      const area=await page.$(".tx-records");
      const box=(await area!.boundingBox())!;
      await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
      await page.mouse.wheel({deltaY:310});
      await page.waitForFunction(()=>document.querySelector(".tx-records")!.scrollTop>0);
      assert.deepEqual(await bounds(),before,"Only the rows should move");
      await page.$eval(".tx-records",el=>el.scrollTop=el.scrollHeight);
      assert.deepEqual(await bounds(),before);
      await snap(kind+"-end-"+width);
      assert.ok(await page.$eval(row,n=>{
        const list=n.closest(".tx-records")!;
        return Math.abs(list.getBoundingClientRect().bottom-list.lastElementChild!.getBoundingClientRect().bottom)<2;
      }));
      const next=".tx-pagination button:last-child";
      await visible(next);
      const fits=await page.$eval(next,n=>{
        const dock=document.querySelector(".pos-dock")?.getBoundingClientRect().top||innerHeight;
        return n.getBoundingClientRect().bottom<=dock+1 &&
          [...document.querySelectorAll(".tx-records,.tx-metrics,.payment-tools")].every(el=>el.scrollWidth<=el.clientWidth+1);
      });
      assert.ok(fits,kind+" pager and totals must fit at "+width);
      await page.click(next);
      await page.waitForFunction(()=>document.querySelector(".tx-pagination span")?.textContent?.includes("11"));
      assert.equal(await page.$eval(".tx-records",el=>el.scrollTop),0);
      const pos=await page.$eval(row,n=>({first:n.getBoundingClientRect().top,bar:document.querySelector(".workspace-bar")!.getBoundingClientRect().bottom,
        width:document.body.scrollWidth,viewport:innerWidth}));
      assert.ok(pos.first>=pos.bar && pos.first<height-90&&pos.width<=pos.viewport+1,JSON.stringify({width,kind,pos}));
      if(kind==="orders"){
        await page.$eval(".tx-records",el=>el.scrollTop=el.scrollHeight);
        const rowTop=await page.$eval(".tx-records",el=>el.scrollTop);
        await page.click(".tx-records article:last-child .tx-body");
        await visible(".tx-popup .tx-document-body");
        await page.$eval(".tx-document-body",el=>el.scrollTop=el.scrollHeight);
        assert.ok(await page.$eval(".tx-document-body",el=>el.scrollTop>0));
        await page.keyboard.press("Escape");
        await page.waitForSelector(".tx-popup",{hidden:true});
        assert.equal(await page.$eval(".tx-records",el=>el.scrollTop),rowTop);
      }
    }
    if(width===390||width===1592)for(const type of ["product","customer"]){
      await open("/"+type+"s?lang=en");
      const card="[data-testid^="+type+"-card-]";
      await visible(card);
      const first=await page.$eval(card,n=>n.getAttribute("data-testid"));
      await move(100000);
      const next=".app-main button:has(.lucide-chevron-right):enabled";
      await visible(next);
      await page.click(next);
      await page.waitForFunction((card,first)=>document.querySelector(card)?.getAttribute("data-testid")!==first,{},card,first);
      const y=await page.$eval(card,n=>n.getBoundingClientRect().top);
      assert.ok(y>=0&&y<height-90,JSON.stringify({type,y,width}));
    }
    if(width===1592){
      await open("/users?lang=en");
      await visible(".record-table tbody tr");
      const table=await page.$eval(".record-table",el=>{
        const header=el.querySelector("thead")!;
        const before=header.getBoundingClientRect().top;
        el.scrollTop=el.scrollHeight;
        return {before,after:header.getBoundingClientRect().top,offset:el.scrollTop};
      });
      assert.ok(table.offset>0 && Math.abs(table.before-table.after)<2,JSON.stringify(table));
    }
    console.log("PASS lists",width);
    for(const kind of ["orders","sales"]){
      await open("/"+kind+"/2/edit?lang="+(width===320?"fr":"en"));
      await visible(".ed-summary button[type=submit]:enabled");
      await snap("edit-"+kind+width);
      assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll("body,.ed-products,.ed-fields,.ed-summary")].filter(el=>el.scrollWidth>el.clientWidth+2).map(n=>n.className)),[]);
      await move(410);
      if(width===1592){
        assert.ok(await page.evaluate(()=>document.querySelector(".ed-summary")!.getBoundingClientRect().top>document.querySelector(".workspace-bar")!.getBoundingClientRect().bottom));
        await snap("scrolled-"+kind);
      }else{
        await page.click(".ed-jump");
        await page.waitForFunction(()=>document.querySelector(".ed-summary")!.getBoundingClientRect().top<innerHeight-90);
      }
      await move(100000);
      assert.ok(await page.$eval(".ed-summary button[type=submit]",el=>{
        const r=el.getBoundingClientRect();return r.top>=document.querySelector(".workspace-bar")!.getBoundingClientRect().bottom&&r.bottom<=(document.querySelector(".pos-dock")?.getBoundingClientRect().top||innerHeight);
      }));
    }
    console.log("PASS scroll, last controls, pagination, modal and edit totals",width);
  }
}
