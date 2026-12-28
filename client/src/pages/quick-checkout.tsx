import { useTransactionPopup } from "@/components/transaction-popup";
import { confirmAction } from "@/lib/confirm-action";
import { createPortal } from "react-dom";
import { TransactionResult } from "@/components/transaction-result";
import { language } from "@/lib/language";
import { t } from "@/lib/language";
import { useEffect, useRef, useState } from 'react';
import { apiRequest, queryClient, withBranchScope, getActiveShopIdForScope } from '@/lib/queryClient';
import { useLocation } from 'wouter';
import { useActionAccess } from '@/lib/action-permissions';
export default function QuickCheckout({orderMode=false}:{orderMode?:boolean}){
 const [,go]=useLocation();
 const popup=useTransactionPopup();
 const refreshAfterOrder=useRef<null|(()=>Promise<void>)>(null);
 const reviewingOrder=!!popup.dialog;
 useEffect(()=>{
   if(!reviewingOrder && refreshAfterOrder.current){
     const refresh=refreshAfterOrder.current;
     refreshAfterOrder.current=null;
     void refresh();
   }
 },[reviewingOrder]);
 const [result,setResult]=useState<React.ReactPortal|null>(null);
 const root=useRef<HTMLDivElement>(null);const access=useActionAccess(orderMode?'orders.create':'sales.create');const paymentAccess=useActionAccess('payments.create');const [failure,setFailure]=useState('');const [scope,setScope]=useState(()=>getActiveShopIdForScope()||'all');
 useEffect(()=>{const change=()=>{setResult(null);setScope(getActiveShopIdForScope()||'all');};window.addEventListener('active-shop-changed',change);return()=>window.removeEventListener('active-shop-changed',change);},[]);
 useEffect(()=>{if(!access.canAccess||paymentAccess.isChecking||!root.current)return;let cleanup:(()=>void)|undefined;let cancelled=false;const css=document.createElement('link');css.rel='stylesheet';css.href='/pos/checkout.css?v=1.0.0-rc.15.2';document.head.append(css);const get=async(url:string)=>{const r=await fetch(withBranchScope(url),{credentials:'include'});if(!r.ok)throw Error((language==="en"?"Could not load data":"Chargement impossible")+' ('+r.status+').');return r.json();};(language==='en'?import('../pos/checkout-en.js'):import('../pos/checkout.js')).then(({mountCheckout})=>{if(cancelled||!root.current)return;cleanup=mountCheckout(root.current,{orderMode,openOrder:(id:number,refresh?:()=>Promise<void>)=>{refreshAfterOrder.current=refresh??null;popup.open("orders",id);},result:(doc:React.ComponentProps<typeof TransactionResult>["doc"]|null,slot:HTMLElement|null,dismiss:()=>void)=>{
   if(!cancelled)setResult(doc&&slot?createPortal(<TransactionResult doc={doc} dismiss={dismiss} view={()=>popup.open(orderMode?"orders":"sales",doc.id)}/>,slot):null);
 },openHistory:()=>go(orderMode?'/orders':'/sales'),confirmClear:()=>confirmAction(language==='fr'?'Vider le panier ?':'Clear the cart?',language==='fr'?'Tous les articles seront retirés.':'All items will be removed.'),canPay:paymentAccess.canAccess,createCustomer:async(name:string,phone:string,type:string)=>{const r=await apiRequest('POST','/api/customers',{name,phone,type});return r.json();},scope:()=>getActiveShopIdForScope()||'all',products:()=>get('/api/products'),customers:()=>get('/api/customers'),methods:(id:number)=>get(`/api/products/${id}/sales-methods`),sell:async(body:unknown)=>{const response=await apiRequest('POST',orderMode?'/api/orders':'/api/sales',body);const sale=await response.json();queryClient.invalidateQueries();return sale;}});}).catch(()=>{if(!cancelled)setFailure(t('Le point de vente n’a pas pu être chargé. Actualisez la page.'));});return()=>{cancelled=true;refreshAfterOrder.current=null;cleanup?.();css.remove();};},[orderMode,access.canAccess,paymentAccess.canAccess,paymentAccess.isChecking,scope]);
 if(access.isChecking)return <p>{t("Vérification des autorisations…")}</p>;if(!access.canAccess)return <p>{t("Vous n’avez pas l’autorisation de créer une vente.")}</p>;return <div>{failure&&<p role="alert">{failure}</p>}<div ref={root}/>{popup.dialog}{result}</div>;
}
