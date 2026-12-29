// Keep the File in every native payload, including targets that only accept files.
export function attachmentPayload(file:File, title:string, text:string):ShareData|null {
  if(typeof navigator.share!=="function" || typeof navigator.canShare!=="function")return null;
  const files=[file];
  for(const payload of [{files,title,text},{files}]) {
    try { if(navigator.canShare(payload))return payload; } catch { /* unsupported payload */ }
  }
  return null;
}
export function saveAttachment(file:File){
  const url=URL.createObjectURL(file);
  const a=document.createElement("a");
  a.href=url;
  a.download=file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
}
/** Lets a computer paste the picture into WhatsApp, which cannot receive a file from a web address. */
export async function copyImage(file:File|undefined):Promise<boolean> {
  if(file?.type!=="image/png" || typeof ClipboardItem==="undefined" || !navigator.clipboard?.write)return false;
  try { await navigator.clipboard.write([new ClipboardItem({"image/png":file})]); return true; } catch { return false; }
}
