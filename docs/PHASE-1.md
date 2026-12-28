# Phase 1 pilot · RC14

## Release decision

Use an isolated pilot with synthetic sales first. Keep the laptop database separate. The laptop's HTTP address, bootstrap credentials and PostgreSQL superuser configuration are unsuitable for a live pilot. The configuration check is read-only and reports problems without printing secrets.

## RC14 verification record

The local build and TypeScript check passed along with 67 automated tests. An isolated PostgreSQL 17 database with a restricted application role was used to test the compiled production server. The rehearsal used simulated HTTPS proxy headers and a sample domain. It did not send a WhatsApp message or collect real payments.

| Exercise | Observed result |
| --- | --- |
| Staff sign-in and permissions | A test employee saw personal dashboard revenue only. The server denied access to settings, finance reports and a sale without permission. |
| Account deactivation | The next API request invalidated the session. Reactivation required fresh login. |
| Settlement | An added sale and offsetting expense kept the same net expected cash. Approval and resubmission of stale figures were refused. The fresh submission was approved once. |
| Backup | Restored four synthetic sales, two orders, two inventory batches, four settlement records and six stock movements. Sales and payment totals both matched at 720 XOF. Session rows were excluded. |
| Reconciliation | All 25 checks passed against the synthetic source database. The existing business database requires separate review. |
| Deployment checks | Passed for the simulated pilot with a restricted application role. The laptop configuration remains local. |

## Prepare the environment

1. Use a dedicated PostgreSQL database named `diallo_freres_db`. Follow the fresh setup in the README only for an empty database. Apply migrations through 0021 and ensure the `session` table exists. For an existing installation, check the schema and take a verified backup first. The packaged `dist/table.sql` creates a missing session table on a new installation. Use the schema owner for setup.
2. Use a separate non-superuser application role. Grant database CONNECT, schema USAGE, SELECT/INSERT/UPDATE/DELETE on the application tables and USAGE/SELECT on the application's sequences. The runtime has no reason to own the schema or create permission tables. Keep setup credentials out of the runtime environment.
3. Choose a persistent product image volume and set `PRODUCT_UPLOAD_DIR`. Keep the volume outside the release directory and restrict write access to the service. Include it in the backup plan.
4. Generate independent session and receipt secrets for this environment. Set `SESSION_SECRET`, `RECEIPT_SHARE_SECRET`, `DATABASE_URL`, `TZ=Africa/Dakar` and `PUBLIC_APP_URL` with the HTTPS origin only. Remove the bootstrap `OWNER_PASSWORD` from the runtime. Disable seed and development setup. Review the public shop, guest order and delivery flags separately.
5. Place the private HTTP listener behind **one** trusted TLS reverse proxy. Keep the application port inaccessible to public clients. Configure the proxy to overwrite forwarded client and protocol headers. Set `TRUST_PROXY=true` there. Use the real domain to verify sign-in, logout, receipt links and the ordering QR from another device. Keep the Windows laptop launcher local.
6. Install the locked dependencies including development tools on the build host. Run `npm run release:check`. Ship the matching manifest, lockfile, production startup and preflight scripts, required server modules and dist directory. On a runtime-only installation use `npm ci --omit=dev`. Verify Chromium and its OS dependencies are available to the service account for PDF and PNG rendering.
7. Run `npm run preflight` against the target configuration with Node 22.14 or a compatible runtime. Review every warning. Use `npm start`. Route traffic only after `/readyz` returns HTTP 200. Use `/healthz` for process and release identification. The production preflight does not contact the public domain or test printer hardware.

## Backup and restore rehearsal

Pause writes for the pilot handoff. Use PostgreSQL tools with credentials supplied through a protected connection profile. Select the source instance explicitly in that profile and verify its identity. Write the archive in a restricted directory outside the web root and repository.

```sh
pg_dump -Fc --no-owner --no-privileges --exclude-table-data=public.session -f phase1.dump diallo_freres_db
```

Copy product images from the same checkpoint. Protect the archive and images, including a separate off-host copy. Restore only to a separate, empty database on a test server. The following names refer to that separate server.

```sh
createdb phase1_check_restore
pg_restore --exit-on-error --single-transaction --no-privileges --no-owner -d phase1_check_restore phase1.dump
```

Compare sale counts, sales totals, payment sums, stock, orders and settlement records between source and restore. Confirm there are no restored login sessions. Restore the images to a separate path and check a sample product. For a full app test, use a separate cluster with the required database name and reapply application grants.

## Acceptance checks

- Run the read-only financial reconciliation described in the README before importing any business data and after a restore. Review the exception list. Never manufacture missing batch allocations or repeat a stock deduction.
- Test a staff account with and without sales permission, a disabled account, an owner and a second branch. Confirm the staff dashboard shows only personal revenue.
- Test exact cash, overpayment and change, partial sale, credit collection, return to pickup and retry after a lost response. Compare the payment ledger and inventory before and after. Check the receipt reference stays the same when a balance is paid.
- Submit a cash settlement, change its underlying payments or approved expenses, then confirm approval requires a fresh submission. Reject the old submission, review the new totals and approve once. End cashier activity for that period before final approval. Approval locks the statement, it does not freeze future POS activity.
- On real phones test the category list, bottom navigation, camera, signed receipt links and attached PNG/PDF. Confirm printer output on the shop's paper and verify WhatsApp delivery to a test recipient with consent. No messages are sent by the offline checks.

## Stop or roll back

Stop the pilot if the ledger differs, staff visibility is wrong, the ordering domain fails or the restore cannot be verified. Pause writes, save a fresh incident backup, retain logs without customer data, and switch back to the previous application release with its matching assets if compatible. Do not overwrite transactions taken after a backup. Reconcile any later transactions with the owner before a database recovery.
