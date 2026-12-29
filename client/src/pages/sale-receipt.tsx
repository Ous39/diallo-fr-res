import { t } from "@/lib/language";
import { CancelDocument,useWindows } from "@/components/corrections";
import { DocumentFrame } from "@/components/document-frame";
import { useActionAccess } from "@/lib/action-permissions";
import { saleDocumentTitle } from "@shared/receipt-content";
import {DocumentItems} from "@/components/document-items";
import { useParams, useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { StatusBadge } from "@/components/status-badge";
import { Pencil, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ReceiptActions } from "@/components/share-receipt";
import { language } from "@/lib/language";
import { formatGMD } from "@/components/currency-display";
import type { Sale, SaleItem } from "@shared/schema";

type Detail = Sale & {needsOrderReview?:boolean;linkedOrderId?:number; customerName: string; customerPhone?:string; items: (SaleItem & {productName?: string; productSku?: string; product?: {name?:string}})[]};

export default function SaleReceiptPage({previewId,onCancelled}: {previewId?:number;onCancelled?:()=>void} = {}) {
 const within=useWindows();
  const params = useParams<{id:string}>();
  const id = previewId ?? params.id;
  const canEdit = useActionAccess("sales.edit").canAccess;
  const [,go] = useLocation();
  const tr = (fr:string,en:string) => language === "fr" ? fr : en;
  const {data,isLoading,isError,refetch} = useQuery<Detail>({queryKey:["/api/sales",Number(id),"details"], staleTime:0});
  if (isLoading) return <p>{tr("Chargement…","Loading…")}</p>;
  if (isError || !data) return <div className="space-y-3">
    <p role="alert">{tr("Document indisponible","Document unavailable")}</p>
    <Button onClick={()=>refetch()}>{tr("Réessayer","Retry")}</Button>
    {!previewId && <Button variant="outline" onClick={()=>go("/sales")}>{tr("Retour","Back")}</Button>}
  </div>;
  const customer = data.walkInLabel || data.customerName;
  const walkIn = !customer || /^Walk-in(Retail|Wholesale)Sale\s*-/.test(customer);
  const issued = new Date(data.createdAt).toLocaleString(language==="fr"?"fr-SN":"en-GB",{
    dateStyle:"medium", timeStyle:"short", timeZone:"Africa/Dakar",
  });
  return <DocumentFrame popup={previewId!=null} kind="sales" title={saleDocumentTitle(data,language)}
    number={data.invoiceNumber} issued={issued} actions={<>
      {!data.needsOrderReview && <ReceiptActions target={{kind:"sales",id:data.id}}/>}
      {canEdit && !data.needsOrderReview && !data.linkedOrderId && within("saleEdit",data.createdAt) &&
        <Button variant="outline" className="h-11 px-3" aria-label={tr("Modifier","Edit")} onClick={()=>go("/sales/"+id+"/edit")}>
          <Pencil/><span className="hidden sm:inline">{tr("Modifier","Edit")}</span>
        </Button>}
    </>}>
    {data.needsOrderReview&&<div role="alert" className="rounded-xl border border-amber-400 bg-amber-50 p-4 text-amber-950">
      <h2 className="font-semibold">{tr("Commande à vérifier","Order needs review")}</h2>
      <p className="mt-1 text-sm">{tr("Ce document ne correspond pas à la commande associée. Demandez au responsable de vérifier les deux documents avant tout paiement ou partage.","This document conflicts with its linked order. Ask a manager to check both documents before taking payment or sharing.")}</p>
    </div>}
    <article className="shadcn-card rounded-xl border bg-card overflow-hidden [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4 sm:p-6">
        <div className="min-w-0 flex items-center gap-3">
          <UserRound className="text-brand shrink-0"/>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">{tr("Client","Customer")}</p>
            <h2 className="font-semibold break-words">{walkIn?tr("Client comptoir","Walk-in customer"):customer}</h2>
            {!walkIn && /[1-9]/.test(data.customerPhone||"") && <span className="text-sm text-muted-foreground">{data.customerPhone}</span>}
          </div>
        </div>
        <StatusBadge status={data.paymentStatus}/>
      </div>
      <DocumentItems items={data.items}/>
      <div className="border-t p-4 sm:p-6 bg-muted/30">
        <div className="ml-auto max-w-sm space-y-3 text-sm tabular-nums">
          {Number(data.discount)>0 && <>
            <div className="flex flex-wrap justify-between"><span>{tr("Sous-total","Subtotal")}</span>{formatGMD(data.subtotal)}</div>
            <div className="flex flex-wrap justify-between"><span>{tr("Remise","Discount")}</span>−{formatGMD(data.discount || 0)}</div>
          </>}
          <div className="flex flex-wrap justify-between gap-2 font-bold text-lg"><span>{t("Total")}</span>{formatGMD(data.total)}</div>
          <div className="flex flex-wrap justify-between"><span>{tr("Payé","Paid")}</span>{formatGMD(data.amountPaid)}</div>
          <div className="flex flex-wrap justify-between pt-3 border-t gap-2 font-semibold"><span>{tr("Reste à payer","Balance due")}</span>
            <span className={Number(data.balance)>0?"text-destructive":"text-emerald-700 dark:text-emerald-400"}>{formatGMD(data.balance)}</span>
          </div>
        </div>
      </div>
    </article>
    {!data.needsOrderReview&&!data.linkedOrderId&&Number(data.amountPaid)===0&&Number(data.balance)>0&&
      <CancelDocument kind="sales" record={data} onCancelled={onCancelled??(()=>go("/sales"))}/>}
  </DocumentFrame>;
}
