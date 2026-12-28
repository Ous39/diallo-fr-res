import { logoData } from "./receipt-brand.ts";
import QRCode from "qrcode";
import fs from "node:fs";
import path from "node:path";

const logo = ["dist/public/logo.png","client/public/logo.png"].map(file=>path.resolve(file)).find(file=>fs.existsSync(file));
const defaultLogo = logo ? "data:image/png;base64," + fs.readFileSync(logo).toString("base64") : "";

export function publicShopUrl(value?:string) {
  if (!value) return null;
  try {
    const url = new URL(value);
    const host=url.hostname.replace(/\.$/,"");
    if (url.protocol!=="https:" || url.username || url.password || !host.includes(".") ||
      /(?:^|\.)(localhost|local)$|^(?:127|10|0)\.|^192\.168\.|^169\.254\.|^172\.(?:1[6-9]|2\d|3[01])\./i.test(host)) return null;
    return url.origin+"/shop";
  } catch {return null;}
}

export function posterSvg(url:string|null,business:{name?:string;logoUrl?:string;address?:string}={}) {
  const logoUrl=logoData(business.logoUrl)||defaultLogo;
  const escape=(value:string)=>value.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
  const name=(business.name || "Diallo & Frères").slice(0,65).toUpperCase();
  const address=business.address || "Quincaillerie générale · Sangalkam";
  const qr=QRCode.create(url || "APERÇU / PREVIEW", {errorCorrectionLevel:"Q"}).modules;
  const side=qr.size+8;
  const d:string[]=[];
  for(let row=0;row<qr.size;row++) for(let col=0;col<qr.size;col++)
    if(qr.get(row,col)) d.push(`M${col+4} ${row+4}h1v1h-1z`);
  const caption=url ? new URL(url).host+"/shop" : "APERÇU  /  PREVIEW";
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 840 1188" width="840" height="1188" font-family="Arial, sans-serif" fill="#112e50" text-anchor="middle">
    <title>${escape(name)} · Commande rapide</title>
    <rect width="840" height="1188" fill="white"/>
    <rect x="20" y="20" width="800" height="1148" rx="27" fill="none" stroke="#154779" stroke-width="4"/>
    <rect x="340" y="16" width="160" height="12" rx="6" fill="#eaaa36"/>
    ${logoUrl?`<image x="360" y="53" width="120" height="120" xlink:href="${logoUrl}"/>`:""}
    <text x="420" y="232" font-weight="800" font-size="${Math.min(55,Math.floor(1020/name.length))}">${escape(name)}</text>
    <text x="420" y="274" font-size="21" letter-spacing="2">${escape(address.slice(0,46).toUpperCase())}</text>
    <path d="M330 310h180" stroke="#eaaa36" stroke-width="6" stroke-linecap="round"/>
    <text x="420" y="372" font-size="37" font-weight="bold">Scannez pour commander plus vite</text>
    <text x="420" y="412" font-size="24" fill="#385574">Scan to order faster</text>
    <path d="M166 532v-56q0-24 24-24h56 M594 452h56q24 0 24 24v56 M674 880v56q0 24-24 24h-56 M246 960h-56q-24 0-24-24v-56" stroke="#154779" fill="none" stroke-width="9" stroke-linecap="round"/>
    <svg x="170" y="456" width="500" height="500" viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges">
      <path d="${d.join("")}" fill="#000"/>
    </svg>
    ${url?"":'<rect x="180" y="665" width="480" height="82" rx="9" fill="#f8be52"/><text x="420" y="717" font-size="32" font-weight="bold">APERÇU / PREVIEW</text>'}
    <text x="420" y="1016" font-weight="bold" font-size="24">SCANNEZ · CHOISISSEZ · COMMANDEZ</text>
    <text x="420" y="1064" font-size="21">Aucun compte nécessaire · No account needed</text>
    <text x="420" y="1118" font-size="${Math.min(24,Math.floor(1140/caption.length))}" fill="#154779" font-weight="bold">${caption.replaceAll("&","&amp;").replaceAll("<","&lt;")}</text>
  </svg>`;
}

export function posterPage(svg:string,ready:boolean,paper:"A3"|"A4") {
  return `<!DOCTYPE html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Diallo &amp; Frères · QR boutique</title>
  <style>@page{size:${paper} portrait;margin:8mm}body{background:#eaf0f7;margin:0;color:#153654;font:15px system-ui;text-align:center}nav{padding:18px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap}a,button{padding:12px;font:inherit;border-radius:9px;background:#154779;color:white;text-decoration:none;border:0;cursor:pointer}p{margin:0 auto 16px;padding:12px;background:#fff0ca;max-width:650px}main{width:min(100%,680px);margin:auto}main>svg{width:100%;height:auto;display:block}@media print{nav,p{display:none}body{background:white}main{width:100%}main>svg{height:${paper==="A3"?"402":"279"}mm}}</style>
  <nav>${ready?'<a href="?paper=a4">A4</a><a href="?paper=a3">A3</a><button onclick="window.print()">Imprimer / PDF · '+paper+'</button><a href="?format=png">PNG</a><a href="?format=svg">SVG</a>':""}</nav>
  ${ready?"":'<p>Affiche de démonstration · Preview only<br>Configurez PUBLIC_APP_URL avec le domaine HTTPS de la boutique.<br>Set PUBLIC_APP_URL to the shop’s HTTPS domain to enable printing.</p>'}
  <main>${svg}</main></html>`;
}
