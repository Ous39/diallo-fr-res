import test from "node:test";
import assert from "node:assert/strict";
import {receiptStyles,receiptStyle,receiptMessage,saleDocumentTitle} from "../shared/receipt-content.ts";
import {renderReceiptHTML} from "../server/services/receipt-layout.ts";

const sale={invoiceNumber:"INV-2612-1234",createdAt:new Date(),total:"4000",subtotal:"4500",discount:"500",amountPaid:"4000.00",balance:"0",paymentStatus:"paid"};
const items=[{productName:"Cable & ties",quantity:"2",saleQuantity:"2",salesMethodName:"pack",unitPrice:"2250",totalPrice:"4500"}];
test("payment status changes the document title without renumbering",()=>{
  const order={orderNumber:"ORD-42",saleId:12,status:"completed"};
  for(const lang of ["fr","en"]){
    const label=lang==="fr"?"Reçu":"Receipt";
    const data={sale,items,order};
    assert.ok(receiptMessage(data,lang).includes(label+" INV-2612-1234"));
    assert.ok(renderReceiptHTML(data,{lang}).includes(label+" INV-2612-1234"));
    assert.equal(saleDocumentTitle(sale,lang),label);
    for (const patch of [{amountPaid:"0",balance:"4000"},{amountPaid:"1500",balance:"2500"},{amountPaid:"200",balance:"0"},{balance:null}]){
      const open={...sale,...patch};
      assert.equal(saleDocumentTitle(open,lang),lang==="fr"?"Facture":"Invoice");
    }
    assert.ok(receiptMessage({...data,order:{...order,saleId:null}},lang).includes(lang==="fr"?"Bon de commande":"Order ticket"));
  }
});
test("five approved designs preserve totals, discount, QR, escaped products and reference for every paper size",()=>{
  assert.equal(new Set(receiptStyles).size,5);
  assert.equal(receiptStyle("unknown"),undefined);
  for(const receiptFormat of ["58mm","80mm","88mm","A4"]){
    const outputs=new Set();
    for(const key of receiptStyles){
      const html=renderReceiptHTML({items,sale,businessProfile:{receiptStyle:key,receiptFormat}},{lang:"en"});
      outputs.add(html.match(/<style>([\s\S]+)<\/style>/)[1]);
      assert.ok(html.includes('data-style="'+key+'"'));
      for(const text of ["Cable &amp; ties","Receipt INV-2612-1234","Receipt reference","XOF 4000.00","XOF 500.00","Paid in full","receipt-qr"])assert.ok(html.includes(text));
    }
    assert.equal(outputs.size,5);
  }
});
