# Mobile checkout and receipt guide

## Sales and orders

On a phone, tap a product and then **View cart**. Check the unit and quantity before payment, especially when selling a partial roll. Tap **Add more items** to return to the catalog. Use **View and filters** for favorites, stock, sorting or list view.

For an existing customer, select the name or enter the phone number. Tap the matching customer and review pricing before saving. A name and phone now save a customer even on a fully paid sale. A cash sale without those details still works as a walk-in.

**Orders** shows active orders first. Search by customer or order reference, scan a receipt, or use the status menu for completed orders and previous pickups. Open an order and expand the item list to check quantities. Choose immediate pickup for full payment or later pickup for a deposit. Confirm handover only when the goods have been given to the customer.

## Receipts

Use **Print** for the browser print dialog. **Share** opens a WhatsApp draft or prepares the PDF for the device share sheet or download. When the share endpoint is unavailable, the app can still prepare a message using the authorized sale or order details. A working POS connection and permission to read the document are required.

The small QR on printed and PDF receipts contains only the reference printed on the receipt. Open **Sales → Scan** for an invoice or **Orders → Scan** for an order. Allow camera access over HTTPS or choose a clear photo of the QR. A USB scanner can enter the reference in the search box. The QR does not grant access to the receipt or include a customer phone number.

## Cash settlement and reports

Open **Settlements** and choose the branch before entering cash. Use **Filters** to check staff and dates. Enter the opening float, counted cash and handover. Review expected cash, any difference and the calculation details before saving. Use the menu for saved settlements and approvals, the period overview, transaction details or reconciliation and notes. History includes all dates for the selected branch and staff.

On phones, use the report menu below the date selector to change reports. Desktop users can still use the tabs.

## Existing records

Numbers are matched per branch. For example, `77 123 45 67`, `+221 77 123 45 67` and `00221771234567` match. Blank or all-zero numbers and system customers are excluded. Staff forms block conflicting phone numbers. Guest orders reuse a matching customer without changing saved contact details. A phone match does not verify the identity of a person collecting goods.

Existing duplicate records and balances are kept intact. Review them with the owner before consolidating accounts. Restart every server instance when updating so that all customer writes use the same checks.

## Phone previews

These screenshots use sample sales, products and customers.

| Sales | Orders | Finance |
| --- | --- | --- |
| [Catalog](rc6/cart-preview-scan.png) | [Order list](rc6/orders-scan.png) | [Cash count](rc6/settlements-scan.png) |
| [Cart](rc6/cart-scan.png) | [Order details](rc6/order-detail-scan.png) | [Reports](rc6/reports-scan.png) |
| [Invoices](rc6/sales-scan.png) | [Receipt with QR](rc6/order-print.png) | |

## Verification

The production build, TypeScript check and 52 automated tests passed. Testing used an isolated PostgreSQL database and headless Chromium. Checks included simultaneous customer creation, guest order reuse, phone checkout, order pickup after a deposit, receipt photo scanning from print previews, PDF generation, WhatsApp draft preparation, fallback when the share endpoint failed, cash approval, duplicate settlement rejection and navigation across 12 reports and five settlement views.

Print dialogs and native sharing were simulated. Physical printer output, live camera focus and external message delivery were not tested.
