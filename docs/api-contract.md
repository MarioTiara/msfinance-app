# Product Requirements Document (PRD) — MSFinance

**Document Status:** Draft v1.2 (MVP Scope Locked — Auto-Carryover Budgeting, Transfer & Balance Adjustment)  
**Product Name:** MSFinance  
**Target Market:** Commercial B2C Multi-Tenant Family Financial Management  
**Target Platform (MVP):** Mobile-First Web App / Progressive Web App (PWA) accessible via mobile and desktop browsers  
**Primary Currency / Locale:** IDR (Rp) — Multi-currency ready in architecture  

---

## 1. Product Overview & Objectives

### 1.1 Product Vision
**MSFinance** is a multi-tenant family budgeting, transaction tracking, and wealth management application. Each family operates within an isolated **Household Workspace** with strict data boundaries, where all modules—income, monthly budgets, daily expenses, savings, transfers, debt, investments, assets, and financial health ratios—are automatically interconnected (*single entry, multi-impact*).

### 1.2 Core Objectives
1. Record all family cash flows (active/passive income, daily expenses, savings, inter-account transfers, balance adjustments, debt installments, and investments) within a single unified system.
2. Provide versioned monthly category budgeting with a zero-friction **Auto-Carryover** workflow and **Soft Archive** support for retired categories.
3. Track **Net Worth** accurately by separating **Derived Liquid Assets** from **Physical Assets**, while monitoring progress toward **Financial Targets** and **Event/Project Budgets (RAB)**.
4. Manage debt commitments (*Fixed Rate Loan*, *Credit Card Full*, *Credit Card Installment*) linked directly to payment transactions and credit card limits.
5. Deliver visualizations, 7 automated financial health ratios, rule-based insights (e.g., *"Transportation category exceeded budget by 10% this month"*), recurring transactions, and proactive notifications.

### 1.3 Scope Boundaries (MVP vs. Out of Scope)
- **Target Platform (MVP):** Mobile-First Web App / Progressive Web App (PWA), accessible via mobile and desktop browsers.
- **In-Scope (MVP):** All core family modules (Multi-tenant Household & Granular RBAC, Onboarding Templates, Wallets/Pockets with Quick Reconciliation, Categories with Soft Archive, Unified Transactions including Transfer & Balance Adjustment, Versioned Monthly Budgets with Auto-Carryover, Saving/Emergency/Sinking Funds, Debt Engine [Fixed, CC Full, CC Installment], Investments & Manual Market Value, Derived & Physical Assets, Financial Targets, Event RAB, 7 Ratios & Insights, Recurring Engine, Notification Engine).
- **Out of Scope (Post-MVP):**
  - **Native Mobile Application (Flutter for Android/iOS):** Planned for a subsequent phase consuming the same backend REST API.
  - **Floating Rate Loan Engine:** Dynamic mortgage/KPR interest calculation via background worker and banking rate integration.
  - **Monetization, Subscription & Billing Plan:** Free vs. Pro feature gating and payment gateway integration.
  - **Open Banking & Live Market Price APIs:** Automated bank statement sync and real-time asset pricing (MVP uses manual/semi-automated input).

---

## 2. Multi-Tenant Architecture & Authorization

### 2.1 Household Isolation (Family Boundary)
- Each family is represented by a unique `household_id`.
- All transactional and master data tables must include a `household_id` column and enforce strict data isolation (*Row-Level Security / tenant scoping*) so data between families can never leak or overlap.

### 2.2 Roles & Granular Access Control
Each *Household* consists of 1 **Main Account (Owner)** and multiple **Family Members** (Spouse, Children, or Other Members). Through the **Authorization** menu (`PATCH/PUT /api/v1/members/[id]/permissions`), the *Main Account* can configure:
1. **Menu-Level Permission (`allowedMenus`):** Define which modules each member can access (e.g., children can only access *Transaction Record* and *Monthly Budget* for their allowance without access to *Income*, *Assets*, or *Debt*).
2. **Member-Level Transaction Visibility (`visibleMemberIds`):** Define whose transactions a specific member can view within the same household (e.g., Husband & Wife can view all transactions; Children can only view their own).
3. **Category-Level Access Control (`isCategoryRestricted`, `allowedCategoryIds`):** Optionally restrict a non-owner member to an explicit allowlist of household category IDs (`GET /api/v1/auth/me`, `GET /api/v1/members`, and `PATCH/PUT /api/v1/members/[id]/permissions` expose `isCategoryRestricted` and `allowedCategoryIds`; all `allowedCategoryIds` must belong to the same `householdId`). When `isCategoryRestricted` is `true`:
   - `GET /api/v1/categories` returns only categories in `allowedCategoryIds` (plus parent main categories flagged `isHierarchyContextOnly: true` for 2-level display).
   - `GET /api/v1/budgets/[periodYm]` filters `monthly_budget_items` and actuals strictly to `visibleMemberIds` and `allowedCategoryIds`, recalculating all totals, shares, and unbudgeted expenses solely from filtered items so total family budgets are never leaked.
   - `PUT /api/v1/budgets/[periodYm]` and `/api/v1/budgets/[periodYm]/items` return `403 Forbidden` (read-only budget access for category-restricted members).
   - `GET/POST/PATCH/DELETE /api/v1/transactions` enforce both `visibleMemberIds` and `categoryId IN allowedCategoryIds`, returning `403 Forbidden` for unallowed categories or inaccessible accounts.
4. **Wallet Visibility:** Each account/wallet can be marked as **Shared** or **Personal**.

---

## 3. Connected Financial Engine (Single Entry, Multi-Impact)

Every transaction logged by a user triggers cross-module updates automatically within a single atomic database transaction (ACID):

| Transaction Type | Automated Cross-Module Impact |
| :--- | :--- |
| `income` | Increases `account_destination` balance + updates Cash Flow + serves as the denominator for the 7 monthly financial ratios. |
| `expense` | Decreases `account_source` balance + updates `MonthlyBudget` actuals for the category (or logs as *Unbudgeted Expense*) + checks over-budget alert triggers + (optional) updates `EventBudget (RAB)` actuals. |
| `saving` | **If `account_source` is internal:** performs an inter-account transfer (`account_source` decreases, `target_wallet/pocket` increases) without inflating the *Expense Ratio*.<br>**If external source:** automatically records an `income` transaction + increases `target_wallet/pocket` balance.<br>**If linked to `financial_target_id`:** updates financial target progress. |
| `transfer` | Moves funds neutrally between two accounts (`account_source` decreases, `account_dest` increases) without affecting Income, Expense, Monthly Budget, or Savings Ratio. If an optional `admin_fee > 0` is provided, atomically records a separate `expense` transaction for the fee from `account_source`. |
| `adjustment` | Reconciles an account's balance to match its actual real-world balance (`actual_balance - current_balance`) without distorting monthly Income/Expense ratios. |
| `invest` | Decreases `account_source` balance (on Buy) or increases balance (on Sell) + logs instrument details (`unit/lot`, `price`, `fee`) in `investments` + updates derived liquid asset value + (optional) updates `financial_target_id` progress. |
| `debt_payment` | Decreases `account_source` balance + updates `loan_installment` status to `PAID` + reduces remaining debt principal + (for Credit Cards) restores `available_limit` + updates bill category actuals in `MonthlyBudget`. |

---

## 4. Functional Requirements & Use Cases

### 4.1 Onboarding & Family Preset Templates
- When registering a new *Household*, the system offers customizable starter category templates:
  - **Newlywed / Couple** (*Needs, Bills, Wants, Savings*).
  - **Family with Children** (adds child care & education categories).
  - **Sandwich Generation** (adds a *Family Support* group such as parents' insurance/BPJS, sibling allowance, tuition/housing).

### 4.2 Master Data: Accounts & Categories
- **Accounts / Wallets:** Supports `Bank`, `E-Wallet`, `Cash`, `Shared Pocket / Sinking Fund`, and `Credit Card` (tracks `credit_limit` & `available_limit`).
  - Supports `is_shared`, `is_emergency_fund` (used for the Emergency Fund Ratio), **Quick Balance Adjustment** (reconciliation), and **Soft Archive (`is_active`, `archived_at`)**.
- **Income Categories:** CRUD income categories with mandatory classification: `ACTIVE` (Salary, Allowance, Business, Freelance) or `PASSIVE` (Dividends, Interest, Rental).
- **Expense Categories:** 2-level hierarchy:
  - **Main Category:** e.g., `Needs`, `Bills / Installments`, `Family Support`, `Occasional Expense`, `Wants`, `Savings`.
  - **Sub-Category:** e.g., `Groceries`, `Transportation`, `Electricity`, `Tuition`, `Vehicle Tax`.
  - **Additional Attributes:**
    - `is_sinking_fund`: Flags categories whose monthly allocations accumulate for periodic expenses (annual/semesterly).
    - **Soft Archive (`is_active`, `archived_at`):** Categories are never hard-deleted. Archiving a category (`is_active = false`) removes it from transaction input dropdowns and future monthly budgets while preserving 100% of historical transaction logs and past budget reports.

### 4.3 Unified Transaction Record
- Records all transaction types (`income`, `expense`, `saving`, `transfer`, `adjustment`, `invest`, `debt_payment`) with attributes: `date`, `member_id`, `type`, `amount`, `category_id`, `account_source_id`, `account_dest_id` (for transfers/savings), `note`, `financial_target_id` (optional), `event_budget_id` (optional), `admin_fee` (optional for transfers), and `is_reimbursable / split` flag.
- Supports *Edit* and *Delete* operations that automatically rollback and recalculate account balances, budget actuals, and target progress.
- Quick-add category option directly from the expense entry form.

### 4.4 Versioned Monthly Budget (Auto-Carryover & Soft Archive)
- **First Month Setup:**
  1. User selects the initial month (e.g., `2026-01`) and inputs planned budget amounts per active sub-category.
  2. Budget is immediately active for `2026-01`.
- **Subsequent Months (Zero-Friction Auto-Carryover):**
  1. At the start of a new month (e.g., `2026-02`)—or lazily on first access/transaction in that month—the system automatically clones the previous month's `monthly_budget_items` for all categories where `is_active = true` and sets the new month's budget to **ACTIVE** immediately.
  2. No mandatory monthly approval is required; users can log transactions immediately on the 1st of the month.
  3. Users receive an optional lightweight prompt (*"February budget is active based on January—want to adjust?"*) and may edit amounts, add new categories, or remove unused categories at any time during the month without altering historical months.
- **Handling Unused Categories & Unbudgeted Expenses:**
  - **Archived / Removed Categories:** Archiving a category (`is_active = false`) or removing it from `2026-02` excludes it from the current month's budget while keeping `2026-01` and earlier reports intact.
  - **Unbudgeted Expense:** If a transaction is logged under an active category that has no allocation in the current month's budget, the budget dashboard automatically surfaces it under an **"Unbudgeted Expense"** section (`Planned: 0`, `Actual: X`, Status: `Overspending`).
- **Realization Tracking:** Displays expense breakdown per family member, Total Actuals, `Remaining Balance` (`Plan - Actual`), and automated status:
  - `Underspending` (Actual < Plan)
  - `On Track` (Actual == Plan)
  - `Overspending` (Actual > Plan)

### 4.5 Saving, Emergency Fund & Sinking Funds
- Logs inflows (*Debit*: source, saving category, amount, target pocket) and withdrawals (*Credit*: amount, reason/note).
- Calculates monthly *Net Cashflow* and running balances per pocket (*Emergency Fund*, *House Down Payment*, *Sinking Funds*).
- **Use Case — Saving Transaction:**
  1. User inputs `{type: 'saving', amount, target_pocket, financial_target_id (optional), account_source}`.
  2. If `account_source` is an internal wallet -> executes an inter-account transfer.
  3. If sourced externally (e.g., bonus/gift/THR deposited directly into savings) -> automatically logs an `income` transaction and updates the target pocket balance.

### 4.6 Debt & Loan Engine (MVP: Fixed Rate & Credit Card)
> *Note: **Floating Rate Loan (KPR/Mortgage)** with dynamic interest background workers is deferred to Post-MVP.*

1. **Create Fixed Rate Loan** (Bank loans, vehicle/gadget installments):
   - **Input:** `name`, `principal_amount`, `total_payable`, `tenor_month`, `installment_amount`, `interest_type = FIXED`, `due_day`, `status = ACTIVE`.
   - **System Action:** Generates `N` (`tenor_month`) rows in `loan_installments` with:
     - `principal_per_month = principal_amount / tenor_month`
     - `interest_per_month = (total_payable - principal_amount) / tenor_month`
2. **Create Credit Card — Full Payment:**
   - **Input:** `type = credit_card`, `payment_scheme = full`, `principal_amount`, `due_date`, `credit_card_account_id`.
   - **System Action:** Generates 1 `loan_installment` row for `principal_amount` and deducts `available_limit` on the credit card account.
3. **Create Credit Card — Installment:**
   - **Input:** `type = credit_card`, `payment_scheme = installment`, `tenor`, `principal_amount`, `credit_card_account_id`.
   - **System Action:** Generates `N` (`tenor`) `loan_installments` rows of `principal_amount / tenor` and deducts total principal from `available_limit`.
4. **Installment Payment Flow:**
   - User logs `{type: 'debt_payment', loan_installment_id, account_source, amount}`.
   - System marks `loan_installment` as `PAID`, records the cash outflow, deducts `account_source` balance, and (if Credit Card) restores `available_limit`.

### 4.7 Investments & Asset Market Value
- **Investment Transactions:** Records buy/sell transactions (`Stock`, `Mutual Fund`, `Digital Gold`, `Time Deposit`, `Bonds`) with `units/lots`, `unit_price`, `purchase_amount`, `transaction_fee`, and optional `financial_target_id`.
  - For Indonesian Stocks (`Stock`): `purchase_amount = lots * 100 * price` (+ `transaction_fee`).
- **Asset Market Value:** Reference table `asset_market_values` storing current market prices per instrument (updated manually in MVP) to calculate current portfolio value and *unrealized gain/loss*.

### 4.8 Assets & Net Worth (Derived vs. Physical)
- **Derived Liquid Assets (Automated — Not Stored in Assets Table):**
  - `Cash & Bank` derived from aggregating `accounts` balances.
  - `Stocks, Mutual Funds, Deposits, Bonds` derived from aggregating `investments` multiplied by `asset_market_values`.
- **Physical Assets (Stored in `physical_assets` Table):**
  - Tracks tangible assets (`Car`, `Motorcycle`, `Land`, `Property`, `Electronics`, `Physical Gold`).
  - Attributes: `asset_type`, `name`, `detail`, `acquisition_value`, `estimated_current_value`, `annual_depreciation_rate`, `annual_appreciation_rate`, `annual_tax_amount`.
- **Net Worth Summary:** `Total Derived Liquid Assets + Total Physical Assets - Total Remaining Debt`, compared against the family's net worth target.

### 4.9 Financial Targets (Goals)
- Tracks mid-to-long-term goals (House, Child Education, Retirement, Vehicle).
- Attributes: `target_name`, `target_amount`, `current_amount`, `monthly_allocation`, `target_date`, `funding_type` (`cash`, `mutual_fund`, `gold`, `stock`, `mixed`).
- **Auto-Progress:** Any `saving`, `invest`, or `physical_asset` purchase transaction tagged with `financial_target_id` automatically increments `current_amount` and completion percentage.

### 4.10 Event / Project Budgets (RAB)
- **Event / Project Budget (RAB):** Isolated mini-budgets for major events (e.g., *Eid/Holiday*, *Moving House*, *Master's Degree*) with `Planned` vs `Actual` line items and dedicated funding sources, preventing distortion of regular monthly expense averages.

### 4.11 Insight, Visualization & 7 Financial Ratios
The system automatically calculates 7 financial health ratios for each month (`YYYY-MM`):

| No | Ratio | Formula | Ideal Benchmark |
| :--- | :--- | :--- | :--- |
| 1 | **Savings Ratio** | `(Savings + Investments) / Total Income` | > 20% |
| 2 | **Debt Service Ratio (DSR)** | `Total Monthly Debt Payments / Total Income` | < 30% |
| 3 | **Expense Ratio** | `Total Expenses / Total Income` | ≤ 50% |
| 4 | **Emergency Fund Ratio** | `Total Emergency Fund / (3 to 6 × Monthly Expenses)` | ≥ 1.0x (3–6 mos) |
| 5 | **Investment Ratio** | `Total Investment Value / Total Assets` | Per risk profile |
| 6 | **Cash Flow Ratio** | `Total Income − Total Expenses` | Positive (Surplus) |
| 7 | **Liquidity Ratio** | `Total Liquid Assets / Monthly Expenses` | ≥ 3–6x |

- **Dashboard Visualizations:** *Budget vs. Actual* comparison, *Income vs. Expense* monthly trend, and *Expense Distribution by Category* (Pie/Bar Chart).
- **Rule-Based Insights:** Automated contextual messages, e.g., *"Transportation category exceeded budget by 10% this month"* or *"Savings Ratio is 17% this month (below the 20% target)"*.

### 4.12 Recurring Transactions & Notification Engine
- **Recurring Engine:** Automates scheduled entries for regular income (Salary, Allowances) and recurring bills/installments based on frequency (`Monthly`, `Weekly`, `Yearly`) and run date, with *auto-post* or *confirm-first* options.
- **Notification Engine:**
  - **Over-Budget Alert:** Real-time notification (in-app/email) when category spending crosses thresholds (e.g., 80% warning, >100% over-budget).
  - **Bill Due Reminder:** D-3 and D-1 reminders for unpaid `loan_installments` or recurring bills.
  - **Weekly Financial Digest:** Weekly summary email showing week-to-date spending, remaining budgets for top categories, and upcoming bills.

---

## 5. High-Level Data Model (Core Entities)

```text
households (id, name, base_currency, created_at)
 ├── household_members (id, household_id, email, name, role[OWNER|MEMBER], is_active)
 ├── member_permissions (member_id, allowed_menus_json, visible_member_ids_json)
 ├── accounts (id, household_id, owner_member_id, name, type[BANK|EWALLET|CASH|POCKET|CREDIT_CARD], is_shared, is_emergency_fund, balance, credit_limit, available_limit, is_active, archived_at)
 ├── categories (id, household_id, type[INCOME|EXPENSE], income_class[ACTIVE|PASSIVE], parent_id, name, is_sinking_fund, is_active, archived_at)
 ├── monthly_budgets (id, household_id, period_ym, source_period_ym, created_at)
 │    └── monthly_budget_items (id, budget_id, category_id, planned_amount)
 ├── transactions (id, household_id, member_id, date, period_ym, type[INCOME|EXPENSE|SAVING|TRANSFER|ADJUSTMENT|INVEST|DEBT_PAYMENT], amount, category_id, account_source_id, account_dest_id, financial_target_id, event_budget_id, loan_installment_id, note)
 ├── loans (id, household_id, account_id, category_id, name, type[BANK_LOAN|CREDIT_CARD|OTHER], payment_scheme[FIXED|CC_FULL|CC_INSTALLMENT], principal_amount, total_payable, remaining_principal, tenor_month, installment_amount, status[ACTIVE|PAID_OFF])
 │    └── loan_installments (id, loan_id, installment_no, due_date, principal_amount, interest_amount, total_amount, status[UNPAID|PAID], paid_at)
 ├── investments (id, household_id, transaction_id, instrument_type, ticker_or_name, action[BUY|SELL], units, unit_price, fee, total_amount)
 ├── asset_market_values (id, household_id, instrument_type, ticker_or_name, current_price, updated_at)
 ├── physical_assets (id, household_id, asset_type, name, detail, acquisition_value, current_value, annual_depreciation_rate, annual_appreciation_rate, annual_tax_amount)
 ├── financial_targets (id, household_id, name, target_amount, current_amount, monthly_allocation, funding_type, target_date, status)
 ├── event_budgets (id, household_id, name, funding_source_note, status)
 │    └── event_budget_items (id, event_budget_id, item_name, planned_amount)
 ├── recurring_rules (id, household_id, member_id, type, amount, category_id, account_source_id, account_dest_id, frequency, next_run_date, auto_post, is_active)
 └── notifications (id, household_id, member_id, type[OVER_BUDGET|BUDGET_WARNING|BILL_DUE|WEEKLY_DIGEST|RECURRING_REMINDER], title, message, is_read, sent_at)
```

---

## 6. Non-Functional Requirements (NFR)

1. **Data Security & Isolation:** Strict `household_id` scoping on every query/API; encryption in transit (TLS 1.3) and at rest (AES-256); secure password hashing (Argon2/bcrypt).
2. **Transactional Integrity:** All transaction create/edit/delete operations must execute atomically (database transactions) so wallet balances, budgets, debts, and financial targets never go out of sync.
3. **Performance & Mobile UX:** Daily transaction entry completable in ≤ 5 seconds; monthly dashboard load time < 1.5 seconds.
4. **Auditability & Backup:** Track `created_by`, `updated_by`, and `updated_at` on every transaction; provide CSV/Excel export per household.

---

## 7. Development Plan (MVP Development Sections)

All features above are included in the **MVP** release, structured into **6 sequential Development Sections (Milestones)** based on technical dependencies:

### Section 1: Foundation, Multi-Tenant Auth & Master Data
- Project setup (Next.js App Router + PWA + Prisma/PostgreSQL), database schema with `household_id` isolation, user authentication, and *Household* registration.
- **Authorization** module (*Main Account* configures menu permissions & member transaction visibility).
- Guided Onboarding with family preset category templates.
- CRUD for **Accounts/Wallets** (Shared vs. Personal, `is_emergency_fund`, Credit Card limits, Quick Balance Adjustment, Soft Archive) and **Categories** (Income Active/Passive, 2-level Expense + `is_sinking_fund` + Soft Archive `is_active`).

### Section 2: Core Transaction Engine & Versioned Monthly Budget
- **Unified Transaction Engine** for `income`, `expense`, `saving` (internal transfer vs. external source logic), `transfer` (with optional `admin_fee`), and `adjustment` with atomic balance updates.
- **Monthly Budget** with zero-friction **Auto-Carryover** (cloning active categories from the previous month), member vs. total actuals, *Unbudgeted Expense* handling, and `Underspending / On Track / Overspending` status.

### Section 3: Debt & Loan Engine (Fixed & Credit Card)
- **Loans** module supporting *Fixed Rate Loan*, *Credit Card Full*, and *Credit Card Installment* with `loan_installments` auto-generation.
- `debt_payment` transaction integration to mark installments `PAID`, deduct account balances, and restore credit card `available_limit`.

### Section 4: Wealth Management (Investments, Assets & Financial Targets)
- `invest` transaction flow (buy/sell, stock lot calculation & fees) and manual **Asset Market Value** table.
- **Physical Assets** (valuation, depreciation/appreciation, annual tax) and automated **Derived Liquid Assets** aggregation for *Net Worth*.
- **Financial Targets** with auto-progress updates from `saving`, `invest`, and physical asset purchases.
- **Event / Project Budgets (RAB)** isolated from regular monthly expenses.

### Section 5: Insights, Visualization & 7 Financial Ratios
- Automated calculation engine for the **7 Financial Health Ratios** per month.
- Dashboard visualizations (*Budget vs. Actual*, *Income vs. Expense*, Category Pie/Bar Charts, *Net Worth* summary).
- **Rule-Based Insights** (over-budget percentage alerts & ratio health indicators).

### Section 6: Automation, Notifications & MVP Launch Readiness
- **Recurring Transactions / Income** engine (monthly/weekly scheduler via secured `/api/v1/cron/*`).
- **Notification Engine**: *Over-Budget Alert*, *Bill Due Reminder*, and *Weekly Financial Digest Email*.
- End-to-end testing (focusing on multi-tenant isolation & transaction balance consistency), CSV/Excel export, and MVP deployment.