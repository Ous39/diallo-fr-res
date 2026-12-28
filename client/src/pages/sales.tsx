import {UpdatedDocument} from "@/components/transaction-result";
import {useWindows} from "@/components/corrections";
import { saleDocumentTitle } from "@shared/receipt-content";
import {useMemo} from "react";
import {useQuery} from "@tanstack/react-query";
import {useTransactionPopup} from "@/components/transaction-popup";
import {Link} from "wouter";
import {Pencil,Receipt,Wallet,CheckCircle2,ShoppingCart} from "lucide-react";
import {OrderCamera} from "@/components/order-camera";
import {BackDeskModuleTools} from "@/components/backdesk-module-tools";
import {ReceiptActions} from "@/components/share-receipt";
import {TransactionList,RowDate,fr,tr,normalize,withinPeriod,useListFilters} from "@/components/transaction-list";
import {formatGMD} from "@/components/currency-display";
import {useActionAccess} from "@/lib/action-permissions";
import {useAuth} from "@/lib/auth-context";
import {scaled} from "@shared/guest-order";
import type {Sale} from "@shared/schema";

type Row=Sale & {linked?:boolean;customerName:string;actualCustomerName?:string;customerType:string;customerEmail?:string;customerPhone?:string};
const statuses={
  all:tr("Tous les statuts","All statuses"),
  outstanding:tr("Solde dû","Outstanding"),
  paid:tr("Payée","Paid"),partial:tr("Partielle","Partial"),pending:tr("Impayée","Unpaid"),overdue:tr("En retard","Overdue")
};
const tones={paid:"green",partial:"violet",pending:"amber",overdue:"red"};
function customerLabel(sale:Row){
  const name=sale.walkInLabel || sale.customerName;
  return !name || /^(Walk-in(Retail|Wholesale)Sale\s*-|Client comptoir$|Walk-in customer$)/i.test(name)
    ? tr("Client comptoir","Walk-in customer") : name;
}
function sum(rows:Row[],key:"total"|"amountPaid"|"balance"){
  let value=0n;
  for(const sale of rows){
    try{value+=scaled(sale[key]);}catch{return "—";}
  }
  return formatGMD(Number(value)/100);
}

export default function SalesPage(){
  const within=useWindows();
  const popup=useTransactionPopup();
  const {user,isAdmin}=useAuth();
  const canCreate=useActionAccess("sales.create").canAccess;
  const canEdit=useActionAccess("sales.edit").canAccess;
  const f=useListFilters("all");
  const {data:sales=[],isLoading,isError,refetch,isFetching}=useQuery<Row[]>({queryKey:["/api/sales"]});
  const query=normalize(f.query.replace(/^\s*DIALLO-INVOICE:/i,""));
  const rows=useMemo(()=>sales.filter(s=>{
    if(f.status==="outstanding"? Number(s.balance)<=0 : f.status!=="all" && s.paymentStatus!==f.status)return false;
    if(!withinPeriod(s.createdAt,f.period,f.today))return false;
    if(!query)return true;
    const fields=[s.invoiceNumber,customerLabel(s),s.customerName,s.actualCustomerName,s.customerPhone,s.customerEmail];
    if(normalize(fields.join(" ")).includes(query))return true;
    const digits=query.replace(/[^0-9]/g,"");
    return digits.length>2 && /^[+0-9(). -]+$/.test(query) && !!s.customerPhone?.replace(/\D/g,"").includes(digits);
  }),[sales,query,f.status,f.period,f.today]);

  const metrics=useMemo(()=>{
    const personal=rows.filter(s=>s.createdBy===user?.id);
    const totals=isAdmin?rows:personal;
    return [
      {label:tr("Documents","Documents"),value:rows.length,Icon:Receipt,tone:"blue"},
      {label:isAdmin?tr("Ventes","Total sales"):tr("Mes ventes","My sales"),value:sum(totals,"total"),Icon:ShoppingCart,tone:"violet"},
      {label:isAdmin?tr("Encaissé","Collected"):tr("Encaissé sur mes ventes","Paid on my sales"),value:sum(totals,"amountPaid"),Icon:CheckCircle2,tone:"green"},
      {label:isAdmin?tr("Solde dû","Outstanding"):tr("Mes soldes dus","Due on my sales"),value:sum(totals,"balance"),Icon:Wallet,tone:"amber"}
    ];
  },[isAdmin,rows,user?.id]);
  function locate(code:string,scanned=false){
    const key=normalize(code);
    if(!key)return;
    const found=sales.find(s=>normalize(s.invoiceNumber)===key);
    if(found)popup.open("sales",found.id);
    else if(scanned){f.clear();f.search(code);}
    else if(rows.length===1)popup.open("sales",rows[0].id);
  }
  function renderRow(s:Row){
    const edit=tr("Modifier la vente","Edit sale");
    return <article key={s.id} className="tx-row">
      <a {...popup.link("sales",s.id)} className="tx-body">
        <span className="tx-identity">
          <strong>{customerLabel(s)}</strong>
          <span className="tx-ref">{saleDocumentTitle(s,fr?"fr":"en")} · {s.invoiceNumber}</span>
          {s.customerPhone && !/^0+$/.test(s.customerPhone.replace(/\D/g,"")) && <small>{s.customerPhone}</small>}
        </span>
        <RowDate date={s.createdAt}/>
        <span className="tx-state" data-tone={tones[s.paymentStatus]}>{statuses[s.paymentStatus]}</span>
        <span className="tx-amount">
          <strong>{formatGMD(s.total)}</strong>
          {Number(s.balance)>0 && <>
            {Number(s.amountPaid)>0&&<small>{tr("Payé","Paid")} · {formatGMD(s.amountPaid)}</small>}
            <small className="tx-due">{tr("Solde","Due")} · {formatGMD(s.balance)}</small>
          </>}
        </span>
      </a>
      <div className="tx-actions">
        {canEdit && !s.linked && within("saleEdit",s.createdAt) && <Link className="tx-edit" title={edit} aria-label={edit} data-testid={"button-edit-sale-"+s.id} href={"/sales/"+s.id+"/edit"}><Pencil size={16}/></Link>}
        <ReceiptActions compact target={{kind:"sales",id:s.id}}/>
      </div>
    </article>;
  }
  return <>
    <UpdatedDocument kind="sales" rows={sales} open={popup.open}/>
    <TransactionList kind="sales" title={tr("Ventes","Sales")} subtitle={tr("Les totaux suivent les filtres sélectionnés.","Totals reflect the current filters.")}
      canCreate={canCreate} createLabel={tr("Nouvelle vente","New sale")} metrics={metrics}
      filters={f} statuses={statuses} placeholder={tr("Client, référence, tél.","Name, reference, phone")}
      scan={f.camera?<OrderCamera fr={fr} invoice onClose={()=>f.setCamera(false)} onCode={code=>{f.setCamera(false);locate(code,true);}}/>:null}
      onSubmit={()=>locate(query)} isLoading={isLoading} isError={isError} refresh={()=>refetch()} refreshing={isFetching}
      headings={[tr("Client et document","Customer & document"),tr("Date","Date"),tr("Paiement","Payment"),"Total","Actions"]}
      rows={rows} renderRow={renderRow}/>
    {popup.dialog}
    <BackDeskModuleTools moduleKey="sales" moduleLabel={tr("Ventes","Sales")} tables={["sales","sale_items"]}/>
  </>;
}
