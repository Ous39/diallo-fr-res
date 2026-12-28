import assert from "node:assert/strict";
import test from "node:test";
import { productionIssues, publicOrigin, uploadsAccessible } from "../server/services/deployment.ts";
import {settlementMatches} from "../shared/reporting.ts";

const settings={TZ:"Africa/Dakar",TRUST_PROXY:"true",PUBLIC_APP_URL:"https://pos.example.org",
  SESSION_SECRET:"s".repeat(48),RECEIPT_SHARE_SECRET:"r".repeat(48)};
test("production checks separate runtime secrets and reject bootstrap values",()=>{
  assert.deepEqual(productionIssues(settings),[]);
  for(const bad of [{SESSION_SECRET:"REPLACE_WITH_RANDOM_64_HEX_CHARACTERS"},{OWNER_PASSWORD:"test"},{SESSION_SECRET:""},
    {RECEIPT_SHARE_SECRET:settings.SESSION_SECRET},{TRUST_PROXY:"false"},{ENABLE_SEED_DATA:"true"},{RECEIPT_SHARE_TOKEN_TTL_DAYS:"NaN"}]){
    assert.ok(productionIssues({...settings,...bad}).length);
  }
});
test("the store poster and shared receipts require an HTTPS origin",()=>{
  for(const bad of ["https://127.0.0.1","http://pos.example.org","https://pos.example.org/staff","https://localhost","https://10.0.0.1","https://pos.example.org?query=1","https://user:pass@pos.example.org"])assert.equal(publicOrigin(bad),null);
  assert.equal(publicOrigin("https://pos.example.org/"),"https://pos.example.org");
  assert.equal(uploadsAccessible({PRODUCT_UPLOAD_DIR:"package.json"}),false);
});
const cash={cashPaymentsReceived:4000,cashExpenses:100,supplierCashPayments:700,expectedCash:3200,totalNonCashCollections:50};
const methods={cash:4000,cheque:50,mobile_money:0};
const row={...cash,expectedCash:"3200.00",paymentBreakdownJson:JSON.stringify(methods)};
const current={cashAccountability:cash,paymentBreakdown:methods};
test("approval compares individual components even when the net cash is unchanged",()=>{
  assert.equal(settlementMatches(row,current),true);
  assert.equal(settlementMatches({...row,expectedCash:"-25.50"},{...current,cashAccountability:{...cash,expectedCash:-25.5}}),true);
  assert.equal(settlementMatches(row,{...current,cashAccountability:{...cash,cashExpenses:120,cashPaymentsReceived:4020}}),false);
  assert.equal(settlementMatches(row,{...current,paymentBreakdown:{...methods,cheque:0,mobile_money:50}}),false);
  assert.equal(settlementMatches({...row,paymentBreakdownJson:"invalid"},current),false);
  assert.equal(settlementMatches({...row,cashPaymentsReceived:null},current),false);
});
