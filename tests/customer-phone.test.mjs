import assert from "node:assert/strict";
import test from "node:test";
import {customerPhoneKey} from "../shared/customer-phone.ts";

test("phone matches across local and international Senegal formats",()=>{
  for(const input of ["77 123 45 67","(+221) 77-123-45-67","00221771234567","221771234567"])
    assert.equal(customerPhoneKey(input),"221771234567");
  assert.notEqual(customerPhoneKey("+220 77 123 45 67"),customerPhoneKey("77 123 45 67"));
  assert.equal(customerPhoneKey("+220 777 1234"),customerPhoneKey("002207771234"));
});
test("unknown and walk-in phone values cannot link unrelated customers",()=>{
  for(const input of [undefined,null,"","0000000","( )","--"]) assert.equal(customerPhoneKey(input),"");
});
