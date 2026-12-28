import { t } from "@/lib/language";
import { CancelDocument,useWindows } from "@/components/corrections";
import { saleDocumentTitle } from "@shared/receipt-content";
import { DocumentItems } from "@/components/document-items";
import { DocumentFrame } from "@/components/document-frame";
import { AlertDialog, AlertDialogTrigger, AlertDialogContent, AlertDialogTitle, AlertDialogDescription,
  AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from "@/components/ui/alert-dialog";
import { useState, useEffect, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useLocation, useParams } from 'wouter';
import { CheckCircle, CreditCard, Clock, Pencil } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ReceiptActions } from "@/components/share-receipt";
import { apiRequest, withBranchScope } from '@/lib/queryClient';
import { useActionAccess } from '@/lib/action-permissions';
import { language } from '@/lib/language';
import { formatGMD } from '@/components/currency-display';
import { checkoutAmounts, type OrderCheckoutMethod } from '@shared/order-checkout';
import type { Order, OrderItem } from '@shared/schema';
type Detail=Order & {invoiceNumber?:string;items:(OrderItem & {productName:string;productSku:string})[];customerName:string;customerPhone:string|null;amountPaid:string|null;balance:string|null};
export default function OrderDetailsPage({previewId,onCancelled}: {previewId?:number;onCancelled?:()=>void} = {}){
 const fr=language==='fr';const tr=(f:string,e:string)=>fr?f:e;
 const [,go]=useLocation();const within=useWindows();
 const params=useParams<{id:string}>();
 const id=previewId ?? params.id;
 const feedback=useRef<HTMLDivElement>(null);
 const checkout=useRef<HTMLDivElement>(null);
 const queryClient=useQueryClient();
 const canEdit=useActionAccess('orders.edit').canAccess,canConvert=useActionAccess('orders.convert').canAccess,canSale=useActionAccess('sales.create').canAccess,canPay=useActionAccess('payments.create').canAccess;
 const [tender,Tender]=useState(''),[method,Method]=useState<OrderCheckoutMethod>('cash'),[reference,Reference]=useState(''),[later,Later]=useState(false),[verified,Verified]=useState(false),[notice,Notice]=useState(''),[failure,Failure]=useState('');
 const {data:o,isLoading,error,refetch}=useQuery<Detail>({staleTime:0,queryKey:['/api/orders',Number(id),'details'],queryFn:async()=>{const r=await fetch(withBranchScope(`/api/orders/${id}/details`),{credentials:'include',cache:'no-store'});if(!r.ok)throw Error(tr('Commande introuvable','Order not found'));return r.json();}});
 const due=o?(o.saleId?o.balance||'0':o.totalAmount):'0';
 useEffect(()=>{Tender('');Reference('');Verified(false);Notice('');Failure('');Later(false);Method('cash');},[id]);
 useEffect(()=>{
   if (notice || failure) feedback.current?.scrollIntoView({block:"nearest"});
 },[notice,failure]);
 const amount=tender.trim();
 let preview:ReturnType<typeof checkoutAmounts>|null=null;try{if(amount)preview=checkoutAmounts(due,amount,method,!!(!o?.saleId&&later));}catch{}
 const mutate=useMutation({mutationKey:["order-action",Number(id)],mutationFn:async(action:'confirm'|'checkout'|'balance'|'pickup')=>{
  const endpoint=action==='confirm'?'status':action==='checkout'?'convert-to-sale':action==='balance'?'pay-balance':'pickup';
  const body=action==='confirm'?{status:'confirmed'}:action==='pickup'?{}:{tender:amount,method,pickupLater:later,expectedBalance:due,reference:reference.trim()};
  return (await apiRequest(action==='confirm'?'PATCH':'POST',`/api/orders/${id}/${endpoint}`,body)).json();
 },onMutate:()=>{Failure('');Notice('');},onSuccess:async(result,action)=>{await queryClient.invalidateQueries({predicate:q=>typeof q.queryKey[0]==='string'&&['/api/orders','/api/sales','/api/payments','/api/products','/api/inventory','/api/settlements','/api/dashboard','/api/reports','/api/debtors','/api/customers','/api/stock-movements'].some(prefix=>String(q.queryKey[0]).startsWith(prefix))});Tender('');Reference('');Verified(false);Notice(result.created===false?tr('Déjà enregistré. Aucun nouveau paiement.','Already recorded. No new payment.'):action==='confirm'?tr('Commande confirmée. Aucun paiement enregistré.','Order confirmed. No payment recorded.'):action==='pickup'?tr('Retrait terminé.','Collection completed.'):tr('Paiement enregistré. Monnaie à rendre : ','Payment recorded. Change due: ')+formatGMD(result.change||'0'));},onError:(e:Error)=>Failure(e.message)});
 if(isLoading)return <p>{tr('Chargement…','Loading…')}</p>;
 if(error||!o)return <Card><CardContent className="p-6 space-y-3"><p>{tr('Commande indisponible','Order unavailable')}</p><Button onClick={()=>refetch()}>{tr('Réessayer','Retry')}</Button>{!previewId&&<Button variant="outline" onClick={()=>go('/orders')}>{tr('Retour','Back')}</Button>}</CardContent></Card>;
 const needsReview=!!o.saleId && o.balance==null;
 const open=!o.saleId&&['pending','confirmed','processing','delivered'].includes(o.status), waiting=!!o.saleId&&o.status==='processing', paid=!!o.saleId&&o.balance!=null&&Number(o.balance)===0, canCheckout=open&&canConvert&&canSale&&canPay, canBalance=!!o.saleId&&o.balance!=null&&['processing','completed','delivered'].includes(o.status)&&!paid&&canPay;
 const status=needsReview?tr('À vérifier','Needs review'):o.status==='completed'?tr('Terminée','Completed'):waiting?paid?tr('Payée · à retirer','Paid · awaiting pickup'):tr('Acompte · solde dû','Deposit · balance due'):o.status==='confirmed'?tr('Confirmée','Confirmed'):o.status==='cancelled'?tr('Annulée','Cancelled'):tr('À traiter','To process');
 const notes=o.notes?.replace(/^QR guest order - (collection|delivery) - payment at cashier/,(_,mode)=>
   mode==='delivery'?tr("Livraison · règlement en caisse","Delivery · pay at cashier"):tr("Retrait en boutique","Store pickup"));
 return <DocumentFrame popup={previewId!=null} kind="orders" title={tr("Commande","Order")} number={o.orderNumber}
   issued={new Date(o.createdAt).toLocaleString(fr?"fr-SN":"en-GB",{timeZone:"Africa/Dakar",dateStyle:"medium",timeStyle:"short"})}
   actions={<>
     {!needsReview&&!mutate.isPending&&<ReceiptActions key={o.invoiceNumber || o.orderNumber} target={{kind:"orders",id:o.id}}/>}
     {open&&canEdit&&within("orderEdit",o.createdAt)&&<Button variant="outline" disabled={mutate.isPending} className="h-11 px-3" title={tr("Modifier","Edit")} aria-label={tr("Modifier","Edit")} onClick={()=>go("/orders/"+id+"/edit")}><Pencil/><span className="hidden sm:inline">{tr("Modifier","Edit")}</span></Button>}
   </>}>
 {notice&&<div ref={feedback} role="status" className="p-3 rounded-lg bg-green-50 text-green-900 border border-green-200">{notice}</div>}{failure&&<div ref={feedback} role="alert" className="p-3 rounded-lg bg-red-50 text-red-900 border border-red-200 break-words">{failure}</div>}
 <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(330px,380px)] lg:items-start">
  <article className="rounded-xl border bg-card overflow-hidden">
    <div className="flex flex-wrap items-start justify-between gap-3 p-4 sm:p-5">
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{tr("Client","Customer")}</p>
        <h2 className="text-lg font-semibold">{o.customerName}</h2>
        {o.customerPhone&&<a className="text-sm underline" href={`tel:${o.customerPhone}`}>{o.customerPhone}</a>}
        {o.deliveryAddress&&<p>{o.deliveryAddress}</p>}
        {o.scheduledDate&&<p className="text-sm">{tr('Date prévue','Scheduled')} · {new Date(o.scheduledDate).toLocaleDateString(fr?'fr-SN':'en-GB',{timeZone:'Africa/Dakar'})}</p>}
        {notes&&<p className="text-sm text-muted-foreground mt-1 whitespace-pre-wrap">{notes}</p>}
      </div>
      <span className="rounded-full bg-muted px-3 py-1 text-xs font-semibold">{status}</span>
    </div>
    {o.items.length>2 && (canCheckout||canBalance||waiting&&paid&&canEdit) &&
      <div className="px-4 pb-3 lg:hidden">
        <Button variant="outline" className="w-full min-h-11 whitespace-normal" onClick={()=>{
          checkout.current?.focus({preventScroll:true});
          checkout.current?.scrollIntoView({block:"start"});
        }}>
          <CreditCard/>{tr("Aller à l’encaissement","Go to checkout")}
        </Button>
      </div>}
    <DocumentItems order items={o.items}/>
    <div className="flex flex-wrap justify-between gap-2 border-t bg-muted/30 p-4 sm:px-5 font-semibold"><span>{t("Total")}</span><span>{formatGMD(o.totalAmount)}</span></div>
  </article>
  <div ref={checkout} tabIndex={-1} className="min-w-0 scroll-mt-3">{needsReview?
    <div role="alert" className="rounded-xl border border-amber-400 bg-amber-50 p-4 text-amber-950">
      <h2 className="font-semibold">{tr("Facture à vérifier","Invoice needs review")}</h2>
      <p className="mt-1 text-sm">{tr("La facture associée ne correspond pas à cette commande ou est introuvable. Demandez au responsable de la vérifier avant tout paiement, partage ou retrait.","The linked invoice is missing or does not match this order. Ask a manager to check it before taking payment, sharing or handing over items.")}</p>
    </div>:<Card>
    <CardHeader className="p-4 pb-2"><CardTitle className="flex gap-2 items-center text-base"><CreditCard size={19}/>{tr('Encaissement','Checkout')}</CardTitle></CardHeader>
    <CardContent className="p-4 pt-2 space-y-3">
      {o.saleId && o.invoiceNumber && o.amountPaid!=null && o.balance!=null &&
        <p className="text-sm text-muted-foreground">{saleDocumentTitle({total:o.totalAmount,amountPaid:o.amountPaid,balance:o.balance},language)} · {o.invoiceNumber}</p>}
      <div className="flex flex-wrap justify-between gap-1 text-sm"><span>{tr('Payé','Paid')}</span><b>{formatGMD(o.amountPaid||'0')}</b></div>
      <div className="flex flex-wrap justify-between border-t pt-3 items-center gap-2"><span>{tr('Reste à payer','Balance due')}</span><b className="text-xl">{formatGMD(due)}</b></div>
 {open&&o.status==='pending'&&canEdit&&within('orderEdit',o.createdAt)&&<Button variant="outline" className="w-full h-11" disabled={mutate.isPending} onClick={()=>mutate.mutate('confirm')}>{tr('Confirmer sans paiement','Confirm without payment')}</Button>}
 {(canCheckout||canBalance)&&<form className="space-y-3" data-has-entry={!!(amount||reference)} onSubmit={e=>{e.preventDefault();if(!mutate.isPending&&preview&&(method==='cash'||verified&&reference.trim()))mutate.mutate(canBalance?'balance':'checkout');}}>{canCheckout&&<div className="grid grid-cols-2 gap-2"><button type="button" aria-pressed={!later} className={`border rounded-lg p-3 text-sm ${!later?'border-primary bg-primary/10':''}`} onClick={()=>Later(false)}>{tr('Retrait maintenant','Collect now')}</button><button type="button" aria-pressed={later} className={`border rounded-lg p-3 text-sm ${later?'border-primary bg-primary/10':''}`} onClick={()=>Later(true)}><Clock size={16} className="inline mr-1"/>{tr('Retrait plus tard','Pickup later')}</button></div>}<label className="block text-sm font-medium">{tr('Mode de paiement','Payment method')}<select className="mt-1 w-full border rounded-md p-2 h-11 bg-background" value={method} onChange={e=>{Method(e.target.value as OrderCheckoutMethod);Verified(false);}}><option value="cash">{tr('Espèces','Cash')}</option><option value="mobile_money">Wave / Orange Money</option><option value="bank_transfer">{tr('Virement bancaire','Bank transfer')}</option><option value="cheque">{tr('Chèque','Cheque')}</option></select></label><label className="block text-sm font-medium">{tr('Montant reçu (FCFA)','Amount received (FCFA)')}<Input className="mt-1 h-12 text-lg" inputMode="decimal" placeholder={due} value={tender} onChange={e=>Tender(e.target.value)}/></label><Button type="button" variant="outline" className="w-full whitespace-normal" onClick={()=>Tender(due)}>{tr('Montant exact','Exact amount')} · {formatGMD(due)}</Button>{method!=='cash'&&<><label className="block text-sm">{tr('Référence vérifiée','Verified payment reference')}<Input required maxLength={100} value={reference} onChange={e=>Reference(e.target.value)}/></label><label className="flex gap-2 text-sm items-start"><input type="checkbox" checked={verified} onChange={e=>Verified(e.target.checked)}/>{tr('J’ai vérifié la réception réelle du paiement.','I verified actual receipt of payment.')}</label></>}{preview?<div className="rounded-lg bg-muted p-3 space-y-1 text-sm"><div className="flex justify-between"><span>{tr('Appliqué','Applied')}</span><b>{formatGMD(preview.applied)}</b></div><div className="flex justify-between"><span>{tr('Monnaie','Change')}</span><b>{formatGMD(preview.change)}</b></div><div className="flex justify-between"><span>{tr('Solde après paiement','Remaining balance')}</span><b>{formatGMD(preview.balance)}</b></div></div>:!amount?<p className="text-sm text-muted-foreground">{tr('Saisissez le montant reçu ou choisissez le montant exact.','Enter the payment or choose the exact amount.')}</p>:<p className="text-sm text-destructive">{tr('Montant invalide. Le retrait immédiat exige le paiement intégral.','Invalid amount. Immediate pickup requires full payment.')}</p>}<Button type="submit" className="w-full min-h-12 whitespace-normal bg-green-700 hover:bg-green-800 text-white" disabled={mutate.isPending||!preview||method!=='cash'&&(!verified||!reference.trim())}>{mutate.isPending?tr('Traitement…','Processing…'):canBalance?tr('Encaisser le solde','Collect remaining balance'):later?tr('Encaisser et garder pour retrait','Pay & hold for pickup'):tr('Encaisser et terminer','Pay & complete')}</Button><p className="text-xs text-muted-foreground">{tr('Le stock est déduit lors de la vente. Les articles à retirer doivent être mis de côté.','Stock is deducted when the sale is recorded. Set pickup items aside physically.')}</p></form>}
 {waiting&&paid&&canEdit&&<AlertDialog>
   <AlertDialogTrigger asChild>
     <Button className="w-full h-12 bg-green-700 text-white" disabled={mutate.isPending}><CheckCircle className="mr-2"/>{tr('Confirmer le retrait','Confirm collection')}</Button>
   </AlertDialogTrigger>
   <AlertDialogContent>
     <AlertDialogTitle>{tr('Confirmer la remise physique des articles ?','Confirm the goods have been handed over?')}</AlertDialogTitle>
     <AlertDialogDescription className="break-words">{o.customerName} · {o.orderNumber}</AlertDialogDescription>
     <AlertDialogFooter>
       <AlertDialogCancel>{tr("Annuler","Cancel")}</AlertDialogCancel>
       <AlertDialogAction disabled={mutate.isPending} onClick={()=>mutate.mutate('pickup')}>{tr("Confirmer","Confirm")}</AlertDialogAction>
     </AlertDialogFooter>
   </AlertDialogContent>
 </AlertDialog>}
 {open&&!canCheckout&&<p className="text-sm text-muted-foreground">{tr('Autorisation de vente et paiement nécessaire.','Sale and payment permissions required.')}</p>}</CardContent></Card>}</div></div>
 {open&&<CancelDocument kind="orders" record={o} disabled={mutate.isPending} onCancelled={onCancelled??(()=>go("/orders"))}/>}
 </DocumentFrame>;
}
