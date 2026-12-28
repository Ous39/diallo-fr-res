import puppeteer from "puppeteer";
import { htmlText, type ExportTable } from "./report-export";

export async function generateReportPDF(title: string, period: string, tables: ExportTable[], fr: boolean): Promise<Buffer> {
  const browser = await puppeteer.launch({
    headless: true,
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || process.env.CHROME_BIN || undefined,
  });
  try {
    const page = await browser.newPage();
    await page.setJavaScriptEnabled(false);
    const sections = tables.map(({title, headers, rows}) => `
      <h2>${htmlText(title)}</h2>
      <table><thead><tr>${headers.map(h => "<th>" + htmlText(h) + "</th>").join("")}</tr></thead>
      <tbody>${rows.map(row => "<tr>" + row.map(value => "<td>" + htmlText(value) + "</td>").join("") + "</tr>").join("")}</tbody></table>
    `).join("");
    await page.setContent(`<!doctype html><html lang="${fr ? "fr" : "en"}"><head>
      <meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
      <title>${htmlText(title)}</title><style>
        body { font:12px/1.45 Arial,sans-serif; color:#1b3047; }
        header { border-bottom:3px solid #174d85; padding-bottom:12px; }
        header strong { font-size:16px; } header small { float:right; font-size:12px; }
        h1 { margin:10px 0 2px; color:#174d85; } h2 { font-size:15px; margin:20px 0 6px; break-after:avoid; }
        table { width:100%; border-collapse:collapse; font-size:11px; }
        tr { break-inside:avoid; } tr:nth-child(even) { background:#f3f7fa; }
        th,td { text-align:left; padding:6px; overflow-wrap:anywhere; border-bottom:1px solid #dce6ee; }
        th { background:#174d85; color:white; } td:last-child,th:last-child { text-align:right; }
      </style></head><body><header><small>Sangalkam, Sénégal · XOF</small>
      <strong>Diallo &amp; Frères</strong><h1>${htmlText(title)}</h1>${htmlText(period)}</header>
      ${sections || (fr ? "Aucune donnée pour cette période." : "No data for this period.")}</body></html>`,
      {waitUntil:"load"});
    return Buffer.from(await page.pdf({
      format: "A4", printBackground: true, landscape: tables.some(table => table.headers.length > 7),
      displayHeaderFooter: true, headerTemplate: "<span></span>",
      footerTemplate: '<div style="font-size:9px;width:100%;text-align:center">Diallo &amp; Frères · <span class="pageNumber"></span> / <span class="totalPages"></span></div>',
      margin: {top:"12mm",right:"12mm",bottom:"16mm",left:"12mm"},
    }));
  } finally {
    await browser.close();
  }
}
