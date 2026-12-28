import {useEffect,useState} from "react";
import { CheckCircle2, Eye, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ReceiptActions } from "@/components/share-receipt";
import { formatGMD as money } from "@/components/currency-display";
import { language } from "@/lib/language";
import {saleDocumentTitle} from "@shared/receipt-content";
import "./transaction-result.css";

type Result={id:number;change?:string;replayed?:boolean} & (
 {orderNumber:string;totalAmount:string}|{invoiceNumber:string;total:string;amountPaid:string;balance:string}
);
const tr=(f:string,e:string)=>language==="fr"?f:e;
export function TransactionResult({doc,view,dismiss,updated=false}:{
  doc:Result;view:()=>void;dismiss:()=>void;updated?:boolean;
}){
  const order="orderNumber" in doc;
  const kind=order?"orders":"sales";
  const title=doc.replayed?tr("Déjà enregistré · Aucun doublon","Already recorded · No duplicate"):
    order?(updated?tr("Commande modifiée","Order updated"):tr("Commande enregistrée","Order saved")):
      (updated?tr("Vente modifiée","Sale updated"):tr("Vente enregistrée","Sale recorded"));
  const ref=order?doc.orderNumber:saleDocumentTitle(doc,language)+" · "+doc.invoiceNumber;
  return <section className="result-card" data-testid="transaction-result">
    <div className="result-summary" role="status">
      <CheckCircle2 aria-hidden size={24}/>
      <div><strong>{title}</strong><small>{ref}</small></div>
      <div><strong>{money(order?doc.totalAmount:doc.total)}</strong>
        {doc.change&&Number(doc.change)>0?<small>{tr("Monnaie","Change")} · {money(doc.change)}</small>:
          !order&&<small>{Number(doc.balance)>0?tr("Solde","Due")+" · "+money(doc.balance):tr("Payé","Paid")}</small>}
      </div>
    </div>
    <div className="result-actions">
      <Button variant="outline" onClick={view}><Eye/>{tr("Voir","View")}</Button>
      <ReceiptActions target={{kind,id:doc.id}}/>
      <Button variant={updated?"outline":"default"} onClick={dismiss} aria-label={updated?tr("Fermer","Close"):undefined}>
        {updated?<X/>:<><Plus/>{order?tr("Nouvelle commande","New order"):tr("Nouvelle vente","New sale")}</>}
      </Button>
    </div>
  </section>;
}

export function UpdatedDocument({kind,rows,open}:{kind:"sales"|"orders";rows:Result[];open:(kind:"sales"|"orders",id:number)=>void}){
  const [id,setId]=useState<number|undefined>(()=>history.state?.editedKind===kind?history.state.editedId:undefined);
  useEffect(()=>{
    if(!id)return;
    const {editedId,editedKind,...rest}=history.state??{};
    history.replaceState(rest,"");
    const clear=()=>setId(undefined);
    window.addEventListener("active-shop-changed",clear);
    return ()=>window.removeEventListener("active-shop-changed",clear);
  },[id]);
  const doc=rows.find(r=>r.id===id);
  return doc?<TransactionResult updated doc={doc} view={()=>open(kind,doc.id)} dismiss={()=>setId(undefined)}/>:null;
}
