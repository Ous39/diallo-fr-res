import { PNG } from "pngjs";

const prefix = "data:image/png;base64,";
export const paperFormats = ["58mm","80mm","88mm","A4"] as const;
export function receiptFormat(value?:string) {
  return paperFormats.find(format=>format===value);
}

export function logoData(value?:string) {
  if(!value || value.length>150000 || !value.startsWith(prefix)) return;
  if(/^iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(value.slice(prefix.length))) return value;
}

// Accept only a bounded raster. Re-encode pixels so no metadata survives the upload.
export function cleanLogo(value:string) {
  if(value==="")return "";
  try {
    if(!logoData(value))return;
    const bytes=Buffer.from(value.slice(prefix.length),"base64");
    if(bytes.toString("ascii",12,16)!=="IHDR" || bytes.readUInt32BE(16)>512 || bytes.readUInt32BE(20)>512) return;
    const pixels=PNG.sync.read(bytes);
    return logoData(prefix+PNG.sync.write(pixels).toString("base64"));
  } catch {return;}
}
