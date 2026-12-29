import { useEffect, useState } from "react";
import { Download, Paperclip, Printer, Share2 } from "lucide-react";
import { whatsappNumber, whatsappUrl } from "@shared/receipt-sharing";
import { language } from "@/lib/language";
import { FaWhatsapp } from "react-icons/fa";
import {attachmentPayload, copyImage, saveAttachment} from "@/lib/share-attachment";
import { apiRequest, withBranchScope } from "@/lib/queryClient";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { loadReceiptDraft, ReceiptError, type ReceiptTarget, type Draft } from "@/lib/receipt-draft";
export type { ReceiptTarget } from "@/lib/receipt-draft";

const tr = (fr: string, en: string) => language === "fr" ? fr : en;

function receiptErrorText(error: unknown) {
  if (error instanceof ReceiptError) {
    switch (error.status) {
      case 401: return tr("Votre session a expiré. Reconnectez-vous.", "Your session expired. Please sign in again.");
      case 403: return tr("Votre compte n’a pas accès à ce document.", "Your account cannot access this document.");
      case 404: return tr("Document introuvable. Vérifiez la boutique sélectionnée.", "Document not found. Check the selected branch.");
      case 422: return tr("Données incomplètes. Actualisez la vente ou la commande.", "Incomplete receipt data. Refresh the sale or order.");
      case 429: return tr("Trop de demandes. Réessayez dans une minute.", "Too many requests. Try again in a minute.");
      default: return tr("Impossible de charger le reçu. Réessayez.", "Could not load the receipt. Please retry.") + " (" + error.status + ")";
    }
  }
  return tr("Le point de vente est injoignable. Vérifiez votre connexion.", "Cannot reach the POS. Check your connection.");
}

function endpoint({kind, id}: ReceiptTarget, action: "print" | "pdf" | "share" | "image") {
  const path = kind === "sales" || action === "share" ? "receipt/" + action : action;
  const params = new URLSearchParams({lang: language});
  if (action === "print") {
    params.set("embedded","1");
  }
  return withBranchScope(`/api/${kind}/${id}/${path}?${params}`);
}

export const receiptPrintUrl = (target: ReceiptTarget) => endpoint(target, "print");

export function ShareReceiptDialog({target,onClose}:{target:ReceiptTarget;onClose:()=>void}){
  const [draft,setDraft]=useState<Draft>();
  const [phone,setPhone]=useState("");
  const [error,setError]=useState("");
  const [retry,setRetry]=useState(0);
  const [file,setFile]=useState<File>();
  const [format,setFormat]=useState<"pdf"|"image">("image");
  const [failed,setFailed]=useState(false);
  const [manual,setManual]=useState(false);
  const [saved,setSaved]=useState(false);
  const [sending,setSending]=useState(false);
  const [copied,setCopied]=useState(false);
  const [result,setResult]=useState<"accepted"|"unknown"|null>(null);
  const mime=format==="pdf"?"application/pdf":"image/png";
  const ext=format==="pdf"?"pdf":"png";
  const shareUrl=endpoint(target,"share");
  const fileUrl=endpoint(target,format);
  const detailsUrl=withBranchScope(`/api/${target.kind}/${target.id}/details`);

  useEffect(()=>{
    const ctrl=new AbortController();
    setError("");setDraft(undefined);setFile(undefined);setResult(null);
    loadReceiptDraft(target,shareUrl,detailsUrl,language,ctrl.signal).then(data=>{
      if(ctrl.signal.aborted)return;
      setDraft(data);
      setPhone(whatsappNumber(data.phone)?data.phone:"");
    }).catch(e=>{if(!ctrl.signal.aborted)setError(receiptErrorText(e));});
    return ()=>ctrl.abort();
  },[shareUrl,detailsUrl,retry]);

  // Prepare bytes before the user gesture. A failed fetch must never enable a text-only send.
  useEffect(()=>{
    setFile(undefined);setFailed(false);setManual(false);setSaved(false);
    if(!draft)return;
    const ctrl=new AbortController();
    let disposed=false;
    const timer=setTimeout(()=>ctrl.abort(),30000);
    async function load(){
      const response=await fetch(fileUrl,{signal:ctrl.signal,cache:"no-store"});
      if(!response.ok||!response.headers.get("content-type")?.includes(mime))throw Error();
      const blob=await response.blob();
      if(!blob.size)throw Error();
      if(!disposed)setFile(new File([blob],draft!.number.replace(/[^a-z0-9_-]/gi,"_")+"."+ext,{type:mime}));
    }
    load().catch(()=>{if(!disposed)setFailed(true);}).finally(()=>clearTimeout(timer));
    return ()=>{disposed=true;clearTimeout(timer);ctrl.abort();};
  },[draft,fileUrl]);

  const native=file&&draft&&!manual?attachmentPayload(file,draft.number,draft.text):null;
  const direct=!!draft?.cloud && !!whatsappNumber(phone) && !result;
  const url=draft&&whatsappUrl(phone,draft.text);
  // The message carries a private link to the receipt, so nothing has to be saved and attached by hand.
  const linked=!!draft&&!draft.cloud&&draft.mode==="link";
  const retryButton=<Button variant="outline" onClick={()=>setRetry(n=>n+1)}>{tr("Réessayer","Retry")}</Button>;
  async function send(){
    if(sending||!file)return;
    setSending(true);
    try{
      if(direct){
        const response=await apiRequest("POST",`/api/${target.kind}/${target.id}/share/whatsapp?lang=${language}`,{to:phone,format});
        const data=await response.json();
        setResult(data.sent&&data.attached?"accepted":"unknown");
      }else if(native){
        await navigator.share(native);
      }else{
        saveAttachment(file);
        setSaved(true);
      }
    }catch(e){
      if(direct)setResult("unknown");
      else if((e as Error).name!=="AbortError")setManual(true);
    }finally{setSending(false);}
  }
  return <Dialog open onOpenChange={open=>{if(!open&&!sending)onClose();}}>
    <DialogContent className="sm:max-w-sm grid-cols-1 gap-4" onOpenAutoFocus={e=>e.preventDefault()} onClick={e=>e.stopPropagation()}>
      <DialogHeader className="text-left pr-7">
        <DialogTitle>{tr("Partager le reçu","Share receipt")}</DialogTitle>
        <DialogDescription className="[overflow-wrap:anywhere]">{draft?.number || (target.kind==="orders"?tr("Commande","Order"):tr("Vente","Sale"))}</DialogDescription>
      </DialogHeader>
      {error?<div role="alert" className="space-y-3"><p>{error}</p>{retryButton}</div>:!draft?<p role="status">{tr("Chargement…","Loading…")}</p>:<>
        {linked&&<div className={"grid gap-3"+(native?" order-2 border-t pt-4":"")}>
          <label className="grid gap-1 text-sm font-medium">
            {tr("Numéro WhatsApp du client","Customer’s WhatsApp number")}
            <Input type="tel" inputMode="tel" value={phone} maxLength={28} placeholder={tr("Choisir dans WhatsApp","Choose in WhatsApp")} aria-invalid={!url} onChange={e=>setPhone(e.target.value)}/>
            {!url&&<span className="text-destructive">{tr("Vérifiez le numéro.","Check the number.")}</span>}
          </label>
          {url&&<Button variant={native?"outline":"default"} className={"min-h-11"+(native?"":" bg-emerald-700 text-white hover:bg-emerald-800")} asChild>
            <a href={url} target="_blank" rel="noopener noreferrer" data-testid="receipt-whatsapp" onClick={async event=>{
              if(native)return;
              event.preventDefault();
              setCopied(await copyImage(file));
              if(!window.open(url,"_blank","noopener"))location.assign(url);
            }}><FaWhatsapp/>{native?tr("Envoyer le lien à ce numéro","Send the link to this number"):tr("Envoyer sur WhatsApp","Send on WhatsApp")}</a>
          </Button>}
          {copied?<p role="status" className="rounded-md bg-emerald-50 p-2 text-sm font-medium text-emerald-900">{tr("Image du reçu copiée : dans WhatsApp, appuyez sur Ctrl + V pour la joindre.","Receipt image copied: in WhatsApp, press Ctrl + V to attach it.")}</p>
            :!native&&<p className="text-sm text-muted-foreground">{tr("La discussion s’ouvre avec le total et le lien. L’image du reçu est copiée : collez-la avec Ctrl + V.","The chat opens with the total and the link. The receipt image is copied: paste it with Ctrl + V.")}</p>}
          {!native&&<p className="border-t pt-3 text-sm font-medium">{tr("Ou enregistrer le fichier","Or save the file")}</p>}
        </div>}
        <div className="flex items-center gap-2 p-3 bg-muted/60 rounded-lg border">
          <Paperclip size={18} className="shrink-0"/>
          <div className="min-w-0 flex-1 text-sm">
            <b className="block truncate" title={file?.name}>{failed?tr("Fichier indisponible","File unavailable"):file?.name||tr("Préparation…","Preparing…")}</b>
            {file&&<small>{tr("Pièce jointe","Attachment")} · {Math.ceil(file.size/1024)} {tr("Ko","KB")}</small>}
          </div>
          <select aria-label={tr("Format du fichier","File format")} className="h-11 rounded-md border bg-background px-2 text-sm"
            value={format} disabled={sending} onChange={e=>{setFile(undefined);setSaved(false);setFormat(e.target.value==="pdf"?"pdf":"image");}}>
            <option value="image">PNG</option><option value="pdf">PDF</option>
          </select>
        </div>
        {failed?<div className="space-y-2" role="alert"><p>{tr("Réessayez ou choisissez un autre format.","Retry or choose another format.")}</p>{retryButton}</div>:<>
          {(draft.cloud||(!native&&file&&!linked))&&<label className="grid gap-1 text-sm font-medium">
            {tr("Numéro WhatsApp","WhatsApp number")}
            <Input type="tel" inputMode="tel" value={phone} maxLength={28} disabled={sending||!!result}
              placeholder={tr("Choisir dans WhatsApp","Choose in WhatsApp")} aria-invalid={!url} onChange={e=>setPhone(e.target.value)}/>
            {!url&&<span className="text-destructive">{tr("Vérifiez le numéro.","Check the number.")}</span>}
          </label>}
          {result&&<p role="status" className="text-sm">{result==="accepted"
            ?tr("WhatsApp a accepté le reçu joint.","WhatsApp accepted the attached receipt.")
            :tr("Envoi non confirmé. Vérifiez la conversation avant de réessayer.","Send unconfirmed. Check the conversation before retrying.")}</p>}
          {file&&!direct&&<p className="text-sm text-muted-foreground">{native
            ?tr("Choisissez WhatsApp et le destinataire. Le reçu est joint.","Choose WhatsApp and the recipient. The receipt is attached.")+(draft.phone&&whatsappNumber(draft.phone)?" "+draft.phone:"")
            :linked?"":tr("Enregistrez le reçu puis joignez-le dans WhatsApp avec le trombone.","Save the receipt, then use the WhatsApp paperclip to attach it.")}</p>}
          <div className="flex gap-2">
            <Button variant={linked&&!native?"outline":"default"} className={"flex-1 min-w-0 min-h-11 px-2 whitespace-normal"+(linked&&!native?"":" bg-emerald-700 text-white hover:bg-emerald-800")}
              disabled={sending||!file||(!url&&!!draft.cloud)} data-testid={"receipt-"+ext} onClick={send}>
              {direct||native?<FaWhatsapp/>:<Download/>}
              {sending?tr("En cours…","Sharing…"):direct?tr("Envoyer sur WhatsApp","Send via WhatsApp"):native?tr("Partager avec l’image","Share with the image"):tr("Enregistrer","Save receipt")}
            </Button>
            {file&&(direct||native)&&<Button variant="outline" size="icon" disabled={sending} className="w-11 h-11" aria-label={tr("Télécharger","Download")+" "+ext.toUpperCase()} onClick={()=>{saveAttachment(file);setSaved(true);}}><Download/></Button>}
          </div>
          {saved&&file&&url&&!linked&&<Button variant="outline" className="min-h-11 whitespace-normal" asChild>
            <a href={url} target="_blank" rel="noopener noreferrer" data-testid="receipt-whatsapp">
              <FaWhatsapp/>{tr("Joindre dans WhatsApp","Attach in WhatsApp")}
            </a>
          </Button>}
        </>}
      </>}
    </DialogContent>
  </Dialog>;
}

export function PrintReceiptDialog({target,onClose}:{target:ReceiptTarget;onClose:()=>void}) {
  const [frame,setFrame] = useState<HTMLIFrameElement|null>(null);
  const [failed,setFailed] = useState(false);
  const [attempt,setAttempt] = useState(0);
  const print = tr("Imprimer","Print");
  function send(node:HTMLIFrameElement) {
    try {
      if(!node.contentDocument?.querySelector("[data-receipt-root]") || !node.contentWindow) throw Error();
      node.contentWindow.print();
    } catch { setFailed(true); }
  }
  useEffect(()=>{
    if(frame || failed)return;
    const timeout = setTimeout(()=>setFailed(true),20000);
    return ()=>clearTimeout(timeout);
  },[attempt,frame,failed]);
  return <Dialog open onOpenChange={open=>{if(!open)onClose();}}>
    <DialogContent className="max-w-lg w-[96vw] p-4 grid-cols-1" onClick={e=>e.stopPropagation()}>
      <DialogHeader><DialogTitle>{tr("Aperçu avant impression","Print preview")}</DialogTitle>
        <DialogDescription>{tr("Choisissez votre imprimante ou enregistrez en PDF.","Choose your printer or save as PDF.")}</DialogDescription>
      </DialogHeader>
      {failed ? <p role="alert">{tr("Aperçu indisponible. Réessayez ou téléchargez le PDF.","Preview unavailable. Retry or download the PDF.")}</p> :
        <iframe title={print} key={attempt} src={receiptPrintUrl(target)} className="w-full min-w-0 h-[55dvh] rounded-lg border bg-white"
          onLoad={event=>{
            const node=event.currentTarget;
            if(node.contentDocument?.URL==="about:blank")return;
            setFrame(node);
            send(node);
          }}/>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" className="px-2 min-h-11" data-testid="close-preview" variant="secondary" onClick={onClose}>{tr("Fermer","Close")}</Button>
        <Button variant="outline" asChild className="flex-1 px-2 min-h-11"><a download href={endpoint(target,"pdf")}><Download/>PDF</a></Button>
        {failed ? <Button className="flex-1" onClick={()=>{setFrame(null);setFailed(false);setAttempt(v=>v+1);}}>{tr("Réessayer","Retry")}</Button> :
          <Button className="flex-1 px-2 min-h-11" disabled={!frame} onClick={()=>frame && send(frame)}><Printer/>{print}</Button>}
      </div>
    </DialogContent>
  </Dialog>;
}

export function ReceiptActions({target, compact = false}: {target: ReceiptTarget; compact?: boolean}) {
  const [open, setOpen] = useState(false);
  const [printing,setPrinting] = useState(false);
  const print = tr("Imprimer", "Print");
  const share = tr("Partager", "Share");
  const props = compact
    ? {variant:"ghost" as const, size:"icon" as const, className:"h-10 w-10"}
    : {variant:"outline" as const, className:"h-11 flex-1 sm:flex-none"};
  return <>
    <Button {...props} type="button" aria-label={print} title={print}
      onClick={e=>{e.stopPropagation();setPrinting(true);}}
      data-testid={`button-print-invoice-${target.id}`}><Printer/>{!compact && print}</Button>
    {printing && <PrintReceiptDialog target={target} onClose={()=>setPrinting(false)}/>}
    <Button {...props} type="button" aria-label={share} title={share} data-testid={`button-share-receipt-${target.id}`}
      onClick={e => {e.stopPropagation(); setOpen(true);}}><Share2/>{!compact && share}</Button>
    {open && <ShareReceiptDialog key={target.kind + target.id} target={target} onClose={() => setOpen(false)}/>}
  </>;
}
