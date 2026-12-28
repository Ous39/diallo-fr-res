# Diallo & Frères POS 1.0.0-rc.3

Local engineering audit and release notes, 25 December 2026

## Using this build

The source and compiled build are in this project. RC3 uses the RC2 schema. No data reset or migration is required. Keep your existing environment settings and uploads. For acceptance testing, use a separate database with a verified backup and a separate upload directory. Follow the [README](../README.md) and confirm that `/healthz` reports `1.0.0-rc.3`. Restart a running test instance before checking the new build.

- **Reports** requires the Reports page permission and the Finance reports action for employees. Downloading a report or settlement also requires the export action. Administrators can review employee access under Page Permissions.
- **Settlements** opens on today. Select the branch and period, check the staff filter, enter the opening float, count the cash and enter the amount handed over. Enter zero explicitly when the drawer is empty. The handover defaults to zero. The count must cover the handover. Changing scope clears the entry fields.
- **Notes** for all staff have their own storage key. Older notes saved to the administrator's personal key remain there. Settlement creation permission controls saving notes, marking reconciliation and submitting a count.
- **Language** uses the header selector. The selected English or French locale carries through dates, currency, statuses, report and settlement controls, and the PDF and CSV exports. Native date inputs use the browser or device date format.

## Audit findings and changes

| Area | What changed |
| --- | --- |
| Product reports | Sales and available stock are aggregated separately. Adding a second stock batch no longer duplicates sales. Product revenue uses line values before invoice discounts. |
| Periods and trends | Date ranges reject impossible or reversed dates. Previous-period comparisons use the same number of inclusive days. Last 7 and 30 days include today. Order funnel stages use cumulative counts. |
| Receipts | Report collections and settlement receipts include recorded invoice payments and manual debt receipts in the period. Credit entries are excluded. Payments linked to a selected invoice can occur outside the selected date range. |
| Settlement totals | The daily result and summary use receipts less approved expenses. An invoice and its payment are counted only once in cash flow. Expenses use their expense date. Pending expenses and outstanding invoices prevent marking the period reconciled. |
| Cash controls | Expected cash is the opening float plus cash receipts minus approved expenses and recorded supplier cash payments. Non-cash receipts are shown separately. Variance is counted cash less expected cash. A stale expected value returns a conflict for review. |
| Duplicate submissions | Matching branch, staff scope and exact dates are serialized. Only submitted records may be approved, adjusted or rejected. Approval locks that record. Other activity can still occur in the same period. |
| Staff data and exports | Settlement summaries contain a limited staff identity. Export actions and branch scope are checked on the server. PDF and CSV include nested summary and detail tables. Spreadsheet downloads use Excel XML with the .xls extension. |
| Phone layouts | Product forms fit narrow screens. Settlement filters stack. Buttons and tabs wrap, inputs accommodate touch, and the custom date picker displays one month on phones. |
| Error handling | The reports page offers a retry when data fails to load. A failed supplementary report query shows an unavailable message. Clearing a settlement date prevents submission and avoids invalid comparison rendering. |

## Verification on synthetic data

The checks used a separate local PostgreSQL instance, private test credentials, separate uploads, Node 22.14 and headless Chromium. No customer database was used.

- All 42 automated tests passed, including six new reporting and settlement tests. TypeScript and the production build passed. The production dependency audit returned zero known vulnerabilities in that run. The build still warns about browser compatibility data and a PostCSS source path.
- A 25-metre sale at 12 XOF with two 100-metre rolls received yielded 0.25 rolls sold, 300 XOF revenue and 1.75 rolls left.
- A separate test period included 80 XOF in cash debt repayments, 30 XOF in mobile repayments, 20 XOF approved expenses and 10 XOF pending. Receipts were 110 XOF, net receipts were 90 XOF, and expected cash with a 50 XOF float was 110 XOF. Reconciliation was blocked while an expense remained pending. Staff notes and all-staff notes stayed separate.
- Two concurrent submissions created one record. Two concurrent approvals succeeded once. A later duplicate, stale expected cash, negative count and excess handover were rejected.
- French sales, product and settlement exports were checked for populated CSV and generated PDF files. A spreadsheet export was checked for the test amount. Physical print output remains unverified.
- A separate cashier account with page access needed the finance action to open reports. Its assigned branch showed no sales from the first branch. Unauthorized export, note and submission attempts were denied.
- Browser review covered 31 routes at 360 pixels in French and seven at 320 pixels in English, including access-denied states. All 12 report and four settlement tabs were opened at 320 pixels in French. Changing the period cleared the cash count. The corrected date fields each measured 262 pixels wide. Focused rechecks covered the product form, activity log, reports and settlements.
- Desktop product filtering and editing, mobile archive and restore, and English and French checkout all passed. Guest ordering, deposit, balance payment, duplicate retry and pickup were exercised. Two simultaneous checkouts for the last available stock yielded one sale and one insufficient-stock response.
- The read-only financial audit was expanded to 18 checks covering invoices, payments, stock, debt, orders and settlements. All returned zero discrepancies on the synthetic test database.

Screenshots from the disposable test store show [settlement filters at 320 pixels](rc3-mobile/settlements-320.png), [reports at 360 pixels](rc3-mobile/reports.png) and [the product editor at 360 pixels](rc3-mobile/products-new.png).

## Remaining acceptance work

Approved expenses are assumed to be paid in cash because the expense table has no payment method. Stock purchased with an upfront payment may have no corresponding supplier cash payment record. Check those transactions against the physical till before relying on the expected cash figure. No historical entries were changed. The settlement API accepts counted totals in XOF and does not support the earlier denomination payload.

Some help, developer and administration text, generated notification content and server errors may remain in English. User-entered data stays in its original language. The browser checks used simulated viewport sizes. Physical phones, printers, cameras and scanners, a clean installation, backup recovery, all role combinations, and reconciliation against a real closing day still need acceptance. See the [acceptance checklist](../ACCEPTANCE.md).
