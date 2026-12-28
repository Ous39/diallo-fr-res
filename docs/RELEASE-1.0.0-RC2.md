# Diallo & Frères POS 1.0.0-rc.2

## Using the upgrade

With the previous RC1 schema, no new migration or data reset is needed. Keep existing configuration and product uploads. Use a separate test installation with a restored database for acceptance. Stop the old test server before starting the new version on the same port. After `npm run dev`, open [staff sign-in](http://127.0.0.1:5020/staff) and check that [healthz](http://127.0.0.1:5020/healthz) reports `1.0.0-rc.2`. The public shop lives at `/shop` and `/`.

- In **Products**, search by name or SKU and narrow by category. Searching for “cable” also matches “câble”. Counts reflect the current search and category. Low stock includes positive quantities up to the configured threshold. Zero stock is counted separately.
- Select **Archived** to find products and restore them. Restoring keeps the existing inventory, pricing and online visibility setting. A previously visible product may appear in the public shop again. Archive and restore require product editing permission.
- For a new product, accept the suggested SKU or enter your own. The product API checks for duplicates in the branch, including archived products, ignoring case and surrounding spaces. Concurrent requests use a PostgreSQL transaction lock. Existing duplicates are unchanged. Direct database imports bypass the application check.
- Changing a base price in the editor also updates the matching stock unit’s selling price. Other units retain their custom prices. Changing the selling price for the base unit updates the corresponding product field. Review older products where stored prices already differ.
- If there is less than one default unit left, checkout can select a smaller configured selling unit. Verify the unit shown in the cart. The system keeps two-decimal stock precision.

## Engineering changes

Staff screens load on demand. The generated App JavaScript file fell from 2,324 kB to 389 kB before compression in the local builds. This measures a single file. Individual screens load additional files.

TypeScript now checks null and undefined values. Drizzle excludes generated identity fields automatically. The manual debt tables keep explicit serial ID exclusions. The inactive Replit storage examples are preserved in `docs/legacy-replit`. Product uploads continue to use the local image service.

## Verification

The local checks used Node 22.14, the installed dependencies, and a separate PostgreSQL 17 instance with synthetic records, private test credentials and a separate uploads directory. Browser checks used headless Chromium and desktop and mobile viewport sizes.

- All 36 tests passed with `npm test`. Both `npm run check` and `npm run build` passed. The build reported stale browser compatibility data and a PostCSS source-path warning.
- Local smoke checks covered the release ID, homepage, unauthorized access to five staff endpoints and the public catalogue response.
- Identical SKUs submitted concurrently with different capitalization created one product. Receiving a 100-metre roll, archiving and restoring it preserved the stock and public catalogue entry after restoration.
- Selling 25 metres at 12 XOF with 500 XOF tender returned 200 XOF change. A repeated request left 0.75 rolls. Competing checkouts for the last available quantity succeeded once.
- Chromium checks covered catalogue search, low stock, mobile archive and restore, editing a roll price from 1,000 to 1,250 XOF while retaining 12 XOF per metre, and adding the smaller unit twice in both checkout languages.
- A 120 XOF guest order was submitted twice with one request ID. A 50 XOF deposit left 70 XOF due. The API rejected early pickup, accepted the remaining payment once on retry, and then marked the order collected. The 10 metres were deducted once.

## Remaining checks

This is a local release candidate. No production deployment or customer data migration was performed. The local tests used the existing dependency installation. A clean dependency installation and current advisory audit, physical printer and scanner tests, full permissions and branch checks, backup recovery, and accounting reconciliation remain open. See [the acceptance checklist](../ACCEPTANCE.md) and [RC1 release gates](RELEASE-1.0.0-RC1.md).
