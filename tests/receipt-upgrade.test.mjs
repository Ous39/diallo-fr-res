import test from 'node:test';
import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { fixed, lineAmount } from '../shared/guest-order.ts';
import { exceedsCreditLimit, revisedSaleAmounts } from '../shared/sale-finance.ts';
import { cleanLogo, receiptFormat } from '../server/services/receipt-brand.ts';
import { renderReceiptHTML } from '../server/services/receipt-layout.ts';
import { posterSvg } from '../server/services/shop-poster.ts';

test('exact credit boundaries including existing credit and negative adjustments',()=>{
  assert.equal(exceedsCreditLimit("0.10","0.30",20n),false);
  assert.equal(exceedsCreditLimit("0.10","0.30",21n),true);
  assert.equal(exceedsCreditLimit("-0.10","0.30",40n),false);
  assert.equal(exceedsCreditLimit("1.10","0.30",-1n),false);
  assert.equal(fixed(-1n),"-0.01");
});
test('invoice edits round per item, preserve paid amounts and reject invalid totals',()=>{
  const subtotal=lineAmount('0.5','2.01')+lineAmount('0.5','2.01');
  const result=revisedSaleAmounts(subtotal,"0.02","1.99","2.00");
  assert.equal(result.subtotal,'2.02');
  assert.equal(result.balance,'0.01');
  assert.equal(result.paymentStatus,'partial');
  assert.throws(()=>revisedSaleAmounts(subtotal,'0.04','1.99'));
  assert.throws(()=>revisedSaleAmounts(subtotal,'-0.01','0'));
  assert.throws(()=>revisedSaleAmounts(subtotal,'0.001','0'));
  assert.throws(()=>revisedSaleAmounts(subtotal,'0','0','2'));
});
test('bounded PNG branding and all print widths reach the receipt and poster',()=>{
  const logoUrl=cleanLogo('data:image/png;base64,'+PNG.sync.write({width:1,height:1,data:Buffer.from([12,25,30,255])}).toString('base64'));
  assert.ok(logoUrl);
  for(const invalid of ['data:image/svg+xml,<svg/>','https://external.invalid/','data:image/png;base64,iVBORw0KGgoAAAAA', 'x'.repeat(160000)])assert.equal(cleanLogo(invalid),undefined);
  assert.equal(cleanLogo(''),'');
  assert.equal(receiptFormat('unknown'),undefined);
  const businessProfile={name:'A & <B>',logoUrl};
  const poster=posterSvg('https://shop.example/shop',businessProfile);
  assert.ok(poster.includes(logoUrl));
  assert.ok(poster.includes('A &amp; &lt;B&gt;'));
  for(const [size,width] of Object.entries({'58mm':'54mm','80mm':'74mm','88mm':'80mm','A4':'180mm'})){
    assert.equal(receiptFormat(size),size);
    const html=renderReceiptHTML({businessProfile:{...businessProfile,receiptFormat:size},customer:null,items:[],sale:{invoiceNumber:'INV-TEST',createdAt:new Date(),total:'0',subtotal:'0',discount:'0',balance:'0',amountPaid:'0',paymentStatus:'paid'}});
    assert.ok(html.includes('width: '+width));
    assert.ok(html.includes(logoUrl));
    assert.ok(!html.includes('window.print'));
  }
});
