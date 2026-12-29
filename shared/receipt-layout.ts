import QRCode from "qrcode";
import { receiptView, receiptStyle, fullyPaid, type ReceiptData, type ReceiptLanguage } from "./receipt-content.ts";
import { designCss } from "./receipt-designs.ts";

export type ReceiptOptions = {paperWidth?: "standard" | "88mm" | "80mm" | "58mm" | "A4"; autoPrint?: boolean; controls?: boolean; publicLink?: string; lang?: ReceiptLanguage};

function escapeHtml(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"}[ch]!));
}

// Keep the four-module quiet zone intact, even on narrow thermal printers.
// Only the printed reference is encoded. No phone, session, or tracking token.
function receiptQr(reference: string, label: string) {
  if (!reference || reference.length > 100) return "";
  const {modules} = QRCode.create(reference, {errorCorrectionLevel:"M"});
  const side = modules.size + 8;
  const path: string[] = [];
  for (let row=0; row<modules.size; row++) {
    for (let col=0; col<modules.size; col++) {
      if (modules.get(row,col)) path.push(`M${col+4} ${row+4}h1v1h-1z`);
    }
  }
  return `<div class="receipt-qr"><svg role="img" aria-label="${label}" xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="white"/><path fill="black" d="${path.join("")}"/></svg><small>${label}</small></div>`;
}

export function receiptMarkup(data: ReceiptData, options: ReceiptOptions = {}, fallbackLogo=""): string {
  const lang = options.lang ?? "fr";
  const v = receiptView(data,lang);
  const {tr} = v;
  const esc = escapeHtml;
  const b = data.businessProfile;
  const brand = b?.logoUrl || fallbackLogo;
  const style = receiptStyle(b?.receiptStyle) ?? "classic";
  const paper = options.paperWidth || b?.receiptFormat || "standard";
  const thermal = paper.endsWith("mm");
  const width = {"58mm":"54mm","80mm":"74mm","88mm":"80mm","A4":"180mm",standard:"111.125mm"}[paper];
  const profile = [b?.tagline,b?.address,[b?.phone,b?.phoneSecondary].filter(Boolean).join(" / "),b?.email,b?.legalRegistration].filter(Boolean);
  const footer = [b?.footerLine1 || "Merci pour votre confiance !", b?.footerLine2 || "Quincaillerie générale"]
    .map(line => lang === "fr" ? line : line === "Merci pour votre confiance !" ? "Thank you for your business!" : line === "Quincaillerie générale" ? "General hardware store" : line);
  const controls = options.controls || options.autoPrint;
  // Customers opening their link can send the receipt on as an image, or keep it.
  const link = options.publicLink ? esc(options.publicLink) : "", query = lang === "en" ? "?lang=en" : "", save = query ? "&amp;download=1" : "?download=1";
  const file = v.number.replace(/[^A-Za-z0-9_-]/g, "_") + ".png";
  const publicBar = link && controls ? `<nav class="bar"><button id="share" type="button" data-image="${link}/image.png${query}" data-file="${esc(file)}" data-title="${esc(v.heading + " " + v.number)}" hidden>${tr("Partager","Share")}</button>
    <a href="${link}/image.png${query}${save}" download>${tr("Image PNG","PNG image")}</a><a href="${link}/receipt.pdf${query}${save}" download>PDF</a><button id="print" class="plain" type="button">${tr("Imprimer","Print")}</button></nav>` : "";
  return `<!doctype html><html lang="${lang}"><head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  ${link ? `<meta property="og:type" content="website"><meta property="og:title" content="${esc(v.heading)} ${esc(v.number)}"><meta property="og:site_name" content="${esc(v.business)}">
  <meta property="og:description" content="${esc(v.status)}"><meta property="og:url" content="${link}"><meta property="og:image" content="${link}/image.png${query}"><meta property="og:image:type" content="image/png">` : ""}
  <title>${esc(v.heading)} ${esc(v.number)} · ${esc(v.business)}</title>
  <style>
    * {box-sizing:border-box}
    body {margin:0; background:${controls ? "#edf1f5" : "white"}; color:#121c2b; font:14px/1.36 Arial,sans-serif}
    nav {padding:12px;text-align:center}
    button {border:0;border-radius:8px;background:#174d85;color:white;padding:12px 24px;font-weight:bold;font-size:16px;cursor:pointer}
    .bar {position:sticky;top:0;z-index:2;display:flex;flex-wrap:wrap;gap:8px;justify-content:center;background:#fff;box-shadow:0 1px 8px #14283f1f;margin-bottom:14px;padding:10px 12px}
    .bar :is(a,button) {flex:1 1 auto;max-width:190px;min-height:46px;display:grid;place-items:center;padding:0 14px;border-radius:10px;font:600 15px Arial,sans-serif;text-decoration:none;color:#174d85;background:#eaf1f9}
    .bar #share {flex-basis:100%;max-width:404px;background:#08794b;color:#fff}
    .bar [hidden] {display:none}
    [data-receipt-root] {width: 420px;max-width:100%;background:white;margin:0 auto;padding:18px;overflow-wrap:anywhere}
    .receipt-qr {margin:0 auto 8px;break-inside:avoid}
    .receipt-qr svg {display:block;margin:auto}
    @media print {.receipt-qr svg {width:21mm;height:21mm}}
    header,footer {text-align:center;break-inside:avoid}
    header img {max-width:104px;max-height:65px;display:block;margin:0 auto 5px}
    h1 {font-size:20px;margin:0 0 4px;line-height:1.2}
    h2 {font-size:16px;margin:10px 0 2px}
    small, header div,footer {font-size:12px}
    section,.totals,footer {border-top:1px dashed currentColor;margin-top:11px;padding-top:9px}
    section,.totals,li {break-inside:avoid}
    ul {padding:0;margin:0;list-style:none}
    li {padding:8px 0;border-bottom:1px solid #ccd2d8}
    li:last-child {border:0;padding-bottom:0}
    .row {display:flex;justify-content:space-between;gap:8px;margin:3px 0;align-items:baseline}
    .row>* {min-width:0}
    .value {text-align:right;font-variant-numeric:tabular-nums;flex-shrink:0;max-width:65%}
    .total {font-size:1.15em;font-weight:bold}
    .status {text-align:center;border:1px solid currentColor;font-weight:bold;padding:6px;margin-top:10px}
    .identity, .document-title {min-width:0}
    header img {max-width:min(100%,104px)}
    .row {flex-wrap:wrap;gap:2px 8px}
    .value {margin-left:auto}
    .items {break-inside:auto}
    .items>strong {break-after:avoid}
    ${designCss[style]}
    @page {${paper==="A4"?"size:A4 portrait;margin:14mm":"margin:0"}}
    ${thermal ? `[data-receipt-root]{width:${width};padding:10px;font-size:12px}` : ""}
    ${paper==="58mm" ? ".row{flex-wrap:wrap;gap:2px}.value{max-width:100%;margin-left:auto}" : ""}
    ${paper==="A4" ? "[data-receipt-root]{width:680px}li{padding:12px 0}h1{font-size:24px}" : ""}
    @media print {
      nav {display:none}
      body {background:white;color:black;font-size:${thermal ? "12px" : "14px"}}
      [data-receipt-root] {width: ${width};padding:${thermal ? "3mm 2mm" : "18px"}}
      header img {max-height:12mm}
      h1 {font-size:17px} h2 {font-size:14px} header div,footer,small {font-size:11px}
      li {padding:5px 0}
      main * {box-shadow:none}
      ${thermal?'main,main * {color:black!important;border-color:black!important;background:white!important}':''}
    }
  </style></head><body>
  ${publicBar || (controls ? `<nav><button id="print" type="button">${tr("Imprimer","Print")}</button></nav>` : "")}
  <main data-receipt-root data-style="${style}">
    <header>
      ${brand ? `<img alt="" src="${esc(brand)}">` : ""}
      <div class="identity"><h1>${esc(v.business)}</h1>
      ${profile.map(line => "<div>" + esc(line) + "</div>").join("")}
      </div>
      <div class="document-title"><h2>${v.heading} ${esc(v.number)}</h2>
      ${v.orderRef ? "<b>" + esc(v.orderRef) + "</b>" : ""}
      <div>${esc(v.date)}</div></div>
    </header>
    <section class="customer">${tr("Client","Customer")} · <b>${esc(v.customer)}</b>
    ${data.employee?.name ? `<div><small>${tr("Servi par","Served by")} · ${esc(data.employee.name)}</small></div>` : ""}</section>
    <section class="items"><strong>${tr("Articles","Items")} · XOF</strong>
    <ul>${v.lines.map((line,index) => `<li>${style==="ledger"?'<span class="line-index">'+String(index+1).padStart(2,"0")+'</span>':""}<b>${esc(line.name)}</b><div class="row"><span>${esc(line.detail)}</span><b class="value">${esc(line.total)}</b></div></li>`).join("")}</ul></section>
    <div class="totals">
      ${v.totals.map(([label,value]) => `<div class="row${label==="Total"?" total":""}"><span>${esc(label)}</span><b class="value">${esc(value)}</b></div>`).join("")}
      <div class="status">${esc(v.status)}</div>
    </div>
    <footer>${receiptQr(data.order?.orderNumber || v.number, data.order
      ? (lang === "fr" ? "Référence de commande" : "Order reference")
      : fullyPaid(data.sale) ? tr("Référence du reçu","Receipt reference") : tr("Référence de facture","Invoice reference"))}<div class="thanks">${footer.map(esc).join("<br>")}</div></footer>
  </main>
  ${controls ? `<script>
    document.getElementById("print").addEventListener("click", () => window.print());
    ${link ? `const share = document.getElementById("share");
    // The image is loaded first: phones only open their share menu right after a tap.
    if (navigator.canShare) fetch(share.dataset.image).then(answer => { if (!answer.ok) throw Error(); return answer.blob(); }).then(blob => {
      const data = { files: [new File([blob], share.dataset.file, { type: "image/png" })], title: share.dataset.title };
      if (!navigator.canShare(data)) return;
      share.hidden = false;
      share.addEventListener("click", () => navigator.share(data).catch(() => {}));
    }).catch(() => {});` : ""}
    ${options.autoPrint ? 'window.addEventListener("load", async () => { await document.fonts.ready; requestAnimationFrame(() => setTimeout(() => window.print(), 80)); }, {once:true});' : ""}
  </script>` : ""}
  </body></html>`;
}

/** Shown when a receipt link is wrong or older than its limit. */
export const missingReceiptPage = () => `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Diallo &amp; Frères</title>
<style>body{font:17px/1.5 Arial,sans-serif;color:#1b3047;text-align:center;padding:18vh 24px;margin:0}h1{font-size:22px}p{max-width:360px;margin:8px auto}a{color:#174d85}</style></head>
<body><h1>Ce lien n’est plus valide</h1><p>Demandez un nouveau reçu à la boutique.</p><p><small>This receipt link is no longer valid. Ask the shop for a new one.</small></p><p><a href="/shop">Diallo &amp; Frères</a></p></body></html>`;
