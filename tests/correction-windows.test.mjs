import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultPolicy, parsePolicy, withinWindow } from "../shared/correction-window.ts";

test("Sale and order correction limits start at one hour and save independently", () => {
  assert.deepEqual(defaultPolicy,{saleEdit:1,saleCancel:1,orderEdit:1,orderCancel:1});
  const custom={saleEdit:5,saleCancel:10,orderEdit:24,orderCancel:168};
  assert.deepEqual(parsePolicy(JSON.stringify(custom)),custom);
  assert.deepEqual(parsePolicy(custom),custom);
});

test("Unsupported limits and incomplete settings are rejected", () => {
  for (const value of [null,"",{},false,"{}",...[-1,0,1.5,2,"5",169,null,undefined].map(orderCancel=>({...defaultPolicy,orderCancel}))])
    assert.equal(parsePolicy(value),null);
});

test("The exact cutoff is excluded for every option, including seven days", () => {
  const created="2026-12-30T12:30:00Z";
  for(const hours of [1,5,10,24,168]){
    const end=Date.parse(created)+hours*3600000;
    assert.equal(withinWindow(created,hours,end-1),true);
    assert.equal(withinWindow(created,hours,end),false);
    assert.equal(withinWindow(created,hours,end+1),false);
  }
  assert.equal(withinWindow(created,1,Date.parse(created)-1),false);
  assert.equal(withinWindow("bad date",1),false);
});

test("Switching off actions retains their configured deadlines and rejects bad switch names",()=>{
  const policy={...defaultPolicy,saleEdit:10,orderCancel:168,disabled:["saleEdit","orderCancel"]};
  assert.deepEqual(parsePolicy(JSON.stringify(policy)),policy);
  assert.deepEqual(parsePolicy({...policy,disabled:[]}),{...defaultPolicy,saleEdit:10,orderCancel:168});
  assert.equal(parsePolicy({...policy,disabled:["sales"]}),null);
  assert.equal(parsePolicy({...policy,disabled:"saleEdit"}),null);
});
