import { t } from "@/lib/language";
import "./payments.css";
import { useState, useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CreditCard, Wallet, Users, FileText, Search, RefreshCw, Plus, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog,DialogContent,DialogTitle,DialogDescription } from "@/components/ui/dialog";
import { BackDeskModuleTools } from "@/components/backdesk-module-tools";
import { ReceiptActions } from "@/components/share-receipt";
import { useTransactionPopup } from "@/components/transaction-popup";
import { useNavigation } from "@/components/app-sidebar";
import { tr,fr,normalize,withinPeriod,RowDate, useListFilters, type Metric } from "@/components/transaction-list";
import { apiRequest } from "@/lib/queryClient";
import { useActionAccess } from "@/lib/action-permissions";
import { formatGMD as money } from "@/components/currency-display";
import { scaled,fixed } from "@shared/guest-order";
import type { Payment, Sale, Customer } from "@shared/schema";

type Entry=Payment & {invoiceNumber:string;customerName:string};
type Invoice=Sale & {customerName:string};
const methods:Record<string,string>={cash:tr("Espèces","Cash"),mobile_money:"Wave / Orange Money",bank_transfer:tr("Virement","Bank transfer"),cheque:tr("Chèque","Cheque")};
const field="min-w-0 max-w-full h-11 px-3 bg-background border rounded-lg text-sm";
const sum=(values:string[])=>money(fixed(values.reduce((total,value)=>total+scaled(value),0n)));
const control="flex flex-col gap-1 text-sm font-medium min-w-0";
function PaymentForm({invoices,initial,close,done}:{invoices:Invoice[];initial?:Invoice;close:()=>void;done:(sale:Sale,amount:string)=>void}){
  const [invoice,select]=useState(initial);
  const [amount,setAmount]=useState("");
  const [method,setMethod]=useState("cash");
  const [reference,setReference]=useState("");
  const [verified,setVerified]=useState(false);
  const [notes,setNotes]=useState("");
  const cache=useQueryClient();
  const balance=scaled(invoice?.balance??"0");
  const number=amount.trim().replace(",",".");
  const cents=/^\d{1,8}(?:\.\d{1,2})?$/.test(number)?scaled(number):0n;
  const changed=!!invoice && invoices.find(i=>i.id===invoice.id)?.balance!==invoice.balance;
  const valid=!!invoice&&!changed&&cents>0n&&cents<=balance&&(method==="cash"||!!reference.trim()&&verified);
  const record=useMutation({
    mutationFn:async()=>{
      if(!invoice||!valid)throw Error(tr("Vérifiez le montant","Check the payment amount"));
      const result=await apiRequest("POST","/api/payments",{saleId:invoice.id,expectedBalance:invoice.balance,
        amount:fixed(cents),paymentMethod:method,referenceNumber:reference.trim()||undefined,notes:notes.trim()||undefined});
      return await result.json() as {sale:Sale;payment:Payment};
    },
    onSuccess:result=>{done(result.sale,result.payment.amount);void cache.invalidateQueries();},
    onError:()=>{void cache.invalidateQueries({queryKey:["/api/sales","unpaid"]});}
  });
  return <Dialog open onOpenChange={next=>{if(!next&&!record.isPending)close()}}>
    <DialogContent className="grid-cols-1">
      <DialogTitle>{tr("Encaisser un paiement","Record payment")}</DialogTitle>
      <DialogDescription>{tr("Sélectionnez la facture et vérifiez le montant reçu.","Select the invoice and verify the amount received.")}</DialogDescription>
      <form className="min-w-0" onSubmit={e=>{e.preventDefault();if(valid&&!record.isPending)record.mutate()}}>
        <fieldset disabled={record.isPending} className="min-w-0 space-y-3">
          <label className={control}>{tr("Facture","Invoice")}
            <select data-testid="select-sale" className={field+" truncate pr-6"} required value={invoice?.id??""} onChange={e=>{
              select(invoices.find(i=>i.id===Number(e.target.value)));setAmount("");setReference("");setVerified(false);setNotes("");record.reset();
            }}>
              <option value="">{tr("Choisir une facture","Choose an invoice")}</option>
              {invoices.map(i=><option key={i.id} value={i.id}>{i.invoiceNumber} · {i.customerName}</option>)}
            </select>
          </label>
          {invoice&&<div className="rounded-xl bg-muted p-3 flex flex-wrap gap-2 items-center justify-between">
            <div><div className="text-xs">{tr("Reste à payer","Balance due")}</div><b className="text-xl">{money(invoice.balance)}</b></div>
            <Button variant="outline" type="button" onClick={()=>{setAmount(invoice.balance);setVerified(false)}}>{tr("Solde exact","Full balance")}</Button>
          </div>}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={control}>{tr("Montant reçu","Amount received")} (FCFA)
              <input className={field} inputMode="decimal" placeholder="0" data-testid="input-amount" value={amount} required onChange={e=>{setAmount(e.target.value);setVerified(false)}}/>
            </label>
            <label className={control}>{tr("Mode de paiement","Payment method")}
              <select className={field} data-testid="select-method" value={method} onChange={e=>{setMethod(e.target.value);setReference("");setVerified(false)}}>
                {Object.entries(methods).map(([id,name])=><option key={id} value={id}>{name}</option>)}
              </select>
            </label>
          </div>
          <label className={control}>{tr("Référence","Reference")}{method!=="cash"?" *":""}
            <input className={field} maxLength={100} data-testid="input-reference" value={reference} required={method!=="cash"} onChange={e=>{setReference(e.target.value);setVerified(false)}}/>
          </label>
          {method!=="cash"&&<label className="flex gap-2 text-sm items-center"><input type="checkbox" checked={verified} onChange={e=>setVerified(e.target.checked)}/>{tr("J’ai vérifié la réception du paiement.","I verified receipt of this payment.")}</label>}
          <label className={control}>{t("Notes")}<input className={field} data-testid="input-notes" maxLength={500} value={notes} onChange={e=>setNotes(e.target.value)}/></label>
          {changed?<p role="alert" className="text-destructive">{tr("Solde modifié. Rouvrez la facture.","Balance changed. Reopen this invoice.")}</p>:
            invoice&&amount&&(cents<=0n||cents>balance?<p role="alert" className="text-sm text-destructive">{tr("Le montant doit être positif et ne pas dépasser le solde.","Enter a positive amount up to the balance due.")}</p>:
            <div className="flex flex-wrap justify-between gap-1 font-semibold" role="status"><span>{tr("Solde après paiement","Remaining balance")}</span>{money(fixed(balance-cents))}</div>)}
          {record.error&&<p role="alert" className="text-destructive text-sm">{record.error.message}</p>}
          <div className="flex flex-wrap gap-2 justify-end">
            <Button variant="outline" type="button" onClick={close}>{tr("Annuler","Cancel")}</Button>
            <Button type="submit" data-testid="button-submit-payment" disabled={!valid||record.isPending}>
              {record.isPending?tr("En cours…","Recording…"):tr("Confirmer","Confirm payment")}
            </Button>
          </div>
        </fieldset>
      </form>
    </DialogContent>
  </Dialog>;
}

export default function PaymentsPage(){
  const canPay=useActionAccess("payments.create").canAccess;
  const {sections}=useNavigation();
  const viewSales=sections.some(s=>s.items.some(i=>i.url==="/sales"));
  const popup=useTransactionPopup();
  const f=useListFilters("all");
  const [due,setDue]=useState(false);
  const [dialog,setDialog]=useState<{initial?:Invoice}>();
  const [saved,setSaved]=useState<{sale:Sale;amount:string}>();
  useEffect(()=>{
    const reset=()=>{setDialog(undefined);setSaved(undefined)};
    window.addEventListener("active-shop-changed",reset);
    return ()=>window.removeEventListener("active-shop-changed",reset);
  },[]);
  const history=useQuery<Entry[]>({queryKey:["/api/payments"]});
  const unpaid=useQuery<Invoice[]>({queryKey:["/api/sales","unpaid"],staleTime:0});
  const customers=useQuery<Customer[]>({queryKey:["/api/customers"]});
  const phone=new Map((customers.data??[]).map(c=>[c.id,c.phone]));
  const invoices=unpaid.data??[];
  const payments=history.data??[];
  const search=normalize(f.query);
  const matches=(row:Entry|Invoice,text:string)=>{
    const contact=phone.get(row.customerId)??"";
    return withinPeriod(row.createdAt,f.period,f.today)&&normalize([row.customerName,contact,contact.replace(/\D/g,""),row.invoiceNumber,text].join(" ")).includes(search);
  };
  const collected=payments.filter(p=>(f.status==="all"||p.paymentMethod===f.status)&&matches(p,[p.referenceNumber,methods[p.paymentMethod],p.notes].join(" ")));
  const outstanding=invoices.filter(i=>matches(i,""));
  const rows=due?outstanding:collected;
  const pages=Math.max(1,Math.ceil(rows.length/f.size)),page=Math.min(f.page,pages),start=(page-1)*f.size;
  const refresh=()=>{void history.refetch();void unpaid.refetch();void customers.refetch()};
  const metrics:Metric[]=[
    {Icon:CreditCard,label:tr("Paiements","Payments"),tone:"blue",value:history.data?payments.length:"—"},
    {Icon:CheckCircle2,label:tr("Encaissé","Collected"),tone:"green",value:history.data?sum(payments.map(p=>p.amount)):"—"},
    {Icon:Wallet,label:tr("Solde des factures","Invoice balances"),tone:"amber",value:unpaid.data?sum(invoices.map(i=>i.balance)):"—"},
    {Icon:Users,label:tr("Clients débiteurs","Customers owing"),tone:"violet",value:unpaid.data?new Set(invoices.map(i=>i.customerId)).size:"—"}
  ];
  const current=due?unpaid:history;
  return <section className="tx-list tx-payments">
    <header className="tx-heading">
      <div><h1>{tr("Paiements","Payments")}</h1><p>{tr("Paiements et soldes des factures · Toutes les dates","Invoice payments and balances · All dates")}</p></div>
      {canPay&&<Button className="tx-create" disabled={!invoices.length||unpaid.isError} data-testid="button-record-payment" onClick={()=>setDialog({})}><Plus/>{tr("Encaisser","Record payment")}</Button>}
    </header>
    <div className="tx-metrics">
      {metrics.map(({Icon,label,tone,value},i)=><button key={label} className="tx-metric" data-tone={tone} onClick={()=>{setDue(i>1);f.clear()}}>
        <span className="tx-icon"><Icon size={19}/></span><span className="tx-stat"><span>{label}</span><strong>{value}</strong></span>
      </button>)}
    </div>
    {saved&&<div role="status" className="mb-4 p-4 bg-card border border-emerald-500 rounded-xl flex flex-wrap items-center gap-3">
      <CheckCircle2 className="text-emerald-600"/><div className="flex-1 min-w-40"><b>{tr("Paiement enregistré","Payment recorded")} · {money(saved.amount)}</b>
        <p>{saved.sale.invoiceNumber} · {tr("Solde","Balance")} {money(saved.sale.balance)}</p></div>
      {viewSales&&<ReceiptActions target={{kind:"sales",id:saved.sale.id}}/>}
    </div>}
    <div className="tx-panel">
      <div className="payment-tools p-3 sm:p-4 flex flex-wrap gap-2 items-center border-b">
        <div className="flex gap-1 bg-muted p-1 rounded-xl w-full sm:w-auto">
          {[false,true].map(value=><Button key={String(value)} variant={due===value?"default":"ghost"} aria-pressed={due===value} className="flex-1 px-2 text-xs sm:text-sm"
            data-testid={value?"tab-outstanding":"tab-payments"} onClick={()=>{setDue(value);f.clear()}}>
            <span>{value?tr("Impayés","Outstanding"):tr("Historique","History")}</span>
            <strong className="payment-mobile-stat">{metrics[value?2:1].value}</strong>
            <span className="payment-mobile-stat text-xs font-normal">{value?tr("Clients débiteurs","Customers owing"):tr("Paiements","Payments")} · {metrics[value?3:0].value}</span>
          </Button>)}
        </div>
        <label className="flex gap-2 items-center border rounded-lg px-3 h-11 flex-1 min-w-44 bg-background">
          <Search size={17}/><input type="search" className="bg-transparent min-w-0 flex-1" data-testid="input-search-payments" value={f.query}
            placeholder={tr("Client, téléphone, référence","Customer, phone, reference")} onChange={e=>f.search(e.target.value)}/>
        </label>
        <select className={field+" flex-1 sm:flex-none"} value={f.period} onChange={e=>f.date(e.target.value)} aria-label={tr("Dates","Dates")}>
          <option value="all">{tr("Toutes dates","All dates")}</option><option value="today">{tr("Aujourd’hui","Today")}</option>
          <option value="week">{tr("7 jours","7 days")}</option><option value="month">{tr("Ce mois","This month")}</option>
        </select>
        {!due&&<select aria-label={tr("Mode de paiement","Payment method")} className={field+" flex-1 sm:flex-none"} value={f.status} onChange={e=>f.filter(e.target.value)}>
          <option value="all">{tr("Tous modes","All methods")}</option>
          {Object.entries(methods).map(([id,name])=><option key={id} value={id}>{name}</option>)}
        </select>}
        <Button className="h-11" size="icon" variant="outline" onClick={refresh} aria-label={tr("Actualiser","Refresh")}><RefreshCw size={16}/></Button>
      </div>
      {current.isLoading?<p className="p-6">{tr("Chargement…","Loading…")}</p>:current.isError?
        <div className="p-6" role="alert">{tr("Données indisponibles","Data unavailable")} <Button onClick={refresh}>{tr("Réessayer","Retry")}</Button></div>:
        !rows.length?<p className="p-10 text-center text-muted-foreground">{tr("Aucun résultat","No matching records")}</p>:<>
          <div className="payment-sum flex flex-wrap justify-between gap-2 px-4 py-3 bg-muted/60 text-sm">
            <span>{rows.length} {due?rows.length===1?tr("facture","invoice"):tr("factures","invoices"):rows.length===1?tr("paiement","payment"):tr("paiements","payments")}</span>
            <strong>{due?tr("Solde","Balance"):tr("Encaissé","Collected")} · {sum(rows.map(r=>"amount" in r?r.amount:r.balance))}</strong>
          </div>
          <div className="tx-records divide-y" key={due?"outstanding":"payments"} ref={f.records} tabIndex={0} role="region"
            aria-label={due?tr("Impayés","Outstanding invoices"):tr("Paiements","Payments")}>
            {rows.slice(start,start+f.size).map(row=>{
              const payment="amount" in row;
              const id=payment?row.saleId:row.id;
              return <article key={(payment?"p":"s")+row.id} className="flex items-center flex-wrap px-4 py-3 gap-x-3 gap-y-2 hover:bg-muted/40 [overflow-wrap:anywhere]">
                <button className="flex-1 basis-64 text-left grid gap-2 md:grid-cols-3 items-center min-w-0" disabled={!viewSales} aria-haspopup="dialog"
                  onClick={()=>popup.open("sales",id)}>
                  <span className="min-w-0"><strong className="block">{row.customerName}</strong>
                    <span className="text-xs text-brand flex items-center gap-1"><FileText size={13}/>{row.invoiceNumber}</span>
                  </span>
                  <span className="min-w-0">
                    <span className="text-sm block font-medium">{payment?methods[row.paymentMethod]??row.paymentMethod:phone.get(row.customerId)}</span>
                    {payment&&row.referenceNumber&&<span className="text-xs text-muted-foreground">{row.referenceNumber}</span>}
                    <RowDate date={row.createdAt}/>
                  </span>
                  <strong className={"md:text-right tabular-nums text-base "+(payment?"text-brand":"text-amber-700 dark:text-amber-400")}>
                    {money(payment?row.amount:row.balance)}
                  </strong>
                </button>
                <div className="flex gap-1 items-center ml-auto justify-end md:min-w-24">
                  {payment?viewSales&&<ReceiptActions compact target={{kind:"sales",id}}/>:
                    canPay&&<Button variant="outline" onClick={()=>setDialog({initial:row})} data-testid={"button-pay-"+id}>{tr("Encaisser","Collect")}</Button>}
                </div>
              </article>;
            })}
          </div>
          <div className="tx-pagination">
            <span>{start+1}–{Math.min(start+f.size,rows.length)} / {rows.length}</span>
            <select value={f.size} onChange={e=>f.limit(Number(e.target.value))} aria-label={tr("Lignes","Rows")}>
              {[10,20,50,100].map(n=><option key={n} value={n}>{n} / page</option>)}
            </select>
            <button disabled={page<=1} aria-label={tr("Précédent","Previous")} onClick={()=>f.setPage(page-1)}><ChevronLeft/></button>
            <button disabled={page>=pages} aria-label={tr("Suivant","Next")} onClick={()=>f.setPage(page+1)}><ChevronRight/></button>
          </div>
        </>}
    </div>
    <BackDeskModuleTools moduleKey="payments" moduleLabel={tr("Paiements","Payments")} tables={["payments","manual_debt_payments","supplier_payments"]}/>
    {popup.dialog}
    {dialog&&canPay&&<PaymentForm invoices={invoices} initial={dialog.initial} close={()=>setDialog(undefined)} done={(sale,amount)=>{
      setDialog(undefined);setSaved({sale,amount});f.clear();setDue(false);window.scrollTo(0,0);
    }}/>}
  </section>;
}
