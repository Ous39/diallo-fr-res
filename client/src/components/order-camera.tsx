import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { parseOrderScan } from '@shared/order-checkout';
import { Button } from '@/components/ui/button';
import { Camera, X } from 'lucide-react';

// Decode locally; no camera frames or uploaded QR photographs leave the device.
export function OrderCamera({fr,onCode,onClose,invoice=false}:{fr:boolean;invoice?:boolean;onCode:(code:string)=>void;onClose:()=>void}) {
  const t=(f:string,e:string)=>fr?f:e;
  const video=useRef<HTMLVideoElement>(null), stream=useRef<MediaStream|null>(null), callback=useRef(onCode);
  const [error,ErrorMessage]=useState(''),[ready,Ready]=useState(false),[facing,Facing]=useState<'environment'|'user'>('environment');
  const completed=useRef(false), mounted=useRef(true); callback.current=onCode;
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const decode=(source:CanvasImageSource,width:number,height:number)=>{
    const canvas=document.createElement('canvas');const scale=Math.min(1,960/Math.max(width,height));canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
    const ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx)return null;
    ctx.drawImage(source,0,0,canvas.width,canvas.height);const pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
    return jsQR(pixels.data,pixels.width,pixels.height,{inversionAttempts:'attemptBoth'})?.data||null;
  };
  const accept=(raw:string|null)=>{if(!raw||completed.current||!mounted.current)return false;const code=invoice ? (/^INV-[A-Z0-9-]{1,60}$/i.test(raw.trim()) ? raw.trim().toUpperCase() : null) : parseOrderScan(raw);if(!code){ErrorMessage(invoice?t("Utilisez le QR du reçu ou de la facture.","Use a receipt or invoice QR."):t('QR non reconnu. Utilisez un QR de commande Diallo & Frères.','Unrecognized QR. Use a Diallo & Frères order QR.'));return false;}completed.current=true;stream.current?.getTracks().forEach(track=>track.stop());callback.current(code);return true;};
  useEffect(()=>{
    let disposed=false;let timer:ReturnType<typeof setTimeout>|undefined;let acquired:MediaStream|undefined;Ready(false);ErrorMessage('');
    const tick=()=>{if(disposed||completed.current)return;const v=video.current;if(v?.videoWidth&&v.readyState>=2){try{if(accept(decode(v,v.videoWidth,v.videoHeight)))return;}catch{}}timer=setTimeout(tick,220);};
    async function start(){try{if(!window.isSecureContext||!navigator.mediaDevices?.getUserMedia)throw Error(t('La caméra en direct exige HTTPS. Vous pouvez choisir une photo ou saisir la référence.','Live camera requires HTTPS. Choose a photo or type the reference instead.'));
      acquired=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:facing},width:{ideal:1280},height:{ideal:720}}});if(disposed||completed.current){acquired.getTracks().forEach(track=>track.stop());return;}stream.current=acquired;if(!video.current)throw Error('Camera unavailable');video.current.srcObject=acquired;await video.current.play();if(!disposed){Ready(true);tick();}
    }catch(e){acquired?.getTracks().forEach(track=>track.stop());if(!disposed)ErrorMessage(e instanceof Error&&e.name==='NotAllowedError'?t('Autorisez la caméra dans les paramètres du navigateur.','Allow camera access in browser settings.'):e instanceof Error?e.message:t('Caméra indisponible','Camera unavailable'));}}
    void start();return()=>{disposed=true;if(timer)clearTimeout(timer);acquired?.getTracks().forEach(track=>track.stop());if(stream.current===acquired)stream.current=null;};
  },[facing]);
  async function photo(file?:File){if(!file)return;ErrorMessage('');if(file.size>15*1024*1024){ErrorMessage(t('Photo trop volumineuse (15 Mo maximum).','Photo too large (15 MB maximum).'));return;}const url=URL.createObjectURL(file);try{const img=new Image();img.src=url;await img.decode();if(!accept(decode(img,img.naturalWidth,img.naturalHeight)))ErrorMessage(t('QR introuvable ou invalide. Réessayez avec une photo nette.','No valid QR found. Try a clear photo.'));}catch{ErrorMessage(t('Impossible de lire cette photo.','Unable to read this photo.'));}finally{URL.revokeObjectURL(url);}}
  return <div className="border rounded-xl p-3 space-y-3" role="region" aria-label={t('Scanner par caméra','Camera scanner')}><div className="flex justify-between items-center"><b><Camera className="inline mr-2 h-5 w-5"/>{invoice?t("Scanner un reçu ou une facture","Scan a receipt or invoice"):t('Scanner une commande','Scan an order')}</b><Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label={t('Fermer','Close')}><X/></Button></div><div className="relative bg-slate-900 rounded-lg overflow-hidden aspect-video"><video ref={video} autoPlay muted playsInline className="w-full h-full object-contain"/><div className="absolute inset-[18%] border-2 border-white/80 rounded-xl pointer-events-none"/></div><p className="text-sm">{ready?t('Placez le QR dans le cadre.','Position the QR inside the frame.'):t('Autorisez la caméra ou choisissez une photo.','Allow camera access or choose a photo.')}</p>{error&&<p role="alert" className="text-sm text-destructive">{error}</p>}<div className="flex flex-wrap gap-2"><Button type="button" variant="outline" onClick={()=>Facing(v=>v==='environment'?'user':'environment')}>{t('Changer de caméra','Switch camera')}</Button><label className="inline-flex cursor-pointer items-center border rounded-md px-3 py-2 text-sm">{t('Lire une photo','Scan a photo')}<input type="file" accept="image/*" className="sr-only" onChange={e=>{void photo(e.target.files?.[0]);e.target.value='';}}/></label></div></div>;
}
