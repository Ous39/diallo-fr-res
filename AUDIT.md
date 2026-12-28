# Audit

Branch `upgrade/pos`, compared with `main` at `abea380`. Line numbers are those of the **original** code unless marked "now". Every confirmed bug was reproduced. The code in brackets, such as [S-05], is the name of the automatic test that failed before the fix (where the bug could be tested automatically) and passes after it.

Severity: **Critical** = money, data or access at risk today. **High** = wrong result or blocked work. **Medium** = limited effect or needs unusual conditions. **Low** = comfort, cleanliness.

## 1. Confirmed bugs, fixed

### Access and security

| ID | Severity | Where | How to reproduce | Fix |
|---|---|---|---|---|
| S-01 | Critical | `routes.ts:5255` | An administrator posts an owner limit (such as "may create administrators") to the general settings route | Owner settings refused there |
| S-02 | Critical | `routes.ts:5348` | An employee edits their own expense and adds `isApproved: true` | Only listed fields accepted |
| S-05 | Critical | `routes.ts:1827, 5857` | An employee opens `/api/customers/<id of another branch>`: contact, sales, debts and custom fields are returned | Branch check on every customer route |
| S-08 | High | `routes.ts:6382` | Any employee reads colleagues' settlement history | Limited to one's own, or to approvers |
| S-06 | High | `routes.ts:5460, 5495` | An employee without the page reads and edits all follow-ups, and can set any field | Page, branch and field checks |
| S-07 | High | `routes.ts:5581` | Any employee reads and changes all appointments | Same checks |
| S-10 | High | `routes.ts:875` | Change your password to one character. Omitting fields answered "Password updated" with nothing changed | 8 characters minimum; clear refusal |
| S-11 | High | `routes.ts:5983` | An employee changes their own name and email through the old profile route | Refused |
| S-12 | High | `routes.ts:4787` | Reset a user's password: their open session continues | All their sessions end |
| S-13 | High | `routes.ts:731, 783` | Try passwords without limit on one account; unknown emails answer faster | Limit per account and address, same answer time, 5 tries for the second step |
| S-15 | High | `routes.ts:1865` | An employee raises a customer's credit limit | Administrators only |
| S-16 | High | `routes.ts:1711, 1729` | Send `currentBalance` when creating or editing a supplier | Field ignored |
| S-17 | High | `routes.ts:6329` | Create a debt with no permission | Needs "record payments" |
| S-22 | High | `routes.ts:567` | An administrator asks for branch 9999 and receives all branches together | Error |
| S-03 | Medium | `routes.ts:5309` | Save an expense of −5000 | Positive amounts only |
| S-04 | Medium | `routes.ts:5348` | The owner gets "access denied" on an expense | Owner allowed |
| S-09 | Medium | `routes.ts:5660` | An employee lists unpublished pages | Hidden |
| S-14 | Medium | `storage.ts:1344` | Sign in with `Name@…` instead of `name@…` | Case ignored |
| S-18 | Low | `routes.ts:5053` | Developer notes are sent to every employee | Removed |
| S-23 | Medium | `routes.ts:5396` | Give an employee "approve expenses": the button is absent and the server refuses | Works in their branch, never for their own expense |
| S-24 | Low | `routes.ts:896` | Backup codes are readable in the database | Stored as fingerprints; existing codes still work |
| S-25 | Medium | `routes.ts:654` | The session cookie is named `jallows.sid`. With another OceanBrown POS on the same computer, signing in to one signs you out of the other | Own name. **Everyone signs in once after the update** |
| S-26 | Medium | `index.ts:23` | No browser policy against injected scripts | Content-Security-Policy and HSTS in production |
| S-27 | High | `package-lock.json` | `npm audit`: 2 critical, 1 high, 3 moderate | 0 |

### Money and stock

| ID | Severity | Where | How to reproduce | Fix |
|---|---|---|---|---|
| M-01 | Critical | `routes.ts:274` | Invoice numbers used four random digits per month. With a few hundred sales two coincide and the sale fails | Six digits and an automatic new draw |
| M-13 | Critical | `routes.ts:1558` | Receive stock partly on credit without a supplier: the debt is recorded nowhere | Supplier required when money is owed |
| M-10 | High | `routes.ts:1439` | Create "box of 12, stock in boxes, sell by piece": the piece can never be sold | Refused with an explanation: stock in pieces |
| M-19 | High | `routes.ts:1472` | Change the stock unit of a product with stock: 10 boxes silently become 10 pieces | Confirmation required |
| M-11 | High | `storage.ts:212`, `routes.ts:1231` | Give a discount, archive a product, leave an expense unapproved: dashboard, product report and branch page disagree | One definition everywhere; see ARCHITECTURE.md |
| M-17 | High | `routes.ts:5348, 5396` | Edit or delete an expense after its settlement is approved | Locked |
| M-18 | High | `routes.ts:3112` | An order is saved but the answer is lost; change the cart and retry: the old order is shown as if it were the new one | Refused, with the number of the saved order |
| M-06 | Medium | `routes.ts:2335` | Sell to a deactivated customer | Refused |
| M-14 | Medium | `routes.ts:1887` | Delete a customer or supplier with history: "server error" | Clear message: deactivate instead |
| M-16 | Medium | `backdesk-console.ts:562` | The owner's health panel always shows "healthy" because its queries fail silently | Queries corrected |
| M-20 | High | `pages/debtors.tsx:1394` | Add a manual debt for a customer who owes nothing yet: they are not in the list | All active customers listed |
| M-21 | Critical | `server/db.ts:15`, `routes.ts:502` | **Found on the live server.** Its clock is one hour ahead of Dakar, so every sale was dated an hour in the future and cancelling or editing a new sale was refused ("correction expired") | Every connection uses Dakar time, whatever clock the server has. The integration tests now run on a database set to another time zone |

### Reliability and installation

| ID | Severity | Where | How to reproduce | Fix |
|---|---|---|---|---|
| R-01 | Critical | `index.ts` | Interrupt the database for a second during a request: the whole server stops | Error answered, server continues |
| R-03 | Critical | `package-lock.json:2565` | `npm ci` fails (`EINTEGRITY`): a version bump had also changed a dependency | Entry repaired |
| R-04 | High | product, user and page forms | `npm run check`: 41 errors | 0 |
| R-02 | Medium | `routes.ts` | `/api/products/abc` gives a server error; some errors show internal details | 4xx answers, no internal text |
| R-05 | Medium | `services/pdfGenerator.ts` | Report PDF fails where receipt PDF works, because it does not look for the installed Chrome or Edge | Same search for both |
| R-06 | Medium | `index.ts` | With 20,000 sales the sales page downloads 9 MB | Compressed: 0.4 MB |
| R-07 | Medium | `receiptRenderer.ts:77` | **Found on the live server.** Each receipt or report started a new Chromium: 20 s for the first receipt | One is kept ready, restarted after a crash and closed after 30 idle minutes. In the test environment: 1.2 s for the first, about 0.2 s after |

### Screens and language

| ID | Severity | Where | Problem | Fix |
|---|---|---|---|---|
| U-01 | High | `lib/language.ts:5` | A new device opened in English | French by default |
| U-02 | High | most pages | Several hundred texts in English inside the French app, including permissions, notifications, activity log and help | Translated; a test fails if a new text has no translation |
| U-03 | High | `src/pos/checkout.js`, `checkout-en.js` | The checkout existed twice, one copy per language, plus two old copies in `public/` | One typed version |
| U-04 | Medium | checkout | − on a quantity of 1 left 0.01 in the cart | Removes the line |
| U-05 | Medium | checkout | Items scanned quickly were ignored while another was loading | Queued; none lost [B-01] |
| U-06 | Medium | checkout | If "Customers" is blocked for a cashier, no product loads at all | Walk-in sales still work [B-06] |
| U-07 | Medium | expenses, stock, supplier payments, debts | Buttons shown to staff that the server then refuses | Hidden or disabled |
| U-08 | Medium | currency | "Refresh rates" always failed, by design | Removed; rates are entered by hand |
| U-09 | Medium | `/public` | A public page advertised another business | Removed |
| U-10 | Low | help | "Was this helpful?" promised a review but sent nothing | Rewritten in both languages |
| U-11 | Low | many | Icon buttons and lists with no name for screen readers | Named |
| U-12 | Low | lists | On 320 px phones the page buttons were under the navigation bar | Fixed |
| U-13 | Low | customer form | A customer that does not exist opened an empty form | Clear message |
| U-14 | Low | appointments, custom pages | Deleted without confirmation | Confirmation |
| U-15 | Low | client | 8 unreachable pages, 15 unused components, names of the other business | Removed |
| U-16 | Low | `index.css:254` | The show-password eye was under its field on sign-in and profile, and the remove-photo button beside the photo | Shared button style no longer moves them |
| U-17 | Low | stock pages, notifications, owner console, shop | Units and stock reasons in English ("80 piece", "Sale FIFO allocation"), dates as "déc. 28, 2026", amounts as "D1000.00", technical name for counter customers, "1 articles", chart axes with quarter sales | Plain French and English everywhere on these pages |
| U-18 | Low | `modules.css:90`, `backdesk-console.tsx:870` | On phones the title "Mouvements de stock" was cut in the middle of a word; the owner's cash figure ran out of its box | Fixed |
| U-19 | Low | `page-header.tsx`, server answers | At medium window widths the "Reports" title was crushed beside its buttons; about 170 refusal and result messages came out in English, such as "A settlement for this period is already submitted" | Title keeps its place; every fixed server answer has a French text, checked by a test |
| U-20 | Improvement | `index.html`, `sw.js`, `install-app.tsx` | Staff had to type the address each time | The till and the shop can each be installed as an app, with an icon, on phones and computers. Without Internet a clear message appears. No sale, price or stock is stored on the device |
| U-21 | Medium | `share-receipt.tsx` | Sending a receipt from a computer meant saving a picture, opening WhatsApp and attaching it | One button opens WhatsApp on the customer's number with the total and the private receipt link (valid 30 days). The file remains available |
| U-22 | Low | `app-sidebar.tsx` | "Rapports" was shown to employees who are refused when they open it | Shown only with the permission |
| U-23 | Improvement | `brand-icons.ts`, `brand-logo.tsx` | A logo chosen in Settings appeared only on receipts and in the shop | Also on sign-in, menu, start screen, browser tab and installed icon, at once after saving |
| U-24 | Medium | `users.tsx:628` | An administrator saw only "Employé" in the role list, with no reason: it looked broken | The device's own list, with every role shown and the reason when one is not allowed |
| U-25 | Improvement | `receipt-layout.ts`, `share-receipt.tsx` | The page a customer opens from their link could only print; from a computer the picture had to be attached by hand | Share with the PNG attached, PNG and PDF buttons, the receipt shown inside the WhatsApp message, a clear page for an old link. On a computer the picture is copied, ready to paste |
| U-26 | Medium | `phone.css` | On phones only one product or sale was visible between fixed boxes | Compact rows and a page that scrolls: at least four records on a 375 × 740 screen. The shop selector is hidden when there is one shop |
| U-27 | Low | `phone.css` | Simple lists had the browser's own look | One look, where the browser allows it |
| S-28 | Improvement | `routes.ts:601` | An account could be open on one device only | The owner chooses 1 to 5, for everyone or for one account. The oldest device is signed out above the limit |
| R-08 | High | `main.tsx` | **Found on the live server.** A page open during an update could no longer open other pages ("Failed to fetch dynamically imported module") | The new version loads by itself, once; otherwise a clear message |

## 2. Checked and correct

Already right in the original code, now protected by a test: totals, rounding, change and oldest-batch cost [M-02]; double submission [M-03]; two cashiers and the last item [M-04]; credit and partial payment [M-05]; cancellation returns stock and debt [M-07]; an order becomes a sale only once [M-08]; box and piece stock [M-09]; settlement amounts and duplicates [M-12]; double debt payment [M-15]; every staff route refuses visitors [S-19]; employees cannot write by default [S-20]; sales and orders stay in their branch [S-21]; the public shop hides cost and stock, uses server prices and refuses cross-site requests [G-01 to G-05]; receipts escape names, resist altered links, and exports cannot start a formula [D-01 to D-04].

## 3. Suspicions, not confirmed as bugs

- **Report end of day.** Reports stop one millisecond before midnight. A sale in that instant would be missed. Not observed.
- **Several server processes.** Sign-in limits are kept in memory. Correct for one process, which is how it is deployed.
- **Very long lists.** Sales, payments and stock are sent complete and filtered in the browser. Measured comfortable at 20,000 sales; paging on the server will be needed at several times that.
- **PDF under load.** Documents share one Chromium. Fine for a shop; many at once would still use much memory.

## 4. Waiting for your decision

| ID | Question | Today |
|---|---|---|
| Q-01 | Does your accountant require **consecutive invoice numbers** and a tax line? | Numbers are unique but random. No tax |
| Q-02 | May employees see **purchase prices**? | Yes, with the Products or Inventory page |
| Q-03 | Is the amount paid when stock arrives **taken from the till**? | Not counted in the settlement. If it is, closing shows a shortage |
| Q-04 | May an administrator **approve their own settlement**? | Yes |
| Q-05 | May a cashier **sell after** the day's settlement is approved? | Yes; the sale is outside that settlement |
| Q-06 | Should the owner console still **edit or delete** payments and batches directly? | Yes, logged with a reason, but balances are not recalculated |
| Q-07 | Should discounts have their **own permission**? | They share "edit sales" |
| Q-08 | Should the **GitHub repository be private**? | It is public. No password or customer data was found in it |
| Q-09 | Translate **Developer Studio**? | English only; used only by OceanBrown |

## 5. Blocked

| What | Reason |
|---|---|
| Automatic WhatsApp delivery | Needs your WhatsApp Business credentials |
| Dependency signature check (`npm audit signatures`) | The service is unreachable from the test environment |
