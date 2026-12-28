# V6 audited repair — development candidate

Input: user-uploaded `diallo-freres-pos-v6-order-pickup(1).zip`. The original archive was preserved. This is a targeted source repair, not a certified production release or fulfillment of the entire 48-section specification. No VPS, existing database or upload directory was modified. No schema migration is introduced.

## Findings, repairs and evidence

| Area | Confirmed source defect or risk | Change | Verification |
| --- | --- | --- | --- |
| Store navigation | Global overflow-x:hidden creates a scrolling ancestor, interfering with sticky header | overflow-x:clip on global/root layout | Source review; browser fixture blocked |
| Manual order | CSS flex/grid rules override hidden payment/discount controls, while order submission discards those values | explicit [hidden] rule; cache-busted stylesheet; named customer required | Source review; mock browser fixture provided, not executed successfully |
| Collection date | HTML date strings written directly to timestamp column | Validate calendar date and convert to Date | Unit tests pass |
| Scan | Manual ORD references were excluded | Accept generated ORD and QR hex references | Unit test passes |
| Order balance | Legacy delivered/completed orders with balances lacked balance collection UI | Permit valid outstanding collections, guard null balances, refresh related query caches | Source review only |
| Customer payment | Repeated partial payment could debit invoice twice if enough balance remained | Require displayed expected balance, compare inside locked invoice transaction; reject stale balance | Pure helper unit test passes; DB race test pending. Not full idempotency |
| Supplier payment | Supplier total update outside transaction and incomplete batch allocation | Lock supplier/batches, allocate payment across oldest unpaid batches, update balance and payment atomically; reject mismatched ledgers | Source review only |
| Inventory movements | Writes to nonexistent products.currentStock column, incorrect movement cost and mutable posted batch costs | Use batch ledger only; lock product; cost out/damage by actual allocations; preserve cost on returns; reject cross-product batch | Source review only; DB integration pending |
| Stock purchases | Client-provided totals and inconsistent branch/balance updates | Recompute total and outstanding, lock product/supplier, write stock and obligation together | Source review only |
| Product editor | Image clearing and default-unit fallback inconsistency | Normalize empty image URL to null, fallback piece not kg; retain prior upload repair | Existing file-storage tests pass; actual UI upload not verified |
| Settlements | Advanced summary used undefined targetUserId/targetShopId, causing runtime ReferenceError | Remove misplaced creation-only lock logic from read-only summary; creation still checks approved period | Source review and no remaining matching undefined-variable diagnostics |
| Settlement totals | Credit included in electronic collections | Remove credit from electronic collection total | Source review; reconciliation pending |
| Branch isolation | Missing/inactive employee branch could cause unscoped access; writes could create orphan products | Enforce active branch for writes; require explicit branch for multi-branch admin; add invoice access guard | Source review only |
| Freshness | Infinite query cache and wrong invalidation keys | 15-second stale time, refetch on focus; invalidate related order/payment/report data | Source review only |
| Verification | TypeScript noCheck:true masked semantic errors | Default check now enables type checking; separate syntax check; release ID on /healthz | Source verified; full check fails due missing dependencies and potentially other type errors |

## Actual tests

- `npm test`: 23/23 passing (previous 19 tests plus 4 regression tests covering calendar dates, scanner references and stale payment balance).
- TypeScript transpileModule: 150 JS/TS/TSX files, 0 syntax diagnostics. This is not semantic type checking.
- `npm ci --offline --no-audit --no-fund`: failed ENOTCACHED (zod-validation-error); registry DNS was unavailable.
- `npm run check`: attempted, failed; unresolved dependencies and type errors. Do not treat it as passing.
- `npm run build`: attempted, failed because tsx was unavailable.
- Chromium mock fixture: attempted, navigation blocked by environment administrator policy. No browser results certified. `tests/browser-checkout-mock.py` is an optional local regression test with mocked endpoints, not an end-to-end test.
- Offline npm audit returned zero vulnerabilities, but offline advisory coverage is unknown; not a verified security audit.
- Real PostgreSQL transactions, staff/guest browser workflow, security, financial reconciliation and full dependency audit remain unverified.

## Run safely on Windows

1. Keep your running installation and database unchanged. Stop only your old **local test** dev process before starting this copy. Extract into a new empty folder. Do not copy old node_modules or dist. Back up database and uploads; use a separate restored development database. Preserve existing `.env` values privately, changing database connection and product upload folder to test copies. Do not run a reset or db:push on the business database.
2. Check `.env.example`; enable public storefront and guest orders in the local test environment. Select an active default branch; assign employees to an active branch. Multi-branch administrators must choose a branch before creating transactions.
3. Run `npm ci`, `npm test`, `npm run check`, `npm run build`. The check is now genuine and may expose remaining legacy type errors. Do not ignore errors for production release.
4. Run `npm run dev` and in a second terminal `Invoke-RestMethod http://127.0.0.1:5020/healthz`. The `release` must be `v6-audited-repair`. If it is absent, another build is running. Run `npm run smoke` (read-only checks; storefront must be enabled). Refresh browser with Ctrl+F5.
5. Verify product edits and upload on the test database, scan a guest order, pay 50,000 on an 85,000 invoice, then pay 35,000. Confirm no duplicate revenue or stock movement. Check an 85,000 cash invoice with 100,000 tender and 15,000 change. Run a concurrent last-item checkout and repeat identical payment request. Reconcile supplier batch liabilities and settlement receipts. Test actual invoices, reports and keyboard scanner on physical devices.

## Decisions and limitations

- Existing posted purchase amounts are protected from generic edit; use recorded supplier payments and authorized corrections. New additions use a separate batch; returns to a batch cannot exceed the quantity removed. Generic transfer rejected; dedicated transfer workflow is required. This is intentional to avoid silently rewriting history.
- Existing quantity/money scale of 2 decimals preserved. No backfill of historical cost allocation or financial balances. Supplier payment rejects unreconciled legacy balances rather than silently adjusting them. Existing records need reconciliation before use. No direct customer online payment or camera QR scanning added. Separate stock reservation ledger, full Back Desk MFA, audit coverage, complete accounting, and full responsive/product redesign remain unfinished. Expenses without payment-method metadata and initial supplier cash purchases still need work in settlements. No automatic production deployment.
- The exact payment retry guard applies to a stale expected balance, not a persistent payment idempotency key. It cannot prevent all repeated user actions or requests with newly refreshed balances.
- The health endpoint identifies the release, not database readiness. A passing unit test or smoke test alone does not certify the application. No production-ready claim.
