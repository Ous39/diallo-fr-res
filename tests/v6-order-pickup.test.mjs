import test from 'node:test';
import assert from 'node:assert/strict';
import { checkoutAmounts, parseOrderScan } from '../shared/order-checkout.ts';
test('cash tender 100000 for 85000 records only 85000 and returns 15000',()=>{assert.deepEqual(checkoutAmounts('85000','100000','cash',false),{applied:'85000.00',balance:'0.00',change:'15000.00',tender:'100000.00',status:'paid'});});
test('deposit and final payment reconcile without changing invoice revenue',()=>{const a=checkoutAmounts('85000','50000','cash',true);assert.equal(a.balance,'35000.00');assert.equal(a.status,'partial');const b=checkoutAmounts(a.balance,'35000','mobile_money',false);assert.equal(b.balance,'0.00');assert.equal(Number(a.applied)+Number(b.applied),85000);});
test('full payment can hold goods for later pickup',()=>assert.equal(checkoutAmounts('85000','85000','cash',true).status,'paid'));
test('reject underpaid immediate pickup and noncash overpayment',()=>{assert.throws(()=>checkoutAmounts('85000','50000','cash',false),/ORDER_FULL_PAYMENT_REQUIRED/);assert.throws(()=>checkoutAmounts('85000','100000','mobile_money',true),/ORDER_NONCASH_OVERPAYMENT/);});
test('reject zero deposit, negative amounts, invalid precision and exponential amounts',()=>{for(const v of ['0','-1','1.001','1e5','NaN'])assert.throws(()=>checkoutAmounts('85000',v,'cash',true));});
test('QR parser accepts scanner prefix and raw reference, rejects URLs and private tokens',()=>{const code='QR-ABCDEF1234567890ABCDEF12';assert.equal(parseOrderScan('DIALLO-ORDER:'+code+'\r\n'),code);assert.equal(parseOrderScan(code.toLowerCase()),code);for(const v of ['https://example.com/'+code,'123','QR-INVALID','bca13c08-c0f2-4b72-9835-5d2169039865'])assert.equal(parseOrderScan(v),null);});
