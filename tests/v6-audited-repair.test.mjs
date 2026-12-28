import test from 'node:test';
import assert from 'node:assert/strict';
import { orderScheduledDate, parseOrderScan, assertExpectedBalance } from '../shared/order-checkout.ts';
test('calendar date converted to a real Date for PostgreSQL',()=>{assert.equal(orderScheduledDate('2028-02-29').toISOString(),'2028-02-29T00:00:00.000Z'); assert.equal(orderScheduledDate(''),null);});
test('invalid date rejected without JS rollover',()=>{for(const v of ['2026-02-29','2026-13-01','2026-04-31','2026-1-1',123])assert.throws(()=>orderScheduledDate(v));});
test('both manual and guest order references can be scanned',()=>{for(const prefix of ['ORD','QR']){const code=prefix+'-ABCDEF1234567890ABCDEF12';assert.equal(parseOrderScan('DIALLO-ORDER:'+code),code);}});
test('stale displayed balance rejects repeated partial payment',()=>{assert.doesNotThrow(()=>assertExpectedBalance('85000.00','85000'));assert.throws(()=>assertExpectedBalance('35000','85000'),/INVOICE_BALANCE_CHANGED/);});
