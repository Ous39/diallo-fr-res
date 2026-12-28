# Diallo & Frères POS 1.0.0-rc.1

**Release candidate, not approved for production.** This package extends the exact previous `diallo-freres-pos-v6-audited-repair.zip`. The source archive, production database, uploads and VPS were not changed. All existing modules remain included. No new database migration is required beyond the schema already required by the audited V6 edition (in particular migration 0023's checkout_request_id).

## What changed and why

| Area | Source finding | Change |
|---|---|---|
| Camera | Permissions-Policy explicitly blocked cameras; no decoding implementation | Allow same-origin camera, rear-camera preferred, switch cameras, jsQR software decoding, QR photograph fallback, stream cleanup, same branch-scoped lookup; no camera image upload. |
| Guest order | QR alone was not a saved order | Download 840px PNG order ticket including server-confirmed items, total, payment status and QR; native share sheet; WhatsApp message to configured shop number; separate private tracking-code text export. |
| Receipt | Legacy invoice endpoint had different HTML; image-export code forced different width and injected unscoped style; server screenshot clipped long receipts | One escaped receipt template at 420 CSS px; shared export proportions; standard print/PNG/PDF and optional 88mm paper variant; old invoice URL redirects. Remove internal notes from customer receipt; walk-in name shown; legal registration configurable. |
| Sale view | `/sales/:id` opened editing form | Read-only receipt page with print, thermal print and sharing; checkout success routes there. |
| Sales | Some create paths lacked request ID; catalogue prices could change before payment; noncash reference optional; client could select a batch | Require request UUID and expected total, validate server prices and amounts, reject stale totals, require verified external payment reference, use server FIFO. Reuse existing unique request ID and compare branch/cart/discount/customer on replay; mark replay explicitly. |
| Discounts | No dedicated discount permission | Existing `sales.edit` action required for positive discounts until a separate permission is introduced. Cashiers without this permission may need their manager to approve a discount. |
| Order payments | No check of displayed balance while locking order/sale | Require expected balance on checkout and remaining balance, reject mismatches under transaction lock. Order details provides invoice share dialog. |
| Financial audit | No direct aggregate release reconciliation | Added read-only SQL audit script for invoice lines, payment ledger, FIFO allocation, supplier debt, inventory, order conversions and settlement arithmetic. |

## Verification evidence

- `npm test`: 32 tests passed (23 prior tests, six new exact sale math/replay-signature tests and three actual receipt HTML template tests). Unit tests do not prove API, device or database integration.
- TypeScript transpilation: 155 files with zero syntax diagnostics; syntax is not semantic type checking.
- `npm ping` failed EAI_AGAIN (registry DNS unavailable). `npm ci --offline` failed ENOTCACHED (jsqr). The pinned jsqr 1.4.0 entry was added to the lockfile using published package-lock metadata: https://github.com/murasuke/js-QR-reader/blob/master/package-lock.json . Tarball integrity and dependency advisories still require online npm installation/audit.
- `npm run check` failed (dependencies absent, other errors may remain); `npm run build` failed (tsx unavailable). No successful live app startup, browser/camera/printer test, database integration, real financial reconciliation or current npm vulnerability audit was performed. The historical logs in this archive belong to older releases; consult rc1-verification for this release.
- The read-only audit script was syntax checked but not executed against a database. It flags discrepancies, including historical differences requiring human review; it does not change data or constitute audited financial statements.

## Safe Windows setup

1. Back up your source, database and uploads directory. Use a separate restored **test** database on a separate PostgreSQL server/port with database name `diallo_freres_db` (the app enforces this name). Keep your original installation running/unchanged. Do not delete volumes, reset the database or run db:push against the business database.
2. Extract this ZIP to a new empty folder. Use Node 22. Copy .env values privately to the new folder, pointing DATABASE_URL and PRODUCT_UPLOAD_DIR to test copies. Enable `ENABLE_PUBLIC_STOREFRONT=true`, `ENABLE_GUEST_ORDERS=true` if testing public orders. Select an active default branch and ensure staff have approved action/page permissions.
3. Run `npm ci`, `npm run release:check`. The latter runs tests, semantic check, build and online production dependency audit; do not ignore failures.
4. Run `npm run dev`. In another terminal `Invoke-RestMethod http://127.0.0.1:5020/healthz` must show `release: 1.0.0-rc.1`. Run `npm run smoke` (local read-only, storefront enabled). Refresh the browser with Ctrl+F5.
5. To inspect a restored DB: `$env:ALLOW_READONLY_FINANCIAL_AUDIT='true'; npm run audit:financial; Remove-Item Env:ALLOW_READONLY_FINANCIAL_AUDIT`. Only run against the explicitly selected database. Review flagged historical differences; do not automatically modify old records.

## Camera and WhatsApp

For phone access use a reachable HTTPS domain. The production `PUBLIC_APP_URL` should be `https://diallofreres.oceanbrown.gm` only after DNS and TLS are configured. Use `HOST=127.0.0.1` behind a reverse proxy and `TRUST_PROXY=true` only when the app is behind a trusted local proxy. For LAN development use the laptop's actual LAN IP and `HOST=0.0.0.0` on a trusted network. Live camera requires HTTPS or a secure localhost context; on LAN HTTP the QR photo fallback and keyboard scanner remain available. Do not use localhost in a customer's QR. Production public receipt links require configured HTTPS; local loopback share links are rejected intentionally. Set the business phone in Settings for the customer WhatsApp link. Native share is user-selected, and WhatsApp URL opens prefilled text; it cannot attach an image automatically. The PNG can be saved and attached manually.

## Release gates still required on real devices / disposable database

- [ ] npm ci, semantic typecheck, production build, current dependency audit pass.
- [ ] Android Chrome/iOS Safari/desktop camera permission, decode, photo fallback, denied permissions, stop camera, branch restriction, USB scanner.
- [ ] Guest order without login, ticket saved with full lines, share sheet and shop WhatsApp text, tracking code recovery, retry same UUID, staff queue.
- [ ] Pay now/collect now; pay deposit and collect later; final payment; second scan does not duplicate sale or stock deduction.
- [ ] 85,000 XOF sale, 100,000 cash tender, 15,000 change; payment ledger 85,000; partial 50,000 then 35,000; stale totals, unauthorized discounts, invalid noncash references rejected; double submit, concurrent last-stock sale and failure rollback.
- [ ] Reconcile daily/weekly/monthly reports, actual cash settlement and all ledger/inventory/supplier balances with owner/accountant. Run read-only audit, investigate flagged legacy records.
- [ ] Compare HTML, PNG, PDF and physical thermal receipts (short/long items, multiple pages). Test WhatsApp sharing on real phones.
- [ ] Verify products, upload persistence, inventory, stock transfers, expenses, customers, permissions, Back Desk, backups, restore and security across the full master specification.

## Known limitations

This is not the final 1.0.0 production release. Full enterprise scope (including robust payment idempotency for separate payment endpoints, historical product/name snapshots and COGS, complete settlement expense classifications, supplier cash flow, returns/credit notes, mandatory Back Desk MFA, full branch/security audit and all responsive layouts) remains unfinished. No online Wave/Orange Money gateway; all external payments manually confirmed. Browser/printing dimensions are intended layout values and require device verification. Image sharing via browser requires file-sharing capability; direct WhatsApp link shares text, not an automatic attachment. Long PNG tickets and receipts may encounter mobile canvas size limits. No new stock reservation ledger or automated correction of old transactions. Preserve the current source and data until the above release gates pass.
