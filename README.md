# Diallo & Frères POS 1.0.0-rc.16

How it works: [ARCHITECTURE.md](ARCHITECTURE.md). What was checked and fixed: [AUDIT.md](AUDIT.md).

## Update an existing installation (PowerShell)

Close the POS on every device first. Your database, uploads and `.env` are kept.

```powershell
npm.cmd run stop:local
npm.cmd ci --include=dev
npm.cmd run db:upgrade
npm.cmd run build
```

`db:upgrade` saves a verified backup in `backups/` and stops if it cannot. It then adds the barcode column and indexes; it changes no existing data. Start with **Start POS.cmd**. Everyone signs in again once.

## Checkout

Tap items or scan barcodes: a USB scanner that types and sends Enter works from any field. Add a barcode in Products → Edit.

| Key | Action |
|---|---|
| F2 | Search |
| F4 | Customer |
| F8 | Hold the cart |
| F9 | Confirm |

Carts on hold stay on that device for that user and branch. They do not reserve stock. Prices are read again when you resume.

## Integration tests

They create and delete their own database and refuse any other. Point them at a **local** PostgreSQL role that may create databases:

```powershell
$env:TEST_ADMIN_DATABASE_URL="postgresql://tester:PASSWORD@127.0.0.1:5542/postgres"
npm.cmd run test:integration
```

## Choose a receipt design

Admins and Backdesk can open **Settings → Receipts** or **Paramètres → Reçus**. Select a paper size and a design, switch the preview between receipt and invoice, then save. [Compare the five designs](docs/receipt-designs.png). Classic is the default. The selection applies to reprints, PDF files, PNG attachments and order tickets.

A fully paid sale displays **Receipt**. A sale with a balance displays **Invoice**. An order awaiting checkout prints an **Order ticket**. Payment updates keep the original sale number and order reference so existing QR codes still work.

On a phone, swipe the category row or open the list button beside it. The cart sits above the main navigation. If you leave with an unfinished cart, it is kept on hold.

## Phase 1

Follow the [pilot setup, backup, recovery and acceptance checklist](docs/PHASE-1.md) before going live. Use `npm run preflight` to inspect the target deployment. A laptop installation is expected to fail the public domain and reverse proxy checks.

## Reconcile the local records

Run the following from PowerShell with the intended local database selected. The audit uses a read-only snapshot. It exits with a nonzero status for any unresolved difference or failed check. Omit `--references` for counts only.

```powershell
$env:ALLOW_READONLY_FINANCIAL_AUDIT='true'
try {
  npm.cmd run audit:financial -- --references
} finally {
  Remove-Item Env:ALLOW_READONLY_FINANCIAL_AUDIT
}
```

- For a conflicting order, compare the original ticket, invoice and payment record. A manager should verify the customer and branch before authorizing a correction. Keep both records intact until then. The POS displays a warning and holds payment and receipt actions for review.
- Missing allocations represent incomplete stock movement history. Compare affected invoice lines against the original batch and stock records before reconciling. A single sale line may span multiple batches. Do not deduct stock a second time.
- If the balance changed while a manual payment dialog was open, refresh the debt and check its payment history before collecting again. Non-cash payments require a reference.

## Open the POS on this Windows laptop

After the one-time database setup, double-click **Start POS.cmd** in the project folder. It checks the local server and opens [staff sign-in](http://127.0.0.1:5020/staff). The [shop](http://127.0.0.1:5020/shop) is separate. If the server fails to start, check PostgreSQL and `pos-local.log`.

### Repair a Windows install

If `npm ci` reports `EPERM` on `esbuild.exe`, Windows is usually holding the running development server's executable open. An interrupted install can also leave `tsc`, `esbuild` and `cross-env` missing.

Finish any sales and save open work first. In PowerShell in this project folder, run `npm.cmd run repair:local`. It checks the local server and its worker paths, stops the matching server, reinstalls the locked dependencies including developer tools, and restarts the POS. It stops at the first failure. The command leaves the database, uploads and settings alone.

For a manual reinstall, run `npm.cmd run stop:local` before `npm.cmd ci --include=dev`. Wait for each step to succeed before running `npm.cmd run check` and `npm.cmd run build`. Use **Start POS.cmd** for everyday startup. Closing a browser tab leaves the local server running.

The development server supports IPv4 and IPv6 loopback. Both addresses are local to the laptop. Test a phone-sized screen with the browser's responsive preview. A physical phone needs a reachable deployment URL. Keep the development server private.

Run `node --import tsx script/verify-mobile-open.ts` after a build to test the app entry, sign-in routing, branch menu and touch navigation with synthetic records.

## RC10 attachments

[Attachment and mobile layout guide](docs/RELEASE-1.0.0-RC10.md). Restart the updated server and refresh open devices. Check that `/healthz` reports `1.0.0-rc.10`. No migration is needed from RC9.

## RC9 list redesign

[See the Sales, Orders and WhatsApp guide](docs/RELEASE-1.0.0-RC9.md). Restart the updated build and refresh open browsers once. The health check at `/healthz` should report `1.0.0-rc.9`. No database migration is required from RC8.

## RC8 receipt guide

[Read the receipt, sharing and calculation guide](docs/RELEASE-1.0.0-RC8.md). After installing the updated build, restart the POS and refresh open browsers once. Verify that `/healthz` reports `1.0.0-rc.8`. There is no database migration from RC7.

## RC7 interface guide

[See the RC7 interface and deployment guide](docs/RELEASE-1.0.0-RC7.md) for the redesigned dashboard, checkout, invoice details, sound and public ordering poster. No database migration is needed from RC6. Configure `PUBLIC_APP_URL` with the live HTTPS domain before printing customer posters.

## RC6 checkout guide

After updating from RC5, restart the POS and refresh staff devices. No database migration is needed. See [the mobile checkout and receipt guide](docs/RELEASE-1.0.0-RC6.md) for scanning receipts, selecting existing customers and counting cash.

## Previous receipt fixes

RC5 fixes receipt sharing for sales and orders. Restart the POS server and reload the staff page after updating. There is no database migration. Opening the storefront or downloading PDFs no longer consumes the staff sharing allowance. If the sharing service is unavailable, Share can recreate a customer message using the same authorized sale or order details. This fallback uses text and leaves out the public link. A working POS connection is required.

The server still verifies access to the document. If your session has expired, sign in again. If the document is missing, check the selected branch. Select **Open WhatsApp** to review the message in WhatsApp or **Share PDF** to send the actual file through the device share menu. Browsers without device sharing can download it instead.

See [RC4 receipt sharing and printing](docs/RELEASE-1.0.0-RC4.md) for the simplified receipt actions and offline checks. No migration is required from RC3.

See [the RC3 audit and release notes](docs/RELEASE-1.0.0-RC3.md) for reporting, settlements, language and mobile changes. RC3 needs no schema migration from RC2. Staff need the Reports page and the Finance reports permission for combined financial reports.

See [the RC2 upgrade and verification notes](docs/RELEASE-1.0.0-RC2.md). This local release candidate adds stock filters, archived product recovery, branch SKU checks, selling unit fixes and on-demand staff pages. It requires no new schema migration from RC1.

For an existing RC1 test installation, preserve your settings and uploads. Run `npm run dev` and open [staff sign-in](http://127.0.0.1:5020/staff) on the default port. The public storefront uses [the shop page](http://127.0.0.1:5020/shop). Keep your live data separate. Never run the initialization steps below against a populated database.

This OceanBrown client edition is based on the supplied Jallow’s Fruits baseline commit 938a353. The logo is a placeholder. Complete the [acceptance checklist](ACCEPTANCE.md) before considering live use.

## Windows local installation (Node.js 22 + Docker Desktop)

Extract this ZIP, open PowerShell inside `diallo-freres-pos`, and run:

```powershell
Copy-Item .env.example .env
notepad .env
```

Set `DIALLO_DB_PASSWORD` to a unique alphanumeric password; put the same value in `DATABASE_URL` and change its port to **5542**. Set `OWNER_EMAIL` and a unique `OWNER_PASSWORD` (12+ characters). Generate two different secrets with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` (run twice) and paste them into the session and receipt secret settings. Keep HOST=127.0.0.1. Save the file; never share it. If PostgreSQL is already installed locally, you can instead create a fresh database `diallo_freres_db` and dedicated non-superuser role, set the matching DATABASE_URL and skip Docker.

```powershell
docker compose up -d db
docker compose ps
npm ci
npm run setup:local
npm run check
npm run build
npm run dev
```

Wait until the DB is healthy before running setup. Open http://127.0.0.1:5020/staff and log in with your OWNER_EMAIL and OWNER_PASSWORD. Remove OWNER_PASSWORD from .env after successful setup. `setup:local` refuses a nonempty database and a database other than diallo_freres_db. Do not run db:push on an already-initialized database; supplemental SQL objects are not all represented in Drizzle schema. If setup fails midway, retain the output for debugging; do not point the app at production or delete any existing database. Historical migrations in this archive are preserved for reference, not a fresh-database migration chain. The setup script creates the current schema and applies selected supplemental migrations without legacy backfills. No fabricated currency rates or demo products are seeded.

## Upgrading an existing installation

Run `npm run db:upgrade` (see the top of this page). Check `/readyz` after restarting.

Admins can switch sale and order editing and cancellation on or off independently in Settings → Preferences. Turning a switch off keeps its time limit. Turning it on again uses the original creation time. These controls apply to all branches and administrators. The default is one hour from creation for each action. The POS retains cancelled invoices for audit. It excludes them from active sales and invoice balances. Paid, partially paid and order-linked sales cannot be cancelled. Sales with incomplete batch allocations or a closed settlement need review. Use the transaction controls for corrections. The corresponding Back Desk tables are available for inspection.

## Local acceptance tests

See ACCEPTANCE.md. First create a test supplier, a product (e.g. cable with stock unit metre, sub-unit as appropriate), receive stock, sell it, test partial payment and invoice. For arbitrary-length cable rolls, use metre as stock unit and register quantities in metres; configure a roll sales method only for consistent roll lengths. The existing stock precision may limit fractional quantities; test before using conversions in real sales. Do not use actual client transactions until checks pass. Tax regime and official invoice numbering must be confirmed by the owner. Wave/Orange Money are manual payment records, not payment processing integrations.

## Build / future VPS

`npm run build` creates `dist/`; `npm start` starts production with NODE_ENV=production. Keep source runtime assets and migrations alongside dist. Use a dedicated database, role, upload directory, session/receipt secrets, port and PM2 process. Do not copy the local .env or modify the Jallow's Fruits process. Provision a new empty database with the same bootstrap process on VPS loopback, secure HTTPS via Nginx, set PUBLIC_APP_URL to the actual HTTPS domain, TRUST_PROXY=true behind the configured proxy, and test backup/restore. No deployment has been performed.

## Verification

Run `npm test`, `npm run check` and `npm run build`. The type check includes strict null checks. With the storefront enabled on a local test instance, run `npm run smoke`. The [RC2 release notes](docs/RELEASE-1.0.0-RC2.md) describe the scope and remaining checks.

## Historical features

### Version 3 — bilingual visual checkout

Use the **English / Français** selector on the sign-in screen or application header. French is the default on a new browser. The selection is stored in that browser. Changing language reloads the page after confirmation, so finish or cancel an open sale first. The checkout and main navigation support both languages, along with hundreds of shared labels; some inherited detail screens, validations, server messages and printed documents remain untranslated. New sale and order receipts follow the selected English or French language. Existing business descriptions and custom receipt footer lines keep their saved text. Product names and customer data are never translated automatically.

Open Products → Add/Edit product → Product Image to upload a photo (or enter a supported image URL). Photos appear in Sales → New sale. Use the Photos/List switch, category buttons, stock-only filter, favorites (kept on the device), sort by name or retail price, and SKU search. Missing or broken photos fall back to category icons. Product names, prices and stock are still visible. The grid shows 60 products at a time. Wave/Orange Money remain manual payment records.

If you already initialized the V2 database, back it up and use the same dedicated database configuration with V3. Do not re-run setup:local or overwrite your upload directory. For a fresh installation, follow the instructions above. Never point this application at the Jallow's Fruits database.

### Earlier upgrade notes

See [the V6 pickup upgrade](docs/V6-ORDER-PICKUP-UPGRADE.md), [the audited repair](docs/V6-AUDITED-REPAIR.md) and [RC1](docs/RELEASE-1.0.0-RC1.md) for earlier changes and outstanding acceptance scenarios. Older validation logs and release identifiers apply to those versions only.
