# Receipt and checkout guide · 1.0.0-rc.8

## Set up the shop

1. Sign in as an administrator or Back Desk user. Open **Settings → Preferences → Receipt & Business Details**.
2. Choose a PNG, JPEG or WebP logo up to 5 MB. The browser resizes the file and the server saves a raster PNG. A white or transparent background works best on thermal paper. **Restore default logo** returns to the bundled logo after saving.
3. Choose 58 mm, 80 mm or 88 mm thermal paper, or an A4 invoice. Save the settings. The default print format is 88 mm. Existing stores keep their previous PDF layout until receipt settings are saved.
4. Reload any open public shop tab. The shop logo appears on the storefront, QR poster, guest order ticket, printed documents, receipt images and PDFs. These settings apply across branches.
5. Set the shop phone number with its country code. Configure `PUBLIC_APP_URL` with the live HTTPS origin before issuing customer links or printing the ordering poster. Local setup continues to use a poster preview.

## Print and share

- Select **Print** on an invoice or order. The POS loads an in-page preview and asks the browser to print. If the browser requires another tap, use **Print** in the preview. The PDF download is also available there. Select matching paper in the printer driver. Check scaling, margins and QR readability with a test receipt.
- The staff share dialog supports WhatsApp text, PDF and PNG. Use the file selector for the desired attachment. Compatible devices show their native share sheet. Other browsers download the file.
- A guest can download the order PNG or share it with the shop. The private tracking code stays separate from the QR, image and message. Keep the code for later tracking, especially before clearing browser data. WhatsApp text links cannot attach a local file automatically. Attach the saved PNG manually when native file sharing is unavailable. Some receiving apps drop captions.
- Page search opens with Ctrl+K or Command+K. Switching between New sale and New order starts a fresh checkout. Finish the current cart before changing pages.

## Calculation and inventory safeguards

Amounts use integer hundredths and half-up rounding on each line. Discounts apply after summing rounded lines. Cash change is excluded from revenue. The server rejects invalid precision, credit over the configured limit, and invoice corrections below the amount already paid.

Posted sales with stock allocations and order-linked invoices remain locked. Correcting an eligible historical invoice locks the invoice, customers and batches. Stock, items, balances and the invoice update in one transaction. A successful correction records stock allocations and locks the invoice. Missing capacity or insufficient stock cancels the entire correction. Existing records are never recalculated simply by installing this release.

## Local verification

Run `npm test`, `npm run check`, `npm run build` and `node --import tsx script/verify-receipts.ts`. The receipt check uses Chromium with synthetic data and simulated share and print calls. Physical printers and messaging apps require device checks.

## Verification record · 26 December 2026

The integration checks used an isolated PostgreSQL database, synthetic products and orders, and a local build. No production sales, customers or payments were read or changed during these checks.

| Area | Result |
| --- | --- |
| Arithmetic | Per-line rounding, discounts, cash change, existing customer credit and credit limit boundaries passed. |
| Historical corrections | A reduced invoice below the recorded payment was rejected. Insufficient inventory rolled back. Correcting a 120.00 invoice with 60.00 paid to 95.99 left 35.99 on both the invoice and customer account. |
| Orders | Retrying an order, a deposit and a final payment did not duplicate them. Pickup was blocked before payment. Two simultaneous attempts to sell the last stock yielded one sale. |
| Reconciliation | The 18 queries in `script/audit-financial.mjs` returned zero discrepancies on the test database. Checks on empty tables cannot validate a real settlement or supplier balance. |
| Navigation | Page search switched between new sale, new order and both lists without a document reload. Escape canceled a centered language change. |
| Printing | Both authenticated print routes loaded in the POS. The browser print call was simulated. The layout check covered English at 1100 px and French at 320 px. |
| Files | Chromium generated real A4 and thermal PDFs and PNGs. A guest ticket contained the uploaded logo color and an itemized message without its private token. File handoff used a simulated share sheet. |
| Public links | Sale and order links were checked using a simulated domain. Live domain routing, physical paper output and third-party app delivery remain device or deployment checks. |
