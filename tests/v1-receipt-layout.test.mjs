import test from 'node:test';import assert from 'node:assert/strict';import {renderReceiptHTML} from '../server/services/receipt-layout.ts';
const data={sale:{invoiceNumber:'INV-TEST',createdAt:new Date('2026-12-25T10:00:00Z'),walkInLabel:'<script>customer</script>',subtotal:'85000',discount:'0',total:'85000',amountPaid:'50000',balance:'35000',paymentStatus:'partial',notes:'SECRET INTERNAL NOTE'},customer:{name:'Default customer'},items:[{productName:'<img src=x onerror=alert(1)>',productSku:'SKU',saleQuantity:'20',quantity:'20',salesMethodName:'meter',unitPrice:'500',totalPrice:'10000'}],businessProfile:{name:'Diallo & Frères',legalRegistration:'Verified test registration'}};
test('canonical receipt displays actual invoice, walk-in name, balances and no internal notes',()=>{const html=renderReceiptHTML(data);assert.match(html,/width: 420px/);assert.match(html,/111.125mm/);assert.match(html,/INV-TEST/);assert.match(html,/35000\.00/);assert.match(html,/50000\.00/);assert.match(html,/&lt;script&gt;customer&lt;\/script&gt;/);assert.match(html,/&lt;img src=x onerror=alert\(1\)&gt;/);assert.doesNotMatch(html,/SECRET INTERNAL NOTE|<script>customer|<img src=x/);assert.match(html,/Verified test registration/);});
test('thermal print shares the canonical screen/export design but fits 88mm paper',()=>{const standard=renderReceiptHTML(data),thermal=renderReceiptHTML(data,{paperWidth:'88mm'});assert.match(thermal,/width: 420px/);assert.match(thermal,/width: 80mm/);assert.equal(standard.split('<body>')[1],thermal.split('<body>')[1]);});
test('automatic print script only included on explicit request',()=>{assert.doesNotMatch(renderReceiptHTML(data),/window\.print/);assert.match(renderReceiptHTML(data,{autoPrint:true}),/window\.print/);});

import jsQR from "jsqr";
import {parseOrderScan} from "../shared/order-checkout.ts";
test("printed QR decodes to only the invoice or scannable order reference",()=>{
  for(const order of [undefined,{orderNumber:"ORD-0123456789ABCDEF01234567",status:"pending"}]){
    const html=renderReceiptHTML({...data,order},{paperWidth:"88mm"});
    const [,size,commands]=html.match(/class="receipt-qr".*?viewBox="0 0 (\d+) \d+".*?path fill="black" d="([^"]+)"/);
    const width=Number(size)*4;
    const pixels=new Uint8ClampedArray(width*width*4).fill(255);
    for(const [,x,y] of commands.matchAll(/M(\d+) (\d+)h1v1h-1z/g)){
      for(let i=0;i<4;i++)for(let j=0;j<4;j++){
        const pos=((4*Number(y)+i)*width+4*Number(x)+j)*4;
        pixels.fill(0,pos,pos+3);
      }
    }
    const result=jsQR(pixels,width,width);
    assert.equal(result?.data,order?.orderNumber??data.sale.invoiceNumber);
    if(order)assert.equal(parseOrderScan(result.data),order.orderNumber);
  }
});
