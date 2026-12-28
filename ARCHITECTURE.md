# Architecture

Diallo & Frères POS: a single Node 22 process that serves an Express API and a React application, with PostgreSQL 16 as the only store. French by default, English supported. Money is XOF, time is Africa/Dakar.

## Map of the code

| Part | Where | Role |
|---|---|---|
| Entry | `server/index.ts` | Security headers, compression, rate limits, health checks (`/healthz`, `/readyz`), static files or Vite |
| Crash guard | `server/async-routes.ts` | Sends a rejected async handler to the error handler instead of ending the process |
| API | `server/routes.ts` | Every route: sign-in, permissions, validation, then a call to storage |
| Data and business rules | `server/storage.ts` | All SQL and every transaction: sales, stock, payments, orders, debts, settlements |
| Owner console | `server/backdesk-console.ts` | Health panel, direct corrections with a reason, correction log |
| Services | `server/services/` | Receipt and report PDF/PNG (Chromium), WhatsApp, images, sign-in guard, posters |
| Shared rules | `shared/` | Used by server and browser: schema, exact money, units, receipts, correction windows |
| Pages | `client/src/pages/` | One file per page, loaded on demand |
| Checkout | `client/src/pos/` | `cart.ts` (rules, no screen), `checkout.tsx`, `customer-dialog.tsx`, `text.ts` (both languages) |
| Public shop | `client/src/pages/guest-shop.tsx` | Catalogue, order, QR ticket, tracking; no account |
| Language | `client/src/lib/{language,french-labels,interface-labels,server-text}.ts` | `t()` for interface text, `serverText()` for text that comes from the server |

## Accounts and permissions

Roles: `employee`, `admin`, `back_desk` (the owner), `developer`. Each request passes these checks on the server; the browser only hides what would be refused.

1. **Session.** Stored in PostgreSQL. One active session per account: signing in elsewhere ends the previous one. A password reset ends all of them.
2. **Page access.** `requireApiPageAccess` guards each API module. Employees use `page_permissions`, or the defaults.
3. **Action permission.** `requireActionPermission` (for example `sales.create`, `expenses.approve`). Employees have none until granted.
4. **Branch.** `resolveRequestedShopId` (reading) and `resolveWriteShopId` (writing). An employee is always held to their own branch. An unknown or inactive branch is an error, never "all branches".

## Money and quantities

The database keeps amounts and stock with two decimals. `shared/guest-order.ts` does the arithmetic with whole hundredths (`bigint`), so there is no floating-point error. A line is rounded once, half up. A unit that cannot be expressed exactly in stock units (for example 1/12 of a box) is refused when the product is saved: count stock in the smallest unit you sell.

## How the parts connect

```mermaid
flowchart LR
  subgraph Buying
    B[Stock received<br/>inventory_batches] -->|unpaid part| SB[Supplier balance]
    SP[Supplier payment] -->|oldest batch first| SB
  end
  subgraph Selling
    C[Checkout or order] --> S[sales + sale_items]
    S -->|oldest batch first| B
    S -->|each batch used| M[stock_movements]
    S -->|unpaid part| CB[Customer balance]
    P[payments] -->|reduces| CB
    P --> S
  end
  D[Manual debts] --> CB
  DP[Debt payments] --> CB
  P -->|cash in| X[Cash settlement]
  DP -->|cash in| X
  E[Approved expenses] -->|cash out| X
  SP -->|cash out| X
  X -->|approved| L[Period locked]
```

### A sale

`POST /api/sales` → checks permission, branch, prices and stock → `storage.createSale`, in one transaction:

1. Lock the customer row, then the product's batches, so two cashiers cannot sell the same last item.
2. Write `sales` and `sale_items`. The server recalculates every price and compares with the total the cashier saw. If they differ, nothing is saved.
3. Take stock from the oldest batches and write one `stock_movements` row per batch used. That journal gives the cost of goods and allows an exact return.
4. Write the payment. Only the amount due is recorded; change is returned to the cashier. Any unpaid part is added to the customer's balance, within the credit limit.

The browser sends a random `checkoutRequestId`. Sending the same sale again returns the first one. Sending a different cart with the same identifier is refused.

### An order

Created at the counter or in the public shop, it does **not** touch stock. `convert-to-sale` runs the same steps as a sale, once. The rest can be paid later. Pickup is possible only when fully paid.

### Correcting

Editing or cancelling a sale is limited in time (Settings → Preferences), needs a permission and is refused for paid, order-linked or settled sales. `rewindSale` returns stock to the exact batches and the debt to the customer. A cancelled sale stays in the database.

### Closing the till

Expected cash = opening float + cash received (sales and debts) − approved expenses − cash paid to suppliers. The cashier enters the counted cash and explains a difference. Once approved, payments and expenses of that person, branch and period can no longer change.

### Reports

Dashboard, reports and branch comparison read the same definitions: cancelled sales are excluded, revenue is after discount, profit = revenue − cost of the batches sold − approved expenses, by expense date.

## Database changes

`shared/schema.ts` describes the tables. `migrations/` holds additive SQL; a new installation runs `npm run setup:local`, an existing one `npm run db:upgrade`, which makes and verifies a backup first, then applies 0023 to 0026 in one transaction. Do not use `db:push` on real data.

## Tests

| Command | What it does |
|---|---|
| `npm run check` | Type check |
| `npm test` | Rules without a database: money, units, cart, receipts, translations |
| `npm run test:integration` | Creates its own database, starts the real server, tests permissions, money, documents and the checkout in a browser, then deletes that database |
| `node --import tsx script/verify-mobile-open.ts` | Built app with simulated data at several screen sizes |
