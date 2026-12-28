import {useState} from "react";
import {Check, FileText} from "lucide-react";
import {receiptStyles,receiptStyle,type ReceiptStyle,type BusinessProfile,type ReceiptData} from "@shared/receipt-content";
import {receiptMarkup} from "@shared/receipt-layout";

const designs = {
  classic: ["Classique","Classic","Centré, lignes pointillées","Centered, dashed rules","#24364a"],
  studio: ["Moderne","Modern","En-tête vert et total en évidence","Green header, bold total","#096658"],
  compact: ["Compact","Compact","Espacement réduit pour rouleaux","Shorter thermal slips","#30343b"],
  ledger: ["Tableau","Ledger","Articles numérotés et alignés","Numbered item rows","#254875"],
  heritage: ["Élégance","Heritage","Lettres à empattements, doubles filets","Serif type, double rules","#804d25"]
} as const;

function Thumbnail({style}:{style:ReceiptStyle}){
  const compact=style==="compact", left=style==="studio"||style==="ledger", heritage=style==="heritage";
  return <svg aria-hidden="true" viewBox="0 0 80 90" width="80" height="90" style={{color:designs[style][4]}}>
    <rect x="10" y="3" width="60" height={compact?68:83} rx="2" fill="white" stroke="#d1d9e4"/>
    <g fill="currentColor">
      {style==="studio"&&<rect x="10" y="3" width="60" height="4"/>}
      {heritage&&<path d="M15 7H65M15 9H65M15 78H65M15 80H65" stroke="currentColor"/>}
      <circle cx={left?20:40} cy={compact?9:16} r={compact?3:5}/>
      <rect x={left?29:23} y={compact?14:left?13:24} width="34" height="3"/>
      <rect x="29" y={compact?19:left?18:29} width="22" height="2" opacity=".5"/>
      {left&&<rect x="15" y="25" width="50" height="7" opacity=".2"/>}
      <path d={compact?"M15 24H65":"M15 35H65"} stroke="currentColor" strokeDasharray={style==="classic"?"2 2":undefined}/>
      {[0,1,2].map(i=><g key={i} transform={"translate(0 "+(compact?28+i*5:39+i*7)+")"}>
        {style==="ledger"&&<rect x="15" y="-2" width="50" height="6" opacity={i%2 ? .15 : .04}/>}
        <rect x="16" width={i===1?19:26} height="2" opacity=".55"/><rect x="52" width="12" height="2"/>
      </g>)}
      <rect x="15" y={compact?44:60} width="50" height={style==="studio"?8:1}/>
      <rect x="42" y={compact?48:64} width="22" height="3"/>
      <rect x="36" y={compact?56:70} width="8" height="8"/>
    </g>
  </svg>;
}

export function ReceiptDesigner({values,fr,onChange}:{values:Record<string,string>;fr:boolean;onChange:(key:ReceiptStyle)=>void}){
  const [paid,setPaid]=useState(true);
  const style=receiptStyle(values.receipt_style)??"classic";
  const profile:BusinessProfile={
    receiptStyle:style,receiptFormat:values.receipt_format as BusinessProfile["receiptFormat"],
    logoUrl:values.business_logo||"/logo.png",name:values.business_name,tagline:values.business_tagline,
    address:values.business_address,phone:values.business_phone,phoneSecondary:values.business_phone_secondary,
    email:values.business_email,legalRegistration:values.business_legal_registration,
    footerLine1:values.receipt_footer_line1,footerLine2:values.receipt_footer_line2
  };
  const data:ReceiptData={
    businessProfile:profile,customer:null,
    sale:{invoiceNumber:"DEMO-001",createdAt:new Date("2026-12-27T10:30:00Z"),walkInLabel:null,
      subtotal:"4500",discount:"0",total:"4500",amountPaid:paid?"4500":"2000",balance:paid?"0":"2500",paymentStatus:paid?"paid":"partial"},
    items:[{productName:fr?"Ampoule LED 12 W":"LED bulb 12 W",saleQuantity:"2",quantity:"2",salesMethodName:"piece",unitPrice:"1500",totalPrice:"3000"},
      {productName:fr?"Ruban isolant":"Electrical tape",saleQuantity:"1",quantity:"1",salesMethodName:"roll",unitPrice:"1500",totalPrice:"1500"}]
  };
  const preview=receiptMarkup(data,{lang:fr?"fr":"en"});
  const title=fr?"Aperçu du document":"Document preview";
  return <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(280px,40%)]">
    <fieldset className="min-w-0">
      <legend className="font-semibold">{fr?"Modèle d’impression":"Receipt design"}</legend>
      <p className="mt-1 mb-3 text-sm text-muted-foreground">{fr?"Le même modèle s’applique aux reçus, factures et bons de commande, sur papier, en PDF et en PNG.":"Applies to receipts, invoices and order tickets in print, PDF and PNG."}</p>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {receiptStyles.map(key=>{
          const d=designs[key],active=style===key;
          return <label key={key} className={"relative rounded-xl border p-2 min-w-0 cursor-pointer focus-within:ring-2 focus-within:ring-ring "+(active?"border-primary bg-primary/5 ring-1 ring-primary":"bg-card hover:border-primary/60")}>
            <input type="radio" className="sr-only" name="receipt-style" value={key} checked={active} onChange={()=>onChange(key)}/>
            <div className="flex justify-center bg-muted/70 rounded-lg py-1"><Thumbnail style={key}/></div>
            {active&&<Check size={20} className="absolute right-1 top-1 rounded-full p-1 bg-primary text-primary-foreground"/>}
            <span className="block text-sm font-semibold mt-2">{d[fr?0:1]}</span>
            <span className="block text-xs text-muted-foreground mt-1">{d[fr?2:3]}</span>
          </label>;
        })}
      </div>
    </fieldset>
    <section className="min-w-0 rounded-xl border bg-muted/50 p-3">
      <h3 className="flex gap-2 items-center text-sm font-semibold"><FileText size={16}/>{title} · {values.receipt_format}</h3>
      <div className="flex flex-wrap gap-1 my-2">
        {[true,false].map(full=><button key={String(full)} type="button" aria-pressed={paid===full} onClick={()=>setPaid(full)}
          className={"flex-1 text-sm rounded-lg px-2 min-h-10 "+(paid===full?"bg-primary text-primary-foreground":"border bg-card")}>
          {full?(fr?"Reçu":"Receipt"):(fr?"Facture":"Invoice")}</button>)}
      </div>
      <iframe sandbox="" title={title} srcDoc={preview} className="w-full bg-white rounded-lg border h-[390px]"/>
      <p className="mt-2 text-xs text-muted-foreground">{fr?"Exemple fictif · Faites défiler pour voir le bas du document.":"Sample data · Scroll to see the full document."}</p>
    </section>
  </div>;
}
