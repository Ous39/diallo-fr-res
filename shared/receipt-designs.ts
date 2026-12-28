import type { ReceiptStyle } from "./receipt-content.ts";

// Only the selected stylesheet enters the print document. Structure and rules
// also distinguish the designs when a thermal printer removes all colour.
export const designCss:Record<ReceiptStyle,string> = {
  classic: `
    .document-title {margin-top:12px;padding:8px 0;border-block:1px dashed}
    .document-title h2 {margin-top:0}
    .customer {border:0;margin-top:0}
    .status {border-radius:6px}
  `,
  studio: `
    main {--accent:#096658;color:#133634;border-top:6px solid var(--accent)}
    header {display:flex;flex-wrap:wrap;align-items:center;gap:10px;text-align:left}
    header img {width:48px;height:48px;object-fit:contain;margin:0}
    header .identity {flex:1 1 120px}
    header h1 {color:var(--accent);letter-spacing:-.03em}
    .document-title {width:100%;padding:10px;background:#e5f5f0;border-radius:8px;border-left:4px solid var(--accent)}
    .document-title h2 {margin:0 0 3px}
    .customer {border-top:0;margin-top:0}
    .items>strong,.status {color:var(--accent)}
    .items,.totals,footer {border-top:1px solid #a1c7bc}
    .total {color:var(--accent);font-size:1.3em;margin-bottom:8px}
    .status {padding:6px 12px;border-radius:18px;width:fit-content;margin:12px auto 0;background:#e5f5f0}
    .thanks {font-weight:600}
  `,
  compact: `
    main {font-family:"Courier New",monospace;line-height:1.2;color:#131313}
    header img {max-height:36px;margin-bottom:3px}
    h1 {font-size:17px}
    .document-title h2 {font-size:14px;margin:5px 0 2px}
    .identity div,.document-title div,footer,small {font-size:11px}
    section,.totals,footer {padding-top:5px;margin-top:6px}
    .items li {padding:4px 0;border:0}
    .row {margin:1px 0}
    .total {border-block:1px solid;padding-block:3px;margin-bottom:4px}
    .status {border:0;padding:0;margin:4px 0 0;text-transform:uppercase}
    .receipt-qr svg {width:78px;height:78px}
    .receipt-qr {margin-bottom:2px}
  `,
  ledger: `
    main {color:#172f56}
    header {text-align:left}
    header img {max-height:42px;margin:0 0 8px}
    .document-title {border-top:3px solid;margin-top:10px;padding-top:6px}
    .document-title h2 {margin:0 0 3px}
    .customer {border:0;border-left:3px solid #577aa4;padding:4px 8px;background:#eff4fb}
    .items {border:0;padding:0}
    .items>strong {display:block;text-transform:uppercase;letter-spacing:.07em;font-size:.88em;border-block:1px solid;padding:6px;background:#eff4fb}
    .items li {position:relative;padding:8px 5px 5px 27px}
    li:nth-child(even) {background:#f4f7fb}
    .line-index {position:absolute;top:9px;left:4px;font-size:10px;font-weight:bold;color:#516581}
    .totals {border-top:2px solid}
    .status {text-align:right;border:0;border-bottom:2px solid;padding:3px 0 6px}
    footer {display:flex;flex-wrap:wrap;align-items:center;gap:8px;border:0}
    .thanks {flex:1 1 100px;text-align:left}
    .receipt-qr {max-width:112px}
  `,
  heritage: `
    main {color:#492f21;font-family:Georgia,"Times New Roman",serif}
    header {padding:10px 0;border-block:4px double #966535}
    h1 {font-size:23px;font-weight:normal;letter-spacing:.025em}
    .document-title h2 {text-transform:uppercase;letter-spacing:.04em;font-size:15px}
    .customer {text-align:center;border:0;padding:0}
    .items {border-top:1px solid #966535}
    .items>strong {display:block;text-align:center;font-variant:small-caps;font-size:1.12em}
    .items li {border-bottom:1px dotted #baa285}
    .totals {border-top:4px double #966535}
    .total {font-size:1.3em}
    .status {border:0;font-size:1.12em;font-style:italic;padding:0}
    footer {border-top:4px double #966535}
    .thanks {font-style:italic;font-size:14px}
  `
};
