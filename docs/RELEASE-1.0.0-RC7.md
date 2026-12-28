# Diallo & Frères POS · RC7

## Getting started

Restart the updated application and refresh each device. Check that `/healthz` returns `1.0.0-rc.7`. This release requires no schema migration from RC6.

- **Dashboard** shows a sales chart for seven or 30 days. Select a period to see its total. Admins and owners can review sales, open orders, outstanding balances, stock warnings and activity.
- **Employee dashboards** show only the signed-in employee’s sales revenue for their assigned branch. The chart includes today in Dakar. Revenue is the value of invoices credited to the employee who created the sale. It includes sales on credit. Access to sales history, payments, reports and other modules is controlled separately by page and action permissions.
- **Navigation** includes page search with Ctrl K or ⌘ K. The phone shortcut bar follows page permissions. It leaves room for the cart button during checkout.
- **Invoices** display product names and SKUs, quantity, unit price, line totals and payment status. Products with no usable name fall back to an SKU or product reference. Print and Share remain available.
- **Notifications** play a short chime when new unread items arrive after the first load. Open the bell to turn sound off or on. The preference is saved per user on this device. Browser audio needs a user interaction. Alerts depend on the page being open and the browser allowing playback.
- **Customers** hides internal walk-in records from the customer directory and supports formatted phone searches.

## Public ordering poster

1. Set `PUBLIC_APP_URL` on the server to the shop's actual public HTTPS origin. Use the domain without a path. Restart the server.
2. From a customer phone, confirm that the address with `/shop` appended opens the correct storefront and guest ordering is enabled.
3. Open **Dashboard → Store QR poster** or the poster link in Settings. Choose A4 or A3 and use Print / PDF. PNG and SVG downloads include the complete design.
4. Check the domain printed under the code and scan one sample before making additional copies.

Without a usable domain the poster is marked as a preview. The preview is not for distribution. The customer poster opens the shop. The small codes on individual receipts contain references for authorized staff lookup.

## Screen previews

These examples use synthetic transactions in the test database.

| Desktop | Phone |
| --- | --- |
| [Admin dashboard](rc7/admin.png) | [Admin dashboard](rc7/mobile-dashboard.png) · [Employee dashboard](rc7/staff.png) |
| [New sale](rc7/catalog.png) | [Products](rc7/mobile-catalog.png) · [Cart](rc7/mobile-cart.png) |
| [Invoice](rc7/invoice.png) | [Invoice](rc7/mobile-invoice.png) |
| [Ordering poster in preview mode](rc7/qr-preview.png) | [Public shop](rc7/shop.png) |

The production build, TypeScript check and 53 automated tests passed. Headless Chromium and disposable database tests covered role-specific dashboard data, mobile checkout, invoice item names, notification sound events and switching read status. A test domain was used to check poster decoding and PNG and SVG export. Physical audio output, printed posters and the live deployment still require verification.
