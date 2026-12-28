# Diallo & Frères POS 1.0.0-rc.4

## Print and share a sale or order

Choose **Print** or **Share** after checkout, in the sales list, on a sale, or on an order’s details page. The sales list uses printer and share icons. Before payment the order ticket shows the order number and says it is not proof of payment. After conversion, the invoice includes the order number, recorded payments and current balance. Check the updated balance after posting a deposit or collecting a remaining payment.

- **Print** opens a printable page and requests the print dialog once. If automatic printing is blocked, press the Print button on that page. Select the physical printer and paper in the system dialog. The thermal layout defaults to 80 mm of content width on 88 mm stock and shrinks to fit narrower printable areas. For standard paper the receipt preview also accepts `paper=standard`. The app cannot silently print or choose the printer.
- **Share → Open WhatsApp** opens an editable draft. Confirm the recipient and send in WhatsApp. Clear the number to use the WhatsApp contact picker. A nine-digit local number uses Senegal’s +221 prefix. For other countries, include the country code. Placeholder numbers like 0000000 are left blank.
- **Share PDF** opens the system share sheet on a compatible device. Choose WhatsApp there to send the PDF as a file. The download icon saves a copy. Browsers without file sharing offer **Download PDF**. Attach the saved file in the app of your choice.
- The compact dialog removes the separate message editor, image preparation, email, SMS, link and text controls. Print is available beside Share. The till no longer sends WhatsApp messages automatically.

## Local and hosted installations

Local stores can share an itemized message or PDF. Very long baskets use a summary in the WhatsApp draft. Use PDF for the complete item list. When a public origin and receipt secret are configured, the WhatsApp draft includes a signed, time-limited customer link. Anyone with that link can view the document until it expires. The link shows current payment information when opened. Use a PDF to preserve the figures at the time of sharing.

Use a reachable HTTPS origin for `PUBLIC_APP_URL` in production and keep signing secrets private. PDF creation requires a working Chromium installation on the application server. If the browser is installed separately, configure `PUPPETEER_EXECUTABLE_PATH` or `CHROME_BIN`. If PDF generation is unavailable, print and choose the system PDF destination.

## Verification

Run `npm test`, `npm run check`, `npm run build` and then `node --import tsx script/verify-receipts.ts`. The browser test uses sample data and intercepted responses. It produces real PDF buffers, verifies contact selection and phone normalization, simulates native file sharing and print calls, and checks that controls stay off paper. It does not require a database or send customer messages.

- [English desktop share dialog](rc4/sales-share.png) and [sale receipt](rc4/sales-receipt.png)
- [French mobile share dialog](rc4/orders-share.png) and [order ticket](rc4/orders-receipt.png)

The database-backed browser test could not run because automatic approval review hit a usage limit. Physical printers, real WhatsApp delivery, installed-device share sheets, hosted receipt links and the complete staff-to-database flow still require acceptance. No live deployment or database migration was performed.
