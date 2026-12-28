# V6 preliminary patch — NOT production ready
Original V5 archive preserved. No database or deployment touched.

| Area | Change | Verification |
|---|---|---|
| Storefront | Root opens guest shop; staff entry at /staff; private app dynamically imported | Source inspection only |
| Private routing | Unauthenticated protected route redirects to public root | Browser test pending |
| API | Generic unhandled 5xx errors, JSON API fallback, liveness endpoint | Runtime test pending |
| Rate limiting | Shared route groups, expired bucket cleanup, bounded map | Runtime/load test pending |
| QR | Reject loopback/non-HTTPS production poster URL | Runtime test pending |

Existing code has guest ordering, receipt sharing, branch permissions, FIFO deductions and technical console; none are certified by this patch. Existing /login remains a compatibility alias. Guest orders require ENABLE_GUEST_ORDERS=true. No schema changes. No full financial, localization, MFA, accessibility, responsive or module audit completed. Existing setup provisions owner as back_desk; separate technical account authorization needs redesign. Do not use db:push on an existing business database.

## Actual test results
npm ci could not complete in this environment; registry DNS unavailable. npm run check failed due to missing dependency type definitions. npm run build failed because tsx was unavailable. npm audit failed with EAI_AGAIN registry.npmjs.org. No database integration or browser tests executed. No screenshots generated. No claim of production readiness.

## Local verification (PowerShell)
Extract into a new directory. Use Node 22. Run npm ci, npm run check, npm run build, npm audit. Copy .env.example to .env and configure a dedicated disposable local database and strong secrets. Use npm run setup:local only for an empty dedicated database; it refuses nonempty databases. Run npm run dev. Check /, /shop, /staff, /healthz, and unauthenticated protected routes. Do not deploy until all acceptance tests and migration review are complete.

## Existing data
Before any future upgrade, take a PostgreSQL pg_dump -Fc backup and copy the upload directory. Verify restoration to a separate database. This patch contains no migration and does not authorize schema synchronization. Preserve original archive for rollback.
