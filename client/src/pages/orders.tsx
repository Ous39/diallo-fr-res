import {UpdatedDocument} from "@/components/transaction-result";
import {useMemo,useRef,useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {useTransactionPopup} from "@/components/transaction-popup";
import {ArrowRight,ClipboardList,Wallet,PackageCheck,Coins} from "lucide-react";
import {OrderCamera} from "@/components/order-camera";
import {formatGMD} from "@/components/currency-display";
import {TransactionList,RowDate,fr,tr,normalize,withinPeriod,useListFilters} from "@/components/transaction-list";
import {apiRequest} from "@/lib/queryClient";
import {useActionAccess} from "@/lib/action-permissions";
import type {Order} from "@shared/schema";

type Row=Order & {customerName:string;itemCount:number;amountPaid:string|null;balance:string|null};
const stages={
  new:{label:tr("À vérifier","To review"), action:tr("Vérifier","Review"),Icon:ClipboardList,tone:"blue"},
  confirmed:{label:tr("À encaisser","Awaiting payment"),action:tr("Encaisser","Take payment"),Icon:Wallet,tone:"violet"},
  balance:{label:tr("Solde dû","Balance due"),action:tr("Encaisser le solde","Collect balance"),Icon:Coins,tone:"amber"},
  pickup:{label:tr("À retirer","Ready for pickup"),action:tr("Remettre","Hand over"),Icon:PackageCheck,tone:"green"}
};
const statuses:Record<string,string>={
  active:tr("En cours","Active orders"),all:tr("Toutes","All orders"),
  ...Object.fromEntries(Object.entries(stages).map(([key,v])=>[key,v.label])),
  done:tr("Terminées","Completed"),cancelled:tr("Annulées","Cancelled")
};
function stage(row:Row){
  if(row.saleId && row.balance==null)return "new";
  if(row.status==="cancelled")return "cancelled";
  if(row.saleId && row.balance!=null && Number(row.balance)>0)return "balance";
  if(row.status==="completed" || (row.saleId && row.status==="delivered"))return "done";
  if(row.saleId && row.status==="processing" && row.balance!=null && Number(row.balance)===0)return "pickup";
  if(!row.saleId && row.status!=="pending")return "confirmed";
  return "new";
}
export default function OrdersPage(){
  const popup=useTransactionPopup();
  const canCreate=useActionAccess("orders.create").canAccess;
  const canPay=useActionAccess("payments.create").canAccess;
  const canConvert=useActionAccess("orders.convert").canAccess;
  const canSell=useActionAccess("sales.create").canAccess;
  const canEdit=useActionAccess("orders.edit").canAccess;
  const f=useListFilters("active");
  const [failure,setFailure]=useState({query:"",message:""});
  const [scanning,setScanning]=useState(false);
  const lock=useRef(false);
  const {data:orders=[],isLoading,isError,refetch,isFetching}=useQuery<Row[]>({queryKey:["/api/orders"],refetchInterval:5000});
  const query=normalize(f.query.replace(/^\s*DIALLO-ORDER:/i,""));
  const matches=useMemo(()=>orders.filter(o=>withinPeriod(o.createdAt,f.period,f.today)
    && normalize(o.orderNumber+" "+o.customerName).includes(query)),[orders,query,f.period,f.today]);
  const active=matches.filter(o=>stage(o) in stages);
  const rows=f.status==="all"?matches:f.status==="active"?active:matches.filter(o=>stage(o)===f.status);
  const metrics=(Object.keys(stages) as Array<keyof typeof stages>).map(key=>({
    ...stages[key],value:active.filter(o=>stage(o)===key).length,active:f.status===key,
    onClick:()=>f.filter(f.status===key?"active":key)
  }));
  async function lookup(code:string){
    if(lock.current||!code.trim())return;
    lock.current=true;
    setScanning(true);
    setFailure({query:"",message:""});
    try{
      const result=await(await apiRequest("POST","/api/orders/scan",{code:code.trim()})).json();
      popup.open("orders",result.id);
    }catch{
      setFailure({query:f.query,message:tr("Commande introuvable. Vérifiez le code et la boutique.","Order unavailable. Check the code and branch.")});
    }finally{lock.current=false;setScanning(false);}
  }
  function submit(){
    if(!query)return;
    const exact=orders.find(o=>normalize(o.orderNumber)===query);
    if(exact)popup.open("orders",exact.id);
    else if(/^(ORD|QR)-/i.test(query))void lookup(f.query);
    else if(rows.length===1)popup.open("orders",rows[0].id);
  }
  function renderRow(o:Row){
    const st=stage(o);
    const current=st==="cancelled"||st==="done"?null:stages[st];
    const actionAllowed=st==="new"||st==="confirmed"&&canPay&&canConvert&&canSell||st==="balance"&&canPay||st==="pickup"&&canEdit;
    return <article key={o.id} className="tx-row">
      <a {...popup.link("orders",o.id)} className="tx-body">
        <span className="tx-identity">
          <strong>{o.customerName||tr("Client","Customer")}</strong>
          <span className="tx-ref">{o.orderNumber}</span>
          <small className="tx-count">{o.itemCount} {Number(o.itemCount)===1?tr("article","item"):tr("articles","items")}</small>
        </span>
        <RowDate date={o.createdAt} scheduled={o.scheduledDate}/>
        <span className="tx-state" data-tone={current?.tone||"neutral"}>
          {st==="done"?tr("Terminée","Completed"):st==="cancelled"?tr("Annulée","Cancelled"):statuses[st]}
        </span>
        <span className="tx-amount">
          <strong>{formatGMD(o.totalAmount)}</strong>
          {o.saleId && o.amountPaid!=null && <small>{tr("Payé","Paid")} · {formatGMD(o.amountPaid)}</small>}
          {st==="balance" && <small className="tx-due">{tr("Solde","Due")} · {formatGMD(o.balance!)}</small>}
        </span>
        <span className="tx-next">{actionAllowed&&current?current.action:tr("Voir","View")}<ArrowRight size={15}/></span>
      </a>
    </article>;
  }
  const error=failure.query===f.query?failure.message:"";
  return <>
    <UpdatedDocument kind="orders" rows={orders} open={popup.open}/>
    <TransactionList kind="orders" title={tr("Commandes","Orders")}
    subtitle={tr("Sélectionnez une étape pour filtrer les commandes.","Select a stage to filter orders.")}
    canCreate={canCreate} createLabel={tr("Nouvelle commande","New order")}
    metrics={metrics} filters={f} statuses={statuses} placeholder={tr("Client ou réf.","Name or order #")}
    scanning={scanning} scan={f.camera?<OrderCamera fr={fr} onClose={()=>f.setCamera(false)}
      onCode={code=>{f.setCamera(false);void lookup(code);}}/>:error?<p role="alert" className="text-destructive">{error}</p>:null}
    onSubmit={submit} isLoading={isLoading} isError={isError} refresh={()=>refetch()} refreshing={isFetching}
    headings={[tr("Client et commande","Customer & order"),tr("Date","Date"),tr("Étape","Stage"),"Total",tr("Action","Action")]}
    rows={rows} renderRow={renderRow}/>
    {popup.dialog}
  </>;
}
