# UGA Arena

The web system for the **Company Welfare Association**. It covers welfare members, annual committees, role- and position-based access control, events (Awurudu Uthsawaya, UGA Battle and custom events), financial management with approvals, a merchandise store with cash and bank-transfer payments, inventory, reports and notifications. All amounts are in LKR.

**One application, no separate back end.** The React front end talks directly to **Supabase**: Postgres, Auth and Storage. All business rules run inside the database as row-level-security policies and `SECURITY DEFINER` functions, so they hold no matter how the database is reached.

| Layer | Technology |
|---|---|
| UI | React 19, TypeScript, Vite, Tailwind CSS v4, Radix primitives (shadcn-style), Recharts, lucide icons |
| Data | Supabase Postgres (RLS on every table, RPC functions for every sensitive write) |
| Auth | Supabase Auth (email + password; staff may sign in with their username) |
| Files | Supabase Storage (avatars, event banners, product images: public; payment slips, receipts and documents: private) |
| Exports | ExcelJS (.xlsx) and jsPDF (PDF), generated in the browser; every export is logged |

---

## 1. First-time setup

### 1.1 Requirements
* Node.js 20+ (LTS)
* A Supabase project

### 1.2 Configure the app
Copy `.env.example` to `.env.local` and fill in the values from **Supabase → Project Settings → API**:

```
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

> Only the **publishable** (anon) key belongs in the app. **Never** put the secret / `service_role` key in this project, a `.env` file or the browser. If the secret key has ever been shared in chat, email or a ticket, rotate it now: Supabase → Project Settings → API Keys.

### 1.3 Create the database
1. `npm install`
2. `npm run db:bundle` writes `supabase/setup.sql` from `supabase/migrations/0001…0006`.
3. In Supabase, open **SQL Editor → New query**, paste the whole of `supabase/setup.sql` and click **Run**. Run it once, on an empty project.

This creates every table, function, policy, storage bucket and the seed data: roles, committee positions, the permission matrix, event categories, Awurudu Uthsawaya 2027, UGA Battle 2027, finance and product categories, and settings. **No demo financial data is created.**

### 1.4 Create the Super Admin
1. `npm run dev` and open http://localhost:5173/admin/login
2. Choose **Request access** and register with your own email. Confirm the email if your project requires confirmation.
3. In the Supabase SQL Editor run:
   ```sql
   select public.make_super_admin('you@company.lk');
   ```
   This only works from the SQL editor and only while no Super Admin exists. After that, the Super Admin role can move only through the in-app **two-step transfer** (Settings → Super Admin transfer).
4. Sign in. Then fill in **Settings** (organisation, contact, bank details), add **Members**, create the **Annual Committee**, and approve other staff accounts in **Users**.

### 1.5 Recommended Supabase settings
* **Authentication → URL configuration:** set the Site URL to your deployed URL and add `<site>/admin/reset-password` and `<site>/account` to the redirect URLs.
* **Authentication → Providers → Email:** keep "Confirm email" on.
* **Housekeeping:** `run_daily_checks()` expires unpaid orders past their hold time and raises low-stock and budget alerts. The app runs it automatically the first time a staff member opens the admin area each day. To run it on a schedule instead, enable **pg_cron** and add:
  ```sql
  select cron.schedule('welfarehub-daily', '0 1 * * *', $$select public.run_daily_checks()$$);
  ```

---

## 2. Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Development server on http://localhost:5173 |
| `npm run build` | Typecheck and production build into `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm run db:bundle` | Combine the migrations into `supabase/setup.sql` |
| `npm run test:db` | Database scenario test: applies `setup.sql` to an in-memory Postgres (PGlite) and checks access control, approvals, stock and accounting |
| `npm test` | Bundle, then the database test, then the typecheck |

### What the database test covers
`supabase/tests/scenario.test.mjs` runs 27 checks as different users (Super Admin, finance reviewer, event coordinator, plain staff, guest, registered customer):

* New staff accounts start pending; no self-elevation; only one Super Admin, who cannot be deactivated; inactive accounts lose all access.
* Committee positions grant permissions only through an active term. Members cannot appoint themselves.
* Event coordinators manage only their own event and cannot approve its spending. Event-specific grants apply to one event only.
* Expenses go submit → review → approve with three different people. Approved records cannot be edited or deleted. Income has a duplicate guard.
* Guests see store prices but never cost prices. Prices are computed on the server. Stock is reserved and overselling is refused.
* A claimed membership gives no discount until an administrator verifies it.
* Bank-transfer slips can only be uploaded for that order and need staff verification; a receipt number is issued on verification.
* Delivery deducts stock and records COGS. The finance summary keeps ledgers separate and counts merchandise once. Refunds reduce net sales.
* Users without permission cannot read finance data. Event duplication copies no money. The Super Admin transfer is two-step. The audit log cannot be changed.

The Supabase-specific `auth` and `storage` schemas are replaced by small stand-ins (`supabase/tests/supabase-stubs.sql`). After deploying, also click through the main flows once on the real project.

---

## 3. Deployment
The app is a static site. Run `npm run build` and host `dist/` on any static host, for example Netlify, Vercel, Cloudflare Pages or Supabase hosting.

* Set the two `VITE_SUPABASE_*` variables in the host's build settings.
* Add a single-page-app fallback so every path serves `index.html`. Netlify: `_redirects` with `/* /index.html 200`; Vercel rewrites work too.
* Add the deployed URL to Supabase Auth's Site URL and redirect URLs.

### Invoice emails (Vercel only)
When a payment is recorded, `api/send-receipt.js` emails the paid invoice to the buyer from a Microsoft 365 mailbox (Microsoft Graph). It needs migration 0040 and four environment variables in Vercel (names and meanings are in `.env.example`); until they are set, nothing is sent and everything else works as before. In Microsoft Entra: register an app, give it the **application** permission Microsoft Graph > Mail.Send, grant admin consent, create a client secret, and limit the app to the one sending mailbox with an Exchange Online application access policy (`New-ApplicationAccessPolicy -AccessRight RestrictAccess`); without it the app could send as any mailbox.

---

## 4. How access control works

### Levels
| Level | Who | Notes |
|---|---|---|
| 1 | **Super Admin** | Exactly one. Full access. Cannot be deleted or deactivated; changes only by a two-step transfer with password re-entry. Only role allowed to manage the permission matrix and event-specific access. |
| 2 | **Administrators** (Welfare Admin, Finance Manager, …) | Permissions come from their system role. Only the Super Admin can change level-1/2 accounts. |
| 3 | **Welfare hierarchy** (President, VP, Secretary, Treasurer, …) | Permissions come from the committee position they hold **in the active term**, within their appointment dates. |

### Permission check order (`_has_permission`)
1. Inactive account → **deny**
2. Super Admin → **allow**
3. Personal override: an explicit **deny** wins; an **allow** may have an expiry date.
4. System-role permissions.
5. Committee-position permissions (active term, active assignment, active member).

Every module has six actions: **view, create, edit, delete, approve, export**. The matrix is under **Access Control** (Super Admin only), and every change is audited.

### Event-level access
* An event's **coordinator** can view, manage, manage participants and sponsors, submit expenses, record income and view the event's finances. They **cannot approve** its spending.
* The Super Admin can grant any user specific permissions on one event (Access Control → Event access, or the event's Access tab).
* Module permissions apply by event type: Awurudu events → `awurudu`, sports events → `uga_battle`, others → `events`. The `events` module covers all types.

### Other safeguards
* Welfare **membership is separate from login accounts**. A member record grants nothing until it is linked to a user and that member holds a position.
* Removing someone from a committee deactivates the assignment; history is never deleted.
* All logins, permission changes, approvals, payments, exports and settings changes are written to the **audit log**, which cannot be edited or deleted.

---

## 5. Finance rules

* **Approval workflow:** expense submitted → finance **review** (`financial_management.approve`) → final **approval** (`expense_approvals.approve`). Submitter, reviewer and approver must be three different people (enforced by the database). The review step can be switched off in Settings.
* Income recorded by someone with `income_transactions.approve` is approved immediately; otherwise it waits for approval.
* **Only approved records count** in totals. Pending, rejected, withdrawn and superseded records stay visible for audit.
* Approved records are **frozen**. Mistakes are fixed by a **correction**, which goes through approval again and supersedes the original.
* **Duplicate guard:** an identical amount, date, category, event and reference (or vendor) is blocked unless the user confirms. Every form submission carries an idempotency key, so a double click cannot create two records.

### Ledgers
| Income | Expenses |
|---|---|
| Event income | Event expenses |
| General welfare income | General welfare expenses |
| Membership income | Merchandise operating expenses |
| **Merchandise sales** (from paid orders only) | Merchandise stock purchases |

**Merchandise income is never entered as a transaction.** It comes only from verified order payments, so it cannot be counted twice. The finance summary shows:

* **Gross sales − discounts − refunds = net sales**
* **Net sales − COGS = gross profit.** COGS is recorded at weighted-average cost when an order is delivered.
* **Gross profit − merchandise operating expenses = operating profit**
* **Available balance** = approved income + verified payments − refunds − approved expenses

---

## 6. Store, payments and stock

* Visitors can buy as guests or with a customer account. Track an order with its order number and email.
* **Prices are decided by the database at checkout.** Promotional price applies to everyone when cheaper. **Member price** applies only when an administrator has verified the customer against a welfare member record (Members → Store verification). A typed member number alone never gives a discount.
* **Payment methods:** Cash and Bank Transfer only (card is disabled until a gateway is added).
  * **Cash:** staff record the collection; a receipt number is issued.
  * **Bank transfer:** the customer uploads a slip and reference; finance staff must **verify against the bank account**. A slip upload never marks an order paid. Each transfer reference can be used only once.
* **Stock policy:** placing an order **reserves** stock, cancelling **releases** it, delivering **deducts** it. Unpaid pending orders expire after the configured number of hours (default 72) and release their stock. Stock can only change through Inventory (stock in / adjustment) and orders, never by direct edits. Low-stock alerts go to inventory staff.
* Order statuses: pending → confirmed → processing → ready for collection → delivered (requires payment), or cancelled.

### Staff sales (office sales, e.g. UGA umbrellas)

**Admin → Staff Sales** replaces the umbrella sales spreadsheet.

* **New sale:** pick the item, quantity, employee name, email and department. Tick *Paid now* to take cash, and *Handed over now* to give the goods at once.
* **Paid:** records the cash and issues the next office receipt number (`HO-022`, `HO-023`…). The prefix is the `counter_receipt_prefix` setting. Online shop receipts keep their `RCT-` numbers.
* **Hand over:** deducts the stock and closes the sale.
* **Stock in hand:** stock stays in the stores until someone collects it with **Take from stores**; that step can also return items. *In my hand* = taken from stores − handed over. A sale can only be handed over from what is in hand.
* **Profit** tab: profit on sales, profit already collected, cash still to recover against stock bought, and profit by department. It is visible to reports, finance and inventory users.
* **Receipts** print on A4 with a customer copy and an office copy.
* **Invoices:** the first print assigns the number `INV-YYYY-NNNNNN`. Reprints keep it.
* **Pending by department** lists everyone who still owes money.
* **Export Excel** gives the same layout as the old sheet.
* Staff sales are never auto-cancelled. They stay open until paid or cancelled from the order page.

**Importing the old sheet (one time).** This was done for `Umbrella Sales - Head Office.xlsx`.

1. Run `node scripts/import-umbrella-sheet.mjs "<file.xlsx>" --stock 200 --cost 1271`. This writes `supabase/imports/umbrella_head_office.sql`.
2. Run migration `0009` and then that file in the Supabase SQL Editor.

The import refuses to run twice. Paid rows keep their HO receipt numbers and are recorded as collected by the Super Admin.

---

## 7. Project layout

```
supabase/
  migrations/0001_core_access.sql      roles, positions, permissions, users, members, committees, audit, notifications, Super Admin transfer
  migrations/0002_events.sql           events, games, teams, participants, results, sponsors, event permissions
  migrations/0003_finance.sql          income, expenses, approvals, corrections
  migrations/0004_merchandise.sql      products, variants, orders, payments, refunds, inventory movements, storefront views
  migrations/0005_reports_storage_grants.sql  report functions, storage buckets, function grants
  migrations/0006_seed.sql             roles, positions, permission matrix, categories, flagship events, settings
  setup.sql                            generated: all of the above in one file
  tests/                               PGlite scenario test
src/
  lib/            supabase client, auth/permissions context, cart, exports, hooks, formatting
  components/     UI kit, charts, finance components, generic CRUD table
  layouts/        public site and admin shell
  pages/public/   home, events, shop, product, cart, checkout, order tracking, customer account, contact
  pages/admin/    dashboard, members, committees, org chart, users, access control, events, finance, approvals,
                  products, orders, payments, inventory, reports, notifications, audit log, settings, profile
```

## 8. Changing the database later
Add a new numbered file such as `supabase/migrations/0007_….sql`, run it in the SQL Editor, then run `npm run db:bundle` and `npm run test:db`. Do not edit migrations that have already been applied to production.
