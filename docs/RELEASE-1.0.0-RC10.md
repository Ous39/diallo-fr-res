# Ticket attachments and phone layouts · RC10

## Customer tickets

The public shop prepares the branded PNG before offering file sharing. Choose **Share with shop**, select WhatsApp and choose the shop contact. The phone passes the PNG and the itemized caption when supported. Some targets accept files without captions. Product lines, amounts, reference and QR remain on the image. The private tracking code is excluded.

On browsers without file sharing, save the PNG and then open the shop chat. Attach the downloaded ticket with WhatsApp’s paperclip. A chat URL alone cannot attach a file. The shop still receives the original order in the POS independently of WhatsApp. Staff should use the QR or order reference to verify the saved record before handing over goods.

## Staff sales and orders

Share opens the PNG by default, with PDF available from the format selector. Verify the filename and the recipient before sending. The same attachment flow applies to an invoice, an unpaid order and a converted order.

Direct staff delivery requires the shop’s WhatsApp Business Cloud integration on the server, including `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID`. Keep both in the server environment. With a configured provider and a valid recipient, the send button requests a media upload and a message to that number. Provider acceptance does not confirm delivery. If sending is unconfirmed, check the conversation before retrying. Public customers cannot send as the business.

Without the integration, use the phone’s share sheet or save the file and manually attach it in WhatsApp. If a file cannot be prepared, retry or switch format.

## Screens and tests

Order and invoice lines are visible by default. On phones, search and camera scanning occupy one row, with status, date and refresh controls below. The QR icon opens the scanner.

Run `npm test`, `npm run check`, `npm run build`, `node --import tsx script/verify-transactions.ts` and `node --import tsx script/verify-receipts.ts`. The browser tests use synthetic records and simulated messaging. No live WhatsApp credentials are required for these tests.
