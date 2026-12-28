# Sales, Orders and WhatsApp · 1.0.0-rc.9

## Orders

Select **To review**, **Awaiting payment**, **Balance due** or **Ready for pickup** to filter active orders. Select the same stage again to return to active orders. Stage counts follow the search and creation date filters. Use the status menu for completed or cancelled orders.

Open the order to review its items and confirm the next step. The list itself never records a payment or a handover. You can also scan a customer QR or type the full reference into search.

## Sales

Search by invoice, customer, phone or email. The date selector uses the creation date in Dakar. Selecting **Outstanding** shows invoices with a positive balance. **Overdue** shows only invoices explicitly marked overdue.

The invoice count covers all matching rows, across pages. For staff, the amounts summarize only matching sales they created. The paid amount represents payments applied to these invoices, including payments made later. Use settlement reports for cash received during a shift. Row controls open the existing print, share and permitted editing workflows.

## Share with shop

Check the business phone under **Settings → Preferences** and use the WhatsApp number with its international prefix. The public confirmation and tracking views share one button with the WhatsApp icon. It opens the shop chat with a draft containing the reference, status, items and total. The customer reviews the draft and presses Send. No private tracking code is included.

WhatsApp chat links do not attach files. Customers can save the branded PNG and attach it in the chat. If the shop number is missing or invalid, the ticket remains downloadable.

## Browser test

After the production build, run `node --import tsx script/verify-transactions.ts`. It renders sample records at phone, tablet and desktop widths, exercises the filters and inspects the WhatsApp link without sending messages.
