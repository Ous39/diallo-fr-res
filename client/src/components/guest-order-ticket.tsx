import { amount } from "@/lib/units";
import {attachmentPayload} from "@/lib/share-attachment";
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Download } from 'lucide-react';
import { FaWhatsapp } from 'react-icons/fa';
import { whatsappNumber, whatsappUrl } from '@shared/receipt-sharing';
export type TicketOrder={orderNumber:string;status:string;totalAmount:string;hasSale?:boolean;amountPaid?:string|null;balance?:string|null;items?:{name:string;quantity:string;unit:string;unitPrice:string;total:string}[]};
export function GuestOrderTicket({order,fr,shop,phone,statusLabel,logo}:{order:TicketOrder;fr:boolean;shop:string;phone:string;statusLabel:string;logo:string}){
 const t=(f:string,e:string)=>fr?f:e;const [qr,Qr]=useState(''),[ticket,Ticket]=useState<File|null>(null),[url,Url]=useState(''),[error,ErrorMessage]=useState('');
 const [manual,setManual]=useState(false);
 const [saved,setSaved]=useState(false);
 const [sharing,setSharing]=useState(false);
 const money=(v:string|null|undefined)=>new Intl.NumberFormat(fr?'fr-SN':'en-GB',{maximumFractionDigits:2}).format(Number(v||0))+' FCFA';
 const message=`${t('Bonjour, voici ma commande','Hello, here is my order')} ${order.orderNumber} · ${shop}\n${t('Total','Total')}: ${money(order.totalAmount)}\n${t('Statut','Status')}: ${statusLabel}\n${order.hasSale?t("Payé","Paid")+" "+money(order.amountPaid)+" · "+t("Solde","Balance")+" "+money(order.balance)+"\n":""}${(order.items||[]).map(i=>`${i.name} — ${amount(i.quantity,i.unit,fr)} × ${money(i.unitPrice)} · ${money(i.total)}`).join("\n")}\n${t('Merci !','Thank you!')}`;
 const wa=whatsappNumber(phone) ? whatsappUrl(phone,message.length>3500
   ? message.slice(0,message.lastIndexOf("\n",3450))+"\n"+t("Voir le bon pour la suite.","See ticket for remaining items.")
   : message) : null;
 useEffect(()=>{let disposed=false;let objectUrl='';Qr('');Ticket(null);Url('');ErrorMessage('');setSaved(false);setManual(false);async function build(){try{
  const data=await QRCode.toDataURL('DIALLO-ORDER:'+order.orderNumber,{width:480,margin:4,errorCorrectionLevel:'M'});if(disposed)return;Qr(data);
  const image=new Image();image.src=data;await image.decode();if(disposed)return;
  const mark=new Image();
  mark.src=logo;
  try {await mark.decode();} catch {mark.src="/logo.png";await mark.decode();}
  if(disposed)return;
  const canvas=document.createElement('canvas');canvas.width=840;canvas.height=132+(order.hasSale?1160:1020)+(order.items?.length||0)*78;const c=canvas.getContext('2d');if(!c)throw Error('Canvas unavailable');c.fillStyle='#fff';c.fillRect(0,0,canvas.width,canvas.height);
  const ratio=Math.min(340/mark.naturalWidth,115/mark.naturalHeight);
  const w=mark.naturalWidth*ratio,h=mark.naturalHeight*ratio;
  c.drawImage(mark,(840-w)/2,80-h/2,w,h);
  c.translate(0,132);
  c.textAlign='center';c.fillStyle='#15365c';c.font='bold 38px Arial';c.fillText(shop.slice(0,70),420,65,760);c.font='26px Arial';c.fillText(t('BON DE COMMANDE','ORDER TICKET'),420,111,760);c.fillStyle='#111827';c.font='bold 29px monospace';c.fillText(order.orderNumber,420,164,770);c.drawImage(image,180,190,480,480);c.font='28px Arial';c.fillText(t('Total de la commande','Order total'),420,704);c.font='bold 44px Arial';c.fillText(money(order.totalAmount),420,757,760);c.font='bold 28px Arial';c.fillStyle='#15365c';c.fillText(statusLabel,420,810,760);let y=870;if(order.hasSale){c.font='28px Arial';c.fillText(`${t('Payé','Paid')}: ${money(order.amountPaid)}`,420,y,760);y+=47;c.fillText(`${t('Solde','Balance')}: ${money(order.balance)}`,420,y,760);y+=65;}if(order.items?.length){c.textAlign='left';c.font='bold 24px Arial';c.fillText(t('Articles','Items'),40,y);y+=35;for(const item of order.items){c.font='bold 24px Arial';c.fillText(item.name,40,y,760);c.font='23px Arial';c.fillText(`${amount(item.quantity,item.unit,fr)} × ${money(item.unitPrice)}`,40,y+31,500);c.textAlign='right';c.fillText(money(item.total),800,y+31,240);c.textAlign='left';y+=78;}c.textAlign='center';}c.fillStyle='#475569';c.font='25px Arial';c.fillText(t('Présentez ce QR à la caisse.','Show this QR at the cashier.'),420,y,760);c.fillText(t('Ce document ne prouve pas le paiement.','This ticket is not proof of payment.'),420,y+40,760);c.font='22px Arial';c.fillText('Powered by OceanBrown',420,y+82);const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/png'));if(!blob||disposed)return;const file=new File([blob],`commande-${order.orderNumber}.png`,{type:'image/png'});objectUrl=URL.createObjectURL(file);Ticket(file);Url(objectUrl);
 }catch{if(!disposed)ErrorMessage(t('Impossible de préparer le bon. Conservez la référence.','Unable to prepare ticket. Keep the reference.'));}}void build();return()=>{disposed=true;if(objectUrl)URL.revokeObjectURL(objectUrl);};},[order.orderNumber,order.totalAmount,order.hasSale,order.amountPaid,order.balance,order.items,fr,shop,statusLabel,logo]);
 const payload=ticket&&!manual?attachmentPayload(ticket,order.orderNumber,message):null;
 async function share(){
   if(!payload||sharing)return;
   setSharing(true);
   try{await navigator.share(payload);}
   catch(e){
     if((e as Error).name!=="AbortError")setManual(true);
   }finally{setSharing(false);}
 }
 return <div className="gs-pickup-qr">
   {!ticket&&!error&&<p role="status">{t("Préparation du bon…","Preparing ticket…")}</p>}
   {ticket&&payload&&<>
     <button className="gs-primary gs-shop-whatsapp" data-testid="share-with-shop" type="button" disabled={sharing} onClick={share}>
       <FaWhatsapp size={23} aria-hidden="true"/>{t("Partager avec la boutique","Share with shop")}
     </button>
     <small>{t("Bon PNG joint. Choisissez WhatsApp puis la boutique.","PNG attached. Choose WhatsApp, then the shop.")} {phone}</small>
   </>}
   {ticket&&!payload&&wa&&<small>{t("Enregistrez le bon, puis joignez-le dans WhatsApp avec le trombone.","Save the ticket, then use the paperclip in WhatsApp to attach it.")}</small>}
   {url&&<a className="gs-secondary" href={url} download={ticket?.name} onClick={()=>setSaved(true)}>
     <Download size={18}/>{t('Enregistrer le bon (PNG)','Save order ticket (PNG)')}
   </a>}
   {saved&&wa&&<a className="gs-primary gs-shop-whatsapp" data-testid="open-shop-chat" href={wa} target="_blank" rel="noopener noreferrer">
     <FaWhatsapp size={23} aria-hidden="true"/>{t("Ouvrir WhatsApp et joindre le PNG","Open WhatsApp to attach PNG")}
   </a>}
   {!wa&&!payload&&<p>{t("Numéro WhatsApp de la boutique indisponible.","Shop WhatsApp number unavailable.")}</p>}
   <h3>{t('Votre bon de commande','Your order ticket')}</h3>
   <p>{t('Présentez ce QR au caissier. Ce bon ne constitue pas une preuve de paiement.','Show the QR to the cashier. This ticket is not proof of payment.')}</p>
   {qr&&<img src={qr} alt={t('QR de commande','Order QR')} width="240" height="240"/>}
   <b>{order.orderNumber}</b>
   {error&&<p role="status">{error}</p>}
 </div>;
}
