import React, { useRef, useState } from 'react';
import { Upload, Loader2, X, ImageOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { t } from '@/lib/language';

interface ImageUploaderProps {
  value?: string;
  onChange: (url: string) => void;
  onBusyChange?: (busy: boolean) => void;
  disabled?: boolean;
}

// Re-encode supported phone photos in the browser, reducing dimensions and stripping metadata.
// The server independently checks size and file signature.
async function prepareImage(file: File): Promise<Blob> {
  if (!['image/jpeg','image/png','image/webp'].includes(file.type.toLowerCase())) throw new Error(t('Choisissez une image JPEG, PNG ou WebP.'));
  if (file.size > 20 * 1024 * 1024) throw new Error(t('Image trop volumineuse (20 Mo maximum avant compression).'));
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight || img.naturalWidth * img.naturalHeight > 48_000_000) throw new Error(t('Dimensions de l’image non prises en charge.'));
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth,img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1,Math.round(img.naturalWidth*scale));
    canvas.height = Math.max(1,Math.round(img.naturalHeight*scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(t('Impossible de préparer l’image.'));
    ctx.drawImage(img,0,0,canvas.width,canvas.height);
    const blob = await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/webp',0.85));
    if (!blob || blob.size > 5*1024*1024) throw new Error(t('Image trop volumineuse après compression.'));
    return blob;
  } finally { URL.revokeObjectURL(url); }
}

export function ImageUploader({value,onChange,onBusyChange,disabled}:ImageUploaderProps) {
  const [busy,setBusy] = useState(false);
  const [failedUrl,setFailedUrl] = useState('');
  const [error,setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const running = useRef(false);
  const {toast} = useToast();
  async function handleFileChange(e:React.ChangeEvent<HTMLInputElement>) {
    const file=e.target.files?.[0];
    if (!file || running.current || disabled) return;
    running.current=true; setBusy(true); onBusyChange?.(true); setError('');
    try {
      const blob=await prepareImage(file);
      const response=await fetch('/api/objects/product-image',{method:'POST',headers:{'Content-Type':blob.type},body:blob,credentials:'same-origin'});
      const data=await response.json().catch(()=>null);
      if (!response.ok || !data?.url) throw new Error(data?.message || `HTTP ${response.status}`);
      onChange(data.url); setFailedUrl('');
      toast({title:t('Image téléversée'),description:t('Enregistrez le produit pour confirmer la modification.')});
    } catch(err) {
      const message=err instanceof Error?err.message:t('Échec du téléversement');
      setError(message); toast({variant:'destructive',title:t('Échec du téléversement'),description:message});
    } finally {
      running.current=false;setBusy(false);onBusyChange?.(false);if(input.current)input.current.value='';
    }
  }
  return <div className="space-y-3">
    {value && <div className="relative w-40 h-40 rounded-lg border overflow-hidden bg-muted grid place-items-center">
      {failedUrl===value ? <ImageOff aria-label={t('Image indisponible')} className="h-10 w-10 text-muted-foreground"/> : <img src={value} alt={t('Photo du produit')} className="w-full h-full object-contain" referrerPolicy="no-referrer" onError={()=>setFailedUrl(value)}/>}
      <Button type="button" variant="destructive" size="icon" className="absolute top-1 right-1 h-8 w-8" aria-label={t('Supprimer la photo')} disabled={busy||disabled} onClick={()=>{onChange('');setError('');}}><X className="h-4 w-4"/></Button>
    </div>}
    <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" onChange={handleFileChange} className="hidden" disabled={busy||disabled}/>
    <Button type="button" variant="outline" disabled={busy||disabled} onClick={()=>input.current?.click()} data-testid="button-upload-image">
      {busy?<Loader2 className="h-4 w-4 mr-2 animate-spin"/>:<Upload className="h-4 w-4 mr-2"/>}{busy?t('Téléversement…'):value?t('Changer la photo'):t('Ajouter une photo')}
    </Button>
    <p className="text-xs text-muted-foreground">JPEG · PNG · WebP — {t('Compression automatique')}</p>
    {error&&<p role="alert" className="text-sm text-destructive break-words">{error}</p>}
  </div>;
}
