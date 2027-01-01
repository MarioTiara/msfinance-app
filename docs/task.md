# Execution Roadmap — MSFinance

> **Workflow Rule:** Implement **one task at a time** (Backend-First, then Frontend). Every task involving business logic or API endpoints **MUST** include automated tests (Unit, Integration, and/or E2E matching its layer) and pass `npm run typecheck` + `npm test` before being marked as done.

---

# PHASE 1: BACKEND & REST API (`/api/v1/*`)

## Section 1: Foundation, Multi-Tenant Auth & Master Data

### Task 1.1: Project Initialization & Configuration
- [x] Initialize Next.js (App Router, TypeScript), Tailwind CSS, Prisma, Zod, `@serwist/next` (PWA), Vitest, and Playwright
- [x] Configure `next.config.ts` (including Serwist PWA), `tsconfig.json`, `vitest.config.ts`, `playwright.config.ts`, `.gitignore`, and `.env.example`
- [x] Scaffold the folder structure according to `docs/architecture.md`:
  - `src/modules/` (`identity`, `budgeting`, `ledger`, `debt`, `wealth`, `analytics`)
  - `src/shared/` (`db/`, `domain/`, `auth/`, `http/`)
  - `public/icons/` and `test/{unit,integration,e2e}`
- [x] Set up core PWA files: `src/app/manifest.ts`, `src/app/sw.ts` (Network-First/Network-Only for `/api/v1/*`), and `src/app/offline/page.tsx`
- [x] Validate `prisma/schema.prisma` (`npx prisma validate`) and run the initial migration (`npx prisma migrate dev --name init`) if `DATABASE_URL` is configured
- [x] Add 1 sanity test in `test/unit/` to verify Vitest runs properly
- [x] Verify `npm run typecheck`, `npm run build`, and `npm test` pass with zero errors

### Task 1.2: Auth, Household Registration & TenantContext (`identity`)
- [x] Implement `Money` value object & shared HTTP response envelope (`{ success, data, error }`) in `src/shared/`
- [x] Implement password hashing (Argon2/bcrypt), dual-mode Auth middleware (`HttpOnly` cookie + `Authorization: Bearer <jwt>`), and `TenantContext` extractor (never trusting client-supplied `household_id`)
- [x] Implement `/api/v1/auth/register` (Household + Owner), `/api/v1/auth/login`, `/api/v1/auth/logout`, and `/api/v1/auth/me`
- [x] Add unit tests (`test/unit/`) & integration tests (`test/integration/`) verifying auth flows and strict `household_id` isolation

### Task 1.3: Family Members & Granular Authorization (`identity`)
- [x] Implement Member CRUD & Invitation/Creation use cases under `src/modules/identity/`
- [x] Implement Authorization guard helpers (`requireOwner`, `requireMenuAccess`, `getVisibleMemberIds`)
- [x] Implement `/api/v1/members` and `/api/v1/members/[id]/permissions`
- [x] Add unit & integration tests verifying Owner-only access, Menu-Level Permissions (`allowed_menus`), Member-Level Transaction Visibility (`visible_member_ids`), and cross-tenant isolation

### Task 1.4: Guided Onboarding & Family Preset Templates (`budgeting`)
- [x] Implement preset template definitions and atomic idempotent seeding use case for: **Newlywed / Couple**, **Family with Children**, and **Sandwich Generation** (with *Family Support* group)
- [x] Implement `/api/v1/onboarding/apply-template`
- [x] Add unit & integration tests verifying starter category seeding per preset

### Task 1.5: Master Data — Accounts/Wallets & Categories (`budgeting`)
- [x] Implement Accounts CRUD (`BANK`, `EWALLET`, `CASH`, `POCKET`, `CREDIT_CARD` with `credit_limit` & `available_limit`, `is_shared`, `is_emergency_fund`, and Soft Archive `is_active` / `archived_at`)
- [x] Implement Income Categories (`ACTIVE` | `PASSIVE`) and 2-level Expense Categories (Main + Sub-Category, `is_sinking_fund`, Soft Archive `is_active` / `archived_at`)
- [x] Implement `/api/v1/accounts`, `/api/v1/accounts/[id]`, `/api/v1/categories`, and `/api/v1/categories/[id]/archive`
- [x] Add unit & integration tests verifying soft archive rules (no hard delete, hidden from active dropdowns, history preserved) and shared/personal visibility

---

## Section 2: Core Transaction Engine & Versioned Monthly Budget

### Task 2.1: Unified Transaction Engine (`income`, `expense`, `saving`, `transfer`, `adjustment`) (`ledger`)
- [x] Implement atomic (`prisma.$transaction`) Ledger orchestration for:
  - `income`: increases `account_dest` balance
  - `expense`: decreases `account_source` balance, supports `is_reimbursable` / `is_split` flags
  - `saving`: internal `account_source` executes inter-account transfer (neutral to Expense Ratio); external source auto-records `income` + increases target pocket
  - `transfer`: moves balance `account_source` → `account_dest` (neutral to Budget & Ratios); if `adminFee > 0`, atomically logs an `expense` for the fee from `account_source`
  - `adjustment`: quick balance reconciliation to match real wallet balance (neutral to monthly ratios)
- [x] Implement Edit & Delete transactions with full atomic rollback and balance recalculation
- [x] Enforce audit fields (`created_by`, `updated_by`, `updated_at`) and `visible_member_ids` filtering on read
- [x] Implement `/api/v1/transactions` (`GET`, `POST`) and `/api/v1/transactions/[id]` (`GET`, `PATCH`, `DELETE`), plus quick-add category support
- [x] Add unit & integration tests verifying all 5 transaction types, `TRANSFER` + `adminFee`, atomic rollback on failure/delete, and member visibility

### Task 2.2: Versioned Monthly Budget & Auto-Carryover (`budgeting`)
- [x] Implement first-month budget setup (`YYYY-MM`) and **Zero-Friction Auto-Carryover** (lazy cloning of previous month's `monthly_budget_items` for `is_active = true` categories, tracking `source_period_ym`)
- [x] Implement realization aggregator: per-member breakdown, Total Actuals, `Remaining Balance` (`Plan - Actual`), status (`Underspending` / `On Track` / `Overspending`), and **Unbudgeted Expense** surfacing (`Planned: 0`, `Actual: X`, Status: `Overspending`)
- [x] Implement `/api/v1/budgets/[periodYm]` (`GET`, `PUT`) and `/api/v1/budgets/[periodYm]/items`
- [x] Add unit & integration tests verifying auto-carryover cloning, soft-archived category exclusion without altering historical months, and unbudgeted expense calculation

### Task 2.3: Saving, Emergency Fund & Sinking Funds Ledger (`ledger` / `budgeting`)
- [x] Implement Savings & Sinking Fund summary use cases (pocket inflows/Debit, withdrawals/Credit, monthly Net Cashflow, running balance per pocket)
- [x] Implement `/api/v1/savings/summary`
- [x] Add unit & integration tests for running balances and monthly net cashflow

---

## Section 3: Debt & Loan Engine (Fixed & Credit Card)

### Task 3.1: Loan Creation & Installment Auto-Generator (`debt`)
- [x] Implement Loan domain entities, installment auto-generator (exact `Decimal` rounding), and Prisma repositories for:
  - **Fixed Rate Loan:** generates `N` (`tenor_month`) `loan_installments` (`principal / tenor` & `(total_payable - principal) / tenor`)
  - **Credit Card — Full:** generates 1 installment and deducts `available_limit` on linked CC account
  - **Credit Card — Installment:** generates `N` installments (`principal / tenor`) and deducts total principal from `available_limit`
- [x] Implement `/api/v1/loans` (`GET`, `POST`) and `/api/v1/loans/[id]` (`GET`, `PATCH`)
- [x] Add unit & integration tests verifying installment math and CC `available_limit` deduction

### Task 3.2: Debt Payment Transaction Integration (`debt` + `ledger`)
- [x] Integrate atomic `debt_payment` handler into Ledger ACID orchestration:
  - Marks `loan_installment` as `PAID` with `paid_at`
  - Deducts `account_source` balance and reduces `remaining_principal` (auto-marks Loan `PAID_OFF` when all installments paid)
  - Restores Credit Card `available_limit` when paying a CC loan
  - Updates linked bill category actuals in `MonthlyBudget`
  - Full atomic rollback if `debt_payment` transaction is deleted
- [x] Implement `/api/v1/loans/[id]/installments/[installmentId]/pay` (and unified support via `/api/v1/transactions`)
- [x] Add unit & integration tests verifying payment flow, CC limit restoration, and rollback on delete

---

## Section 4: Wealth Management (Investments, Assets, Targets & Event RAB)

### Task 4.1: Investments (`invest`) & Asset Market Value (`wealth` + `ledger`)
- [x] Implement `invest` Buy/Sell transactions (`STOCK`, `REKSADANA`, `GOLD_DIGITAL`, `DEPOSITO`, `BOND`, `OTHER`) with Indonesian Stock formula (`purchase_amount = lots × 100 × price + transaction_fee`) and atomic wallet balance update/rollback
- [x] Implement manual `asset_market_values` CRUD and portfolio current value + unrealized gain/loss calculation
- [x] Implement `/api/v1/investments` and `/api/v1/asset-market-values`
- [x] Add unit & integration tests verifying stock lot math, balance rollback, and unrealized gain/loss

### Task 4.2: Derived Liquid Assets, Physical Assets & Net Worth (`wealth`)
- [x] Implement **Derived Liquid Assets** live aggregation (`accounts` + `investments × asset_market_values`, never duplicated in assets table)
- [x] Implement **Physical Assets** CRUD (`VEHICLE`, `PROPERTY`, `LAND`, `ELECTRONICS`, `PHYSICAL_GOLD`, `OTHER`) with valuation, depreciation/appreciation rates, and annual tax
- [x] Implement **Net Worth Summary** (`Total Derived Liquid Assets + Total Physical Assets - Total Remaining Debt`)
- [x] Implement `/api/v1/physical-assets` and `/api/v1/wealth/net-worth`
- [x] Add unit & integration tests verifying Net Worth accuracy across accounts, investments, physical assets, and remaining debt

### Task 4.3: Financial Targets (Goals) & Auto-Progress (`wealth` + `ledger`)
- [x] Implement Financial Target CRUD and hook auto-progress updates (`current_amount` & completion %) into atomic `saving`, `invest`, and `physical_asset` mutations (create/edit/delete)
- [x] Implement `/api/v1/financial-targets` and `/api/v1/financial-targets/[id]`
- [x] Add unit & integration tests verifying auto-progress increments and rollbacks

### Task 4.4: Event / Project Budgets (RAB) (`wealth` + `ledger`)
- [x] Implement Event Budget (`Planned` vs `Actual` line items, funding source) and hook `event_budget_id` / `event_budget_item_id` into Ledger without distorting regular monthly expense averages
- [x] Implement `/api/v1/event-budgets` and `/api/v1/event-budgets/[id]`
- [x] Add unit & integration tests verifying RAB realization and isolation from regular monthly averages

---

## Section 5: Insights, Visualization & 7 Financial Ratios

### Task 5.1: 7 Financial Health Ratios Engine (analytics)
**UI Design Reference:** `docs/designs/financial-health-ratios.html`
> Use this HTML file strictly to map API response data requirements (displayed fields, health status indicators, target thresholds, or summary aggregations). Ignore CSS/Tailwind styling, SVGs, and dummy values. Return raw structured data (not UI-formatted strings like `"Rp ..."` or `"25%"`).

- [x] Review `docs/designs/financial-health-ratios.html` to ensure all UI data requirements are covered by the API response contract (note any gaps against the current domain model before modifying the schema).
- [x] Implement pure domain calculators and monthly analytics repository for all 7 ratios (`YYYY-MM`), handling zero-income / zero-expense edge cases:
  1. **Savings Ratio:** `(Savings + Investments) / Total Income` (> 20%)
  2. **Debt Service Ratio (DSR):** `Total Monthly Debt Payments / Total Income` (< 30%)
  3. **Expense Ratio:** `Total Expenses / Total Income` (≤ 50%)
  4. **Emergency Fund Ratio:** `Total Emergency Fund / (3–6 × Monthly Expenses)` (≥ 1.0x)
  5. **Investment Ratio:** `Total Investment Value / Total Assets`
  6. **Cash Flow Ratio:** `Total Income - Total Expenses` (Positive)
  7. **Liquidity Ratio:** `Total Liquid Assets / Monthly Expenses` (≥ 3–6x)
- [x] Implement `GET /api/v1/analytics/ratios?period=YYYY-MM` with a response structure aligned to the UI reference data requirements.
- [x] Add unit & integration tests covering all 7 ratios, status evaluation, and zero-income / zero-expense edge cases.

### Task 5.2: Rule-Based Insights & Family Dashboard Aggregations (`analytics`)
**UI Design Reference:** `docs/designs/family-dashboard.html`
> Use this HTML file strictly to map API response data requirements (displayed fields, health status indicators, target thresholds, and summary aggregations). Ignore CSS/Tailwind styling, SVGs, and dummy values. Return raw structured data (not UI-formatted strings like `"Rp 145.250.000"` or `"+4,2%"`).

- [x] Review `docs/designs/family-dashboard.html` to align the dashboard response contract with the UI widgets (note any discrepancies—such as ratio labels differing from Task 5.1's canonical 7 ratios—before modifying the schema).
- [x] Implement the **Rule-Based Insight Engine** evaluating monthly triggers with severity levels (`INFO` / `WARNING` / `CRITICAL`), structured metadata (e.g., category, percentage, spent vs. budget), and action target hints:
  - Budget threshold alerts (e.g., category ≥ 80% warning, > 100% over-budget)
  - Financial health alerts (e.g., Savings Ratio < 20%, DSR > 30%)
- [x] Implement **Family Dashboard Aggregations** for a given `period` (`YYYY-MM`):
  - **Net Worth Summary:** Total net worth, month-over-month change percentage, and Liquid vs. Physical assets breakdown (amount & share %)
  - **Monthly Cash Flow Strip:** Total income, total expense, and remaining spendable balance
  - **Financial Health Ratios Summary:** Compact list of the 7 ratios from Task 5.1 with value and status indicator (`HEALTHY` / `WARNING` / `CRITICAL`)
  - **Top Active Insight(s):** Prioritized rule-based alert(s) for the current period
  - **Recent Family Transactions Snapshot:** Latest transactions with member name, account name, type/category, amount, and timestamp
  - *(Optional/if needed by secondary charts)* Supporting chart aggregations (*Budget vs. Actual*, *Income vs. Expense* multi-month trend, *Expense Distribution by Category*)
- [x] Implement `GET /api/v1/analytics/dashboard?period=YYYY-MM` and `GET /api/v1/analytics/insights?period=YYYY-MM`.
- [x] Add unit & integration tests verifying insight triggers (including 80%+ budget warning, over-budget, Savings Ratio, DSR), net worth/asset breakdowns, and dashboard aggregations.
---

## Section 6: Automation, Notifications & Data Export

### Task 6.1: Recurring Transactions Engine (`analytics` + `ledger`)
- [ ] Implement Recurring Rules CRUD (`WEEKLY`, `MONTHLY`, `YEARLY`), `next_run_date` advancement, `auto_post` vs `confirm-first` execution, and idempotent secured cron runner (`CRON_SECRET`)
- [ ] Implement `/api/v1/recurring-rules` and `/api/v1/cron/recurring`
- [ ] Add unit & integration tests verifying scheduling, idempotency, and `CRON_SECRET` protection

### Task 6.2: Notification Engine (`analytics`)
- [ ] Implement Notification repository, in-app inbox endpoints (`/api/v1/notifications`, mark as read), email sender adapter, and secured cron endpoints (`/api/v1/cron/bill-reminders`, `/api/v1/cron/weekly-digest`) covering:
  - **Over-Budget Alert:** 80% warning & >100% over-budget triggered on `expense`
  - **Bill Due Reminder:** D-3 and D-1 reminders for unpaid `loan_installments` and recurring bills
  - **Weekly Financial Digest:** weekly summary email
- [ ] Add unit & integration tests verifying alert thresholds and reminder windows

### Task 6.3: Household Data Export (CSV / Excel) (`analytics`)
- [ ] Implement `/api/v1/export/transactions?format=csv|xlsx&period=YYYY-MM`
- [ ] Add integration tests verifying household-scoped export (zero cross-tenant leakage & member visibility enforcement)

---

# PHASE 2: FRONTEND UI (MOBILE-FIRST PWA) & LAUNCH READINESS

> **UI Standard:** Follow `docs/DESIGN.md` for color tokens, typography (`tabular-nums`), responsive shell (`< 768px` Bottom Navigation Bar + `>= 768px` Left Sidebar), and all 4 required UI states (Loading Skeleton, Empty, Error, Offline).

## Section 7: Mobile-First PWA UI Implementation

### Task 7.1: App Shell, Auth, Onboarding & Master Data UI
- [ ] Build mobile-first responsive layout (Bottom Navigation Bar for mobile, Sidebar for desktop) respecting `allowed_menus`
- [ ] Build Login, Register Household, and Guided Onboarding preset selection screens
- [ ] Build Authorization/Members settings page, Accounts/Wallets management page, and 2-level Categories management page (with Soft Archive toggle)
- [ ] Add Playwright E2E tests (`test/e2e/`) for registration, onboarding preset selection, and responsive navigation on mobile (`390×844`) & desktop viewports

### Task 7.2: Quick-Add (≤ 5s), Transactions, Monthly Budget & Savings UI
- [ ] Build Quick-Add Transaction drawer/page (≤ 5 seconds entry) supporting `income`, `expense`, `saving`, `transfer` (+ optional `adminFee`), `adjustment`, and inline quick-add category
- [ ] Build Transaction Feed with filters (member, type, category, month) and Edit/Delete actions
- [ ] Build Monthly Budget screen with Auto-Carryover banner (*"Budget is active based on last month—want to adjust?"*), member breakdown, Unbudgeted Expense section, and status badges
- [ ] Build Savings/Pockets overview UI
- [ ] Add Playwright E2E tests covering logging `EXPENSE`, `TRANSFER` (+ `adminFee`), `SAVING`, and verifying live wallet balance & monthly budget updates

### Task 7.3: Loans, Credit Cards & Installment Tracker UI
- [ ] Build Debt & Loans dashboard showing active loans, remaining principal, CC limit utilization, and upcoming installments
- [ ] Build Create Loan form (Fixed Rate, CC Full, CC Installment) and one-tap "Pay Installment" flow
- [ ] Add Playwright E2E test for creating a loan and executing `DEBT_PAYMENT`

### Task 7.4: Portfolio, Net Worth, Targets & Event RAB UI
- [ ] Build Investment Portfolio & Market Value update page
- [ ] Build Net Worth & Physical Assets page (Derived Liquid vs Physical Assets breakdown)
- [ ] Build Financial Targets progress cards and Event/Project RAB planner UI

### Task 7.5: Family Dashboard, Charts, 7 Ratios & Insights UI
- [ ] Build main Family Dashboard (load time < 1.5s) featuring Net Worth card, 7 Financial Ratios grid, *Budget vs. Actual* chart, *Income vs. Expense* trend, *Category Pie/Bar* chart, and Rule-Based Insights feed

### Task 7.6: Automation, Notifications Inbox & Export UI
- [ ] Build `/settings/automation` screen featuring Recurring Rules management, Notification Inbox (Over-Budget, Bill Due, Weekly Digest with mark-as-read), and CSV/Excel Export trigger

---

## Section 8: Full E2E Testing, Performance & MVP Launch Readiness

### Task 8.1: E2E Verification, Performance & Production Deployment
- [ ] Complete Playwright E2E suite (`test/e2e/`) covering multi-tenant isolation (Household A vs B), granular RBAC, end-to-end financial consistency (Income → Expense → Budget Auto-Carryover → Debt Payment → Net Worth & 7 Ratios), and PWA offline fallback (`/offline`)
- [ ] Verify Service Worker caching rules (no stale `/api/v1/*` responses) and NFR targets (daily transaction entry ≤ 5s, dashboard load < 1.5s)
- [ ] Run full verification (`npm run typecheck`, `npm test`, `npx playwright test`, `npm run build`)
- [ ] Prepare production environment variables, database migration script, external cron triggers, and deploy MVP