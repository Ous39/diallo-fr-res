# V6 order, payment and pickup development candidate — 25 December 2026

Based on V6 storefront repair. No production deployment, live database modification or new schema migration. Earlier source archives remain unchanged.

## Changes
- Guest storefront: sticky header/search, printable/downloadable QR on order confirmation and tracking screen. The QR contains an order reference, not the private tracking token or proof of payment. No customer account required.
- Orders: keyboard-mode USB/Bluetooth scanner lookup (or paste/type reference and Enter), branch-scoped authenticated lookup, queue filters and periodic refresh, bilingual order details and checkout on the same page. Manual visual orders open the same checkout screen.
- Checkout: explicit tender and payment method, exact decimal calculations, cash change, immediate full-payment checkout or deposit/full payment for later pickup. Conversion locks the order and atomically posts sale, stock and payment, and returns existing sale on retry. Paid held orders stay in processing until physical handover. Balance collection and handover are separate idempotent operations; no second sale or stock deduction. Noncash payments are manually confirmed by staff, not externally verified by an API. Existing mobile_money method does not distinguish Wave and Orange Money.
- Stock: new FIFO batch cost allocations in stock movements, grouped stock lookup, receipt creation and supplier payable/movement in one transaction, input validation. Existing posted sales linked to orders or new allocation history cannot be edited directly. Existing history is not rewritten.
- Payments: exact decimal arithmetic and locked invoice balance for subsequent payments; credit is not a received payment. Regular sale checkout returns cash change.
- Reports/settlements: remaining-batch inventory value, dated actual payment collections, branch-scoped order report, linked invoice lifetime reconciliation, actual receipts for settlement position, explicit zero cash count and approved-settlement lock. Branch report labels revenue less expenses without claiming net profit.
- Previous product update and image upload repairs retained; stock lookup optimized. No full product redesign in this patch.

## Business rules and decisions
At guest submission, stock and revenue do not change. At paid/deposit conversion, stock is deducted and sale recognized once; staff must physically set goods aside for later collection. Deposit requires identified customer and records remaining debt. Pickup requires full payment; handover does not create a new sale or payment. No integrated online payment provider, camera QR reader or separate reservation ledger. Staff must verify actual cash/transfer/mobile payment before recording it. Existing unpaid converted orders may be settled via the order screen. Existing completed orders not rewritten.

## Evidence
19 Node unit tests passed (including 7 new). 148 TS/TSX source files transpiled with zero syntax diagnostics; both checkout JS files syntax checked. See logs in this directory. Offline npm installation failed ENOTCACHED; dependencies unavailable. Not a semantic typecheck, production build, API integration test, browser test, Postgres concurrency test or current dependency audit. Do not deploy until those pass.

## Local upgrade
Extract archive into its own folder. Back up existing DB and uploads. Copy .env privately with DATABASE_URL set to a separate restored test database; copy uploads for testing. Preserve storefront flags from existing configuration. Run `npm ci`, `npm run check`, `npm run build`, `node --experimental-strip-types --test tests/*.test.mjs`, `npm run dev` on Node 22. Do not run db:push or seed on the existing business database. This patch adds no schema fields.

## Acceptance gates (not run in this environment)
| Scenario | Expected |
|---|---|
| Guest order and reload tracking | Pending, private tracking works; QR downloads; no login, no sale/payment/stock deduction |
| Scan valid QR from cashier Orders | Opens correct branch order; other branch/anonymous lookup denied |
| 85,000 invoice, cash 100,000 | Applied 85,000, change 15,000, balance zero |
| 85,000 invoice, 50,000 deposit, later pickup | Applied 50,000, outstanding 35,000, processing; goods set aside |
| Collect remaining 35,000 | Paid in full; still awaiting handover; revenue unchanged |
| Confirm pickup twice | One completed sale; no duplicate stock/payment |
| Double submit checkout or simultaneous last item checkout | No duplicates or negative stock |
| Receipts, later payments, inventory and report | Compare actual DB rows; test FIFO across two cost batches and date-bound payment collections |
| Settlement | Compare drawer amounts, noncash, expense classification, refunds and supplier payments before approval |
| Product edit/upload, guest shop and staff UI | Verify on desktop/tablet/mobile with real images and hardware scanner |

## Remaining limitations
Full 48-section enterprise specification not completed. Historic COGS and financial data not retroactively reconciled. Expense schema has no payment method: settlement assumes approved expenses are cash; supplier purchase initial payments not separately modeled as cash events. Settlement periods can overlap; lock is not full immutable ledger. Supplier payment/stock adjustments and legacy financial flows need further review. No validated production build, database transactions, responsive screenshots, full security audit, MFA/Back Desk completion or provider integration. Use a test database, not production.
