import { t } from "@/lib/language";
import { useEffect, useRef, useState } from "react";
import { useLocation, useParams } from "wouter";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, ChevronDown, Clock, Lock, Minus, Package, Plus, Search, Trash2, UserRound, NotebookPen, Truck, ArrowDown, ReceiptText, ClipboardList } from "lucide-react";
import type { Customer, Order, Product, ProductSalesMethod, Sale } from "@shared/schema";
import { fixed, lineAmount, MAX_AMOUNT_MINOR, scaled, stockAmount } from "@shared/guest-order";
import { resolveMethodFactorFromProduct } from "@shared/unit-config";
import { useActionAccess } from "@/lib/action-permissions";
import { apiRequest } from "@/lib/queryClient";
import { confirmAction } from "@/lib/confirm-action";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { EditLocked, useCorrectionPolicy } from "@/components/corrections";
import { formatGMD as money } from "@/components/currency-display";
import { fr, normalize, tr } from "@/components/transaction-list";
import "./transaction-editor.css";

type Kind = "sales" | "orders";
type Item = {
  productId:number; productName?:string; salesMethodId?:number; salesMethodName?:string;
  saleQuantity?:string; quantity:string; unitPrice:string;
};
type Detail = (Sale | Order) & {
  items:Item[]; customerName:string; customerType:string; customerIsDefault?:boolean;
  linkedOrderId?:number; needsOrderReview?:boolean;
};
type Line = {key:number; productId:number; methodId?:number; quantity:string; original?:Item};
const amount=(minor:bigint)=>money(fixed(minor));
const quantity=(text:string)=>text.replace(/\.00$/,"").replace(/(\.\d)0$/,"$1");
const decimal=(text:string)=>text.trim().replace(",",".");
function parse(text:string){
  return /^\d{1,8}(?:\.\d{1,2})?$/.test(decimal(text))?scaled(decimal(text)):null;
}
const walkIn=tr("Client comptoir","Walk-in customer");
const tiers:Record<string,string>={
  retail:tr("Détail","Retail"),wholesale:tr("Gros","Wholesale"),restaurant:"Restaurant",hotel:tr("Hôtel","Hotel")
};
const stages:Record<string,string>={
  pending:tr("À traiter","To review"),confirmed:tr("Confirmée","Confirmed"),
  processing:tr("En cours","Processing"),delivered:tr("Livrée","Delivered")
};
function unit(name:string){
  const units:Record<string,string>={piece:tr("Pièce","Piece"),box:tr("Boîte","Box"),bag:tr("Sac","Bag"),roll:tr("Rouleau","Roll"),set:tr("Lot","Set"),meter:tr("Mètre","Metre")};
  return units[normalize(name)]||name;
}

export function TransactionEditor({kind}:{kind:Kind}){
  const id=Number(useParams<{id:string}>().id);
  const [,go]=useLocation();
  const sale=kind==="sales";
  const access=useActionAccess(sale?"sales.edit":"orders.edit");
  const rules=useCorrectionPolicy();
  const action=sale?"saleEdit":"orderEdit";
  const disabled=rules.policy?.disabled?.includes(action);
  const back=()=>go("/"+kind);
  const details=useQuery<Detail>({
    queryKey:["/api/"+kind,id,"details"], enabled:access.canAccess&&!disabled, staleTime:0, refetchOnWindowFocus:true
  });
  const doc=details.data;
  if(rules.loading||access.isChecking)return <p role="status">{tr("Chargement…","Loading…")}</p>;
  if(disabled||!access.canAccess)return <EditLocked back={back} disabled={disabled}/>;
  if(details.isLoading)return <p role="status">{tr("Chargement…","Loading…")}</p>;
  if(!doc||rules.failed||details.isError)return <div role="alert" className="space-y-3">
    <p>{tr("Document indisponible.","Document unavailable.")}</p>
    <Button onClick={()=>{void rules.retry();void details.refetch()}}>{tr("Réessayer","Retry")}</Button>
    <Button variant="outline" onClick={back}>{tr("Retour","Back")}</Button>
  </div>;
  if(!rules.allowed(action,doc.createdAt)||doc.linkedOrderId||doc.needsOrderReview||
    ("status" in doc&&!sale&&(doc.saleId||["completed","cancelled"].includes(doc.status))))
    return <EditLocked back={back}/>;
  return <Editor key={kind+id} kind={kind} current={doc} hours={rules.policy![action]}/>;
}

function Editor({kind,current,hours}:{kind:Kind;current:Detail;hours:number}){
  const [,go]=useLocation();
  const cache=useQueryClient();
  // Keep the version that was actually opened, even if the query refetches mid-edit.
  const [doc]=useState(current);
  const sale=kind==="sales"?doc as Sale:undefined;
  const order=kind==="orders"?doc as Order:undefined;
  const paid=scaled(sale?.amountPaid??"0");
  const original=scaled(sale?.total??order!.totalAmount);
  const deadline=new Date(new Date(doc.createdAt).getTime()+hours*3600000);
  const [customerId,setCustomer]=useState(doc.customerId);
  const [discount,setDiscount]=useState(quantity(sale?.discount||"0"));
  // System-generated text is kept on the record but shouldn't look like a cashier note.
  const generated=/^Unnamed (retail|wholesale) walk-in sale$/i.test(doc.notes||"")?doc.notes:null;
  const [notes,setNotes]=useState(generated?"":doc.notes??"");
  const [stage,setStage]=useState<string>(order?.status||"pending");
  const [date,setDate]=useState(order?.scheduledDate?new Date(order.scheduledDate).toISOString().slice(0,10):"");
  const [address,setAddress]=useState(order?.deliveryAddress??"");
  const [delivery,setDelivery]=useState(order?.deliveryNotes??"");
  const [lines,setLines]=useState<Line[]>(()=>doc.items.map((item,key)=>({
    key,productId:item.productId,methodId:item.salesMethodId??undefined,original:item,
    quantity:quantity(String(item.saleQuantity??item.quantity))
  })));
  const nextKey=useRef(lines.length);
  const summaryRef=useRef<HTMLElement>(null);
  const [picker,setPicker]=useState<number|"add"|"customer"|"new">();
  const [search,setSearch]=useState("");
  const [dirty,setDirty]=useState(false);
  const [accepted,setAccepted]=useState("");
  const products=useQuery<Product[]>({queryKey:["/api/products"]});
  const customers=useQuery<Customer[]>({queryKey:["/api/customers"]});
  const inBranch=(v:{isActive:boolean;shopId:number|null})=>v.isActive&&(!doc.shopId||v.shopId===doc.shopId);
  const stock=(products.data??[]).filter(inBranch);
  const accounts=(customers.data??[]).filter(c=>c.isActive&&((c.isDefault?!!sale:inBranch(c))||c.id===doc.customerId));
  const customer=accounts.find(c=>c.id===customerId);
  const tier=customer?.type??doc.customerType;
  const defaultAccount=customer?.isDefault??doc.customerIsDefault;
  const guestName=sale?.walkInLabel&&!/^Walk-in(Retail|Wholesale)Sale\s*-/i.test(sale.walkInLabel)?sale.walkInLabel:null;
  const customerName=defaultAccount?(customerId===doc.customerId&&guestName||walkIn):customer?.name??doc.customerName;
  const wholesale=["wholesale","restaurant","hotel"].includes(tier);
  const ids=Array.from(new Set(lines.map(l=>l.productId)));
  const lookups=useQueries({queries:ids.map(id=>({
    queryKey:["/api/products",id,"sales-methods"],staleTime:0,retry:1,
    queryFn:async()=>await (await apiRequest("GET","/api/products/"+id+"/sales-methods")).json() as ProductSalesMethod[]
  }))});
  const update=(key:number,values:Partial<Line>)=>{
    setDirty(true);
    setLines(rows=>rows.map(l=>l.key===key?{...l,...values}:l));
  };
  const choose=(mode:typeof picker)=>{setSearch("");setPicker(mode)};
  const selectProduct=(productId:number)=>{
    if(picker==="add"){
      setLines([...lines,{key:nextKey.current++,productId,quantity:"1"}]);
      setDirty(true);
    }else if(typeof picker==="number"&&lines.find(l=>l.key===picker)?.productId!==productId)
      update(picker,{productId,methodId:undefined,original:undefined,quantity:"1"});
    choose(undefined);
  };
  const rows=lines.map(l=>{
    const product=stock.find(p=>p.id===l.productId);
    const lookup=lookups[ids.indexOf(l.productId)];
    const methods=(lookup.data??[]).filter(m=>m.isActive);
    const method=l.methodId?methods.find(m=>m.id===l.methodId):
      l.original?methods.find(m=>m.methodName===l.original?.salesMethodName):
        methods.find(m=>m.isDefault)??methods[0];
    const price=method&&(wholesale?method.wholesalePrice:method.retailPrice);
    let total:bigint|undefined;
    let error="";
    if(!product)error=tr("Produit indisponible. Remplacez-le ou retirez-le.","Unavailable product. Replace or remove it.");
    else if(lookup.isError)error=tr("Prix indisponible.","Price unavailable.");
    else if(!lookup.isLoading){
      if(!method||!price)error=tr("Sélectionnez une unité disponible.","Select an available unit.");
      else try{
        if(!parse(l.quantity))throw Error();
        stockAmount(decimal(l.quantity),resolveMethodFactorFromProduct(product,method.methodName,method.factor).toFixed(6));
        total=lineAmount(decimal(l.quantity),price);
      }catch{error=tr("Vérifiez la quantité et l’unité.","Check the quantity and unit.");}
    }
    const changed=price&&l.original&&l.original.salesMethodId===method?.id&&scaled(price)!==scaled(l.original.unitPrice);
    return {...l,product,lookup,methods,method,price,total,error,changed};
  });
  const validLines=rows.length>0&&rows.every(r=>r.total!==undefined);
  const subtotal=rows.reduce((sum,r)=>sum+(r.total??0n),0n);
  const reduction=parse(discount||"0");
  const total=subtotal-(reduction??0n);
  const changedPrices=JSON.stringify(rows.filter(r=>r.changed).map(r=>[r.key,r.price]));
  const invalidPrices=changedPrices!=="[]"&&accepted!==changedPrices;
  const stale=doc.updatedAt!==current.updatedAt;
  const error=stale?tr("Ce document a changé. Rouvrez-le avant de modifier.","This document has changed. Reopen it before editing."):
    !customer&&!defaultAccount?tr("Sélectionnez un client actif.","Select an active customer."):
    !rows.length?tr("Ajoutez un produit.","Add a product."):
    !validLines?tr("Vérifiez les articles.","Review the items."):
    reduction===null||total<0n?tr("La remise doit être comprise entre zéro et le sous-total.","Enter a discount between zero and the subtotal."):
    subtotal>MAX_AMOUNT_MINOR?tr("Le montant dépasse la limite.","The total exceeds the limit."):
    total<paid?tr("Le total ne peut pas être inférieur au montant déjà payé.","The total cannot be lower than the payment already received."):
    defaultAccount&&total>paid?tr("Une vente au comptoir doit être réglée en totalité.","Walk-in sales must remain fully paid."):
    "";

  const save=useMutation({
    mutationFn:async()=>{
      const response=await apiRequest("PUT","/api/"+kind+"/"+doc.id,{
        customerId,notes:notes||generated||"",expectedUpdatedAt:doc.updatedAt,expectedTotal:fixed(total),
        ...(sale?{discount:fixed(reduction!)}:{status:stage,scheduledDate:date||null,deliveryAddress:address,deliveryNotes:delivery}),
        items:rows.map(r=>({productId:r.productId,salesMethodId:r.method!.id,saleQuantity:decimal(r.quantity)}))
      });
      return response.json();
    },
    onSuccess:()=>{
      setDirty(false);
      void cache.invalidateQueries();
      go("/"+kind,{replace:true,state:{editedKind:kind,editedId:doc.id}});
    },
    onError:(err:Error&{code?:string})=>{
      if(err.code==="CORRECTION_DISABLED")void cache.invalidateQueries({queryKey:["/api/transaction-windows"]});
      if(err.code==="PRICES_CHANGED")for(const lookup of lookups)void lookup.refetch();
    }
  });
  const back=async()=>{
    if(!dirty||await confirmAction(tr("Abandonner les modifications ?","Discard changes?"),
      tr("Le document restera inchangé.","Your changes will be lost."),tr("Abandonner","Discard")))go("/"+kind);
  };
  useEffect(()=>{
    const onBranchChange=()=>go("/"+kind,{replace:true});
    window.addEventListener("active-shop-changed",onBranchChange);
    return ()=>window.removeEventListener("active-shop-changed",onBranchChange);
  },[kind,go]);
  const create=useMutation({
    mutationFn:async(data:FormData)=>{
      const response=await apiRequest("POST","/api/customers",{
        shopId:doc.shopId,name:String(data.get("name")).trim(),phone:String(data.get("phone")).trim(),
        type:data.get("type"),email:data.get("email")||null,address:data.get("address")||null
      });
      return response.json() as Promise<Customer>;
    },
    onSuccess:c=>{
      cache.setQueryData<Customer[]>(["/api/customers"],(list=[])=>[c,...list.filter(x=>x.id!==c.id)]);
      void cache.invalidateQueries({queryKey:["/api/customers"]});
      setCustomer(c.id);setDirty(true);choose(undefined);
    }
  });
  if(products.isLoading||customers.isLoading)return <p role="status">{tr("Chargement…","Loading…")}</p>;
  if(products.isError||customers.isError)return <div role="alert">
    {tr("Catalogue ou clients indisponibles.","Could not load products or customers.")}
    <Button onClick={()=>{void products.refetch();void customers.refetch()}}>{tr("Réessayer","Retry")}</Button>
  </div>;
  const pending=save.isPending||save.isSuccess;
  const blocked=!!error||pending||invalidPrices||lookups.some(l=>l.isFetching);
  const isCustomer=picker==="customer";
  const options=isCustomer?accounts.map(c=>({id:c.id,name:c.isDefault?walkIn:c.name,
    info:[tiers[c.type],c.phone&&/[1-9]/.test(c.phone)?c.phone:""].filter(Boolean).join(" · ")})):
    stock.map(p=>({id:p.id,name:p.name,info:p.sku||""}));
  const matches=options.filter(o=>normalize([o.name,o.info].join(" ")).includes(normalize(search)));
  const showTotal=validLines&&reduction!==null&&total>=0n;
  const notice=save.error?.message.split(" / ");
  const label=sale?tr("Modifier la vente","Edit sale"):tr("Modifier la commande","Edit order");
  const summary=tr("Récapitulatif","Summary");
  const ProductIcon=sale?ReceiptText:ClipboardList;
  const summaryJump=()=>summaryRef.current?.scrollIntoView({block:"start",behavior:"instant"});
  const delta=total-original;
  return <section className="tx-editor">
    <header>
      <Button variant="outline" size="icon" data-testid="button-back" onClick={back} disabled={pending} aria-label={tr("Retour","Back")}><ArrowLeft/></Button>
      <div className="ed-title"><h1>{label}</h1><p>{sale?.invoiceNumber??order?.orderNumber}</p></div>
      <span className="ed-deadline"><Clock size={15}/>{tr("Modifiable jusqu’au","Editable until")} {deadline.toLocaleString(fr?"fr-SN":"en-GB",{dateStyle:"medium",timeStyle:"short",timeZone:"Africa/Dakar"})}</span>
    </header>
    <form onSubmit={e=>{e.preventDefault();if(!blocked)save.mutate()}} onChange={()=>{setDirty(true);save.reset()}}>
      <fieldset disabled={pending} className="ed-layout">
        <div className="ed-main">
          <section className="ed-panel ed-customer">
            <span className="ed-avatar" aria-hidden>{defaultAccount?<UserRound size={20}/>:customerName?.trim().split(/\s+/).slice(0,2).map(part=>part[0]).join("").toUpperCase()}</span>
            <div>
              <small>{tr("Client","Customer")} · {tiers[tier]??tier}</small>
              <strong>{customerName}</strong>
              {customer?.phone&&/[1-9]/.test(customer.phone)&&<span>{customer.phone}</span>}
            </div>
            {paid>0n?<span className="ed-hint"><Lock size={13}/>{tr("Paiement enregistré","Payment recorded")}</span>:
              <Button type="button" variant="outline" onClick={()=>choose("customer")} data-testid="select-customer">
                {tr("Changer","Change")}<ChevronDown/></Button>}
          </section>
          <section className="ed-panel ed-products">
            <div className="ed-bar">
              <div className="ed-item-title">
                <h2><Package/>{tr("Articles","Items")} <span>{lines.length}</span></h2>
                {lines.length>1&&<button className="ed-jump" type="button" onClick={summaryJump}>
                  <span className="sr-only">{summary}</span>{showTotal?amount(total):summary}<ArrowDown size={15}/>
                </button>}
              </div>
              <Button type="button" variant="outline" onClick={()=>choose("add")} disabled={lines.length>=(sale?500:100)} data-testid="button-add-item">
                <Plus/>{tr("Ajouter","Add item")}</Button>
            </div>
            <div className="ed-columns" aria-hidden="true">
              <span>{tr("Produit","Product")}</span><span>{tr("Unité","Unit")}</span><span>{tr("Quantité","Quantity")}</span>
              <span>{tr("Prix unitaire","Unit price")}</span><span>{t("Total")}</span>
            </div>
            {rows.map((r,index)=>{
              const value=parse(r.quantity);
              const name=r.product?.name||r.original?.productName||"#"+r.productId;
              return <article key={r.key} className="ed-fields">
                <button type="button" className="ed-product" data-testid={"select-product-"+index}
                    title={tr("Changer de produit","Change product")} onClick={()=>choose(r.key)}>
                  <span><strong>{name}</strong><small>{r.product?.sku}</small></span><ChevronDown size={16}/>
                </button>
                <Button variant="ghost" className="ed-remove" type="button" size="icon" data-testid={"button-remove-item-"+index}
                  aria-label={tr("Retirer ","Remove ")+name} onClick={()=>{
                    setLines(lines.filter(l=>l.key!==r.key));setDirty(true);
                  }}><Trash2/></Button>
                <label className="ed-unit"><span>{tr("Unité","Unit")}</span>
                    <select data-testid={"select-sales-method-"+index} value={r.method?.id??""} disabled={r.lookup.isLoading}
                      onChange={e=>update(r.key,{methodId:Number(e.target.value)})}>
                      {!r.method&&<option value="" disabled>{r.lookup.isLoading?"…":tr("Choisir","Choose")}</option>}
                      {r.methods.map(m=><option value={m.id} key={m.id}>{unit(m.methodName)}</option>)}
                    </select>
                  </label>
                  <div className="ed-qty">
                    <label htmlFor={"qty-"+index}>{tr("Quantité","Quantity")}</label>
                    <div className="ed-stepper">
                      <button type="button" aria-label={tr("Diminuer","Decrease")+" "+name} disabled={!value||value<=100n}
                        onClick={()=>update(r.key,{quantity:quantity(fixed(value!-100n))})}><Minus/></button>
                      <input id={"qty-"+index} data-testid={"input-sale-quantity-"+index} inputMode="decimal" value={r.quantity}
                        onFocus={e=>e.target.select()} onChange={e=>update(r.key,{quantity:e.target.value})}/>
                      <button type="button" aria-label={tr("Augmenter","Increase")+" "+name} disabled={value!==null&&value>MAX_AMOUNT_MINOR-100n}
                        onClick={()=>update(r.key,{quantity:quantity(fixed((value??0n)+100n))})}><Plus/></button>
                    </div>
                  </div>
                <div className="ed-figure ed-price"><span>{tr("Prix unitaire","Unit price")}</span><strong>{r.price?money(r.price):"—"}</strong>
                  {r.changed&&<del>{money(r.original!.unitPrice)}</del>}
                </div>
                <div className="ed-figure ed-line-total"><span>{t("Total")}</span><strong>{r.total===undefined?"—":amount(r.total)}</strong></div>
                {r.error&&<p className="ed-error" role="alert">{r.error} {r.lookup.isError&&
                  <button type="button" className="underline" onClick={()=>void r.lookup.refetch()}>{tr("Réessayer","Retry")}</button>}</p>}
              </article>;
            })}
          </section>

          {order&&<section className="ed-panel ed-notes">
              <h2><Truck/>{tr("Suivi de la commande","Order details")}</h2>
              <div className="ed-pair">
                <label>{tr("Statut","Stage")}<select data-testid="select-status" value={stage} onChange={e=>setStage(e.target.value)}>
                  {Object.entries(stages).map(([id,title])=><option key={id} value={id}>{title}</option>)}
                </select></label>
                <label>{tr("Date prévue","Scheduled date")}<input data-testid="input-scheduled-date" type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
              </div>
              <div className="ed-pair">
              <label>{tr("Adresse de livraison","Delivery address")}<input value={address} onChange={e=>setAddress(e.target.value)}/></label>
              <label>{tr("Instructions de livraison","Delivery instructions")}<input value={delivery} onChange={e=>setDelivery(e.target.value)}/></label>
              </div>
          </section>}
          <details className="ed-panel ed-note" open={!!doc.notes&&!generated}>
            <summary><NotebookPen size={17}/>{tr("Notes","Notes")}<ChevronDown size={16}/></summary>
            <textarea aria-label={t("Notes")} placeholder={tr("Ajouter une note…","Add a note…")} rows={2} data-testid={sale?"input-notes":"input-order-notes"} value={notes} onChange={e=>setNotes(e.target.value)}/>
          </details>
        </div>
        <aside className="ed-panel ed-summary" ref={summaryRef} aria-label={summary}>
          <div className="ed-total" aria-live="polite">
            <h2><ProductIcon/>{tr("Nouveau total","New total")}</h2>
            <strong data-testid="edit-total">{showTotal?amount(total):"—"}</strong>
            {showTotal&&delta!==0n&&<span>{delta>0n?"+":""}{amount(delta)} · {tr("Écart","Change in total")}</span>}
          </div>
          <div><span>{tr("Total initial","Original total")}</span><strong>{amount(original)}</strong></div>
          {sale&&<>
            <div><span>{tr("Sous-total","Subtotal")}</span><strong>{validLines?amount(subtotal):"—"}</strong></div>
            <label className="ed-discount">{tr("Remise","Discount")} (FCFA)
              <input data-testid="input-discount" inputMode="decimal" value={discount} placeholder="0" onFocus={e=>e.target.select()} onChange={e=>setDiscount(e.target.value)}/>
            </label>
          </>}
          {sale&&<>
            <div><span>{tr("Déjà payé","Already paid")}</span><strong>{amount(paid)}</strong></div>
            <div className="ed-due"><span>{tr("Reste à payer","Balance due")}</span>
              <strong className={total===paid?"text-emerald-700 dark:text-emerald-400":""} data-testid="edit-balance">
                {showTotal&&total>=paid?amount(total-paid):"—"}</strong></div>
          </>}
          {changedPrices!=="[]"&&<label className="ed-verify">
            <input type="checkbox" checked={!invalidPrices} onChange={e=>setAccepted(e.target.checked?changedPrices:"")}/>
            {tr("J’accepte les nouveaux prix du catalogue.","I accept the updated catalogue prices.")}
          </label>}
          {(error||notice)&&<p className="ed-error" role="alert">{error||(fr?notice?.[0]:notice?.at(-1))}</p>}
          {(stale||save.error)&&<Button type="button" variant="outline" onClick={back}>{tr("Revenir à la liste","Return to list")}</Button>}
          <Button className="h-12 w-full" disabled={blocked} type="submit" data-testid={sale?"button-submit-sale":"button-submit-order"}>
            <Check/>{pending?tr("Enregistrement…","Saving…"):tr("Enregistrer les modifications","Save changes")}
          </Button>
          <Button variant="ghost" type="button" onClick={back}>{tr("Annuler","Cancel")}</Button>
        </aside>
      </fieldset>
    </form>
    <Dialog open={picker!==undefined} onOpenChange={open=>{if(!open&&!create.isPending)choose(undefined)}}>
      <DialogContent className="grid-cols-1">
        <DialogTitle className="pr-6">{picker==="new"?tr("Nouveau client","New customer"):isCustomer?tr("Choisir un client","Select customer"):
          picker==="add"?tr("Ajouter un produit","Add item"):tr("Changer de produit","Change product")}</DialogTitle>
        <DialogDescription className="sr-only">{label}</DialogDescription>
        {picker==="new"?<form className="ed-create grid gap-3" onSubmit={e=>{e.preventDefault();create.mutate(new FormData(e.currentTarget))}}>
          <label>{tr("Nom","Name")}<input name="name" required/></label>
          <label>{tr("Téléphone","Phone")}<input name="phone" type="tel" required/></label>
          <label>{t("Type")}<select name="type">{Object.entries(tiers).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
          <label>{tr("Adresse","Address")}<input name="address"/></label>
          <label>{t("Email")}<input type="email" name="email"/></label>
          {create.error&&<p role="alert">{create.error.message}</p>}
          <Button disabled={create.isPending}>{tr("Créer le client","Create customer")}</Button>
        </form>:<>
          <label className="flex gap-2 items-center border rounded-lg px-3"><Search size={17}/>
            <input className="flex-1 min-w-0 h-11 bg-transparent" type="search" data-testid="edit-search" value={search}
              placeholder={isCustomer?tr("Nom ou téléphone","Name or phone"):tr("Nom ou référence","Name or SKU")}
              onChange={e=>setSearch(e.target.value)}/>
          </label>
          <div className="max-h-[48dvh] overflow-y-auto divide-y">
            {matches.length===0&&<p className="py-4">{tr("Aucun résultat","No results")}</p>}
            {matches.map(o=><button key={o.id} type="button" data-testid={"choice-"+o.id}
              className="grid w-full text-left gap-1 p-3 hover:bg-muted [overflow-wrap:anywhere]" onClick={()=>{
                if(isCustomer){setCustomer(o.id);setDirty(true);choose(undefined)}
                else selectProduct(o.id);
              }}>
              <strong>{o.name}</strong><small>{o.info}</small>
            </button>)}
          </div>
          {isCustomer&&order&&<Button type="button" onClick={()=>choose("new")}><Plus/>{tr("Nouveau client","New customer")}</Button>}
        </>}
      </DialogContent>
    </Dialog>
  </section>;
}
