# System Architecture Document — MSFinance

**Document Status:** Draft v1.1 (Aligned with PRD v1.2 — PWA, Transfer & Balance Adjustment)  
**Product Name:** MSFinance  
**Architecture Style:** Modular Monolith with Pragmatic Domain-Driven Design (DDD) & API-First  
**Target Platform (MVP):** Mobile-First Web App / Progressive Web App (PWA) (Next.js) — Flutter-Ready REST API  

---

## 1. Architectural Vision & Core Principles

1. **API-First (Web PWA & Future Flutter Ready):** All business logic lives inside framework-agnostic modules exposed via versioned REST APIs (`/api/v1/*`). Business logic must **never** be locked exclusively inside React Server Actions so that a future Flutter app can consume the exact same backend without refactoring.
2. **Pragmatic Domain-Driven Design (DDD):** Code is organized by business domain (*Bounded Contexts*), not by technical file types. Domain rules remain pure TypeScript, decoupled from Next.js and the database ORM.
3. **Multi-Tenant Isolation by Design:** Every family operates inside an isolated `household_id` boundary. All queries, mutations, and API responses are strictly scoped to the authenticated user's `household_id`.
4. **ACID Transactional Integrity:** Because MSFinance uses a *single entry, multi-impact* ledger, every financial mutation (e.g., logging an expense, transferring between accounts, paying a debt installment, or adjusting a balance) executes inside an atomic database transaction.
5. **Financial Precision:** Monetary values must **never** use floating-point types (`Float`). All currency calculations use exact `Decimal` (PostgreSQL `NUMERIC(18,2)`) wrapped in a `Money` Value Object.

---

## 2. Technology Stack

| Layer | Technology | Rationale |
| :--- | :--- | :--- |
| **Framework** | **Next.js (App Router, TypeScript)** | Full-stack capability for mobile-first Web/PWA + REST API Route Handlers. |
| **PWA & Offline** | **Next.js Web Manifest + Serwist (`@serwist/next`)** | Installable standalone mobile web app with safe caching policies (Static *Cache-First*, Financial APIs *Network-First/Network-Only*). |
| **UI & Styling** | **Tailwind CSS** | Rapid, responsive mobile-first UI development with safe-area support. |
| **Database** | **PostgreSQL (Supabase or Neon)** | Strong relational integrity, ACID transactions, and Row-Level Security (RLS) support. |
| **ORM** | **Prisma ORM** | Type-safe schema management, migrations, and clean interactive transactions (`$transaction`). |
| **Validation** | **Zod** | Shared runtime schema validation and DTO typing across API endpoints. |
| **Authentication** | **JWT (Bearer Token) + HttpOnly Cookie** | Seamless browser sessions for Next.js Web/PWA and standard `Authorization: Bearer <token>` for future Flutter clients. |
| **Background / Cron** | **External Cron (GitHub Actions / cron-job.org)** | Triggers secured `/api/v1/cron/*` endpoints for recurring transactions, bill reminders, and weekly digests. |
| **Deployment** | **Vercel (Dev) → Cloudflare Pages / Koyeb (Commercial)** | Zero-config HTTPS deployment during MVP development, with a clear path to commercial-friendly hosting. |

---

## 3. Bounded Contexts (DDD Modules)

Based on `prd.md` (v1.2), the application is divided into **6 Bounded Contexts**:

1. **`identity` (Identity & Access):**
   - Household registration, member management, onboarding preset templates, menu-level permissions, and member-level transaction visibility rules.
2. **`budgeting` (Master Data & Budgeting):**
   - Accounts/Wallets (Bank, E-Wallet, Cash, Shared Pocket, Credit Card limits, `is_emergency_fund`, Soft Archive, and Quick Balance Reconciliation), 2-level Categories (`ACTIVE`/`PASSIVE` income, `is_sinking_fund`, Soft Archive `is_active`), and Versioned Monthly Budgets (**Auto-Carryover**).
3. **`ledger` (Unified Transaction Engine):**
   - Source of truth for all cash-flow events (`income`, `expense`, `saving`, `transfer` with optional `adminFee`, `adjustment`, `invest`, `debt_payment`), atomic balance updates, and cross-module orchestration.
4. **`debt` (Debt & Commitments):**
   - Fixed Rate Loans, Credit Card Full, Credit Card Installment, automatic `loan_installments` generation, payment status updates, and Credit Card `available_limit` recovery.
5. **`wealth` (Wealth & Life Planning):**
   - Investment records (Buy/Sell, stock lots × 100 + fee), manual `asset_market_values`, Derived Liquid Assets vs. Physical Assets (depreciation/appreciation/tax), Financial Targets (auto-progress), and Event/Project Budgets (RAB).
6. **`analytics` (Insights & Automation):**
   - Automated 7 Financial Health Ratios, dashboard aggregations, rule-based insights, CSV/Excel export, recurring transaction rules, and notification delivery (Over-Budget, Bill Due, Weekly Digest).

---

## 4. Folder Structure (Next.js App Router + PWA + Pragmatic DDD)

```text
public/
└── icons/                            # PWA icons (icon-192x192.png, icon-512x512.png, apple-touch-icon.png)
src/
├── app/                              # PRESENTATION LAYER (Next.js App Router & PWA)
│   ├── manifest.ts                   # PWA Web App Manifest (standalone, portrait, theme colors)
│   ├── sw.ts                         # Service Worker (Serwist caching rules)
│   ├── offline/page.tsx              # Offline fallback screen
│   ├── (web)/                        # Mobile-first Web UI routes
│   │   ├── layout.tsx                # Responsive Shell (Bottom Nav on Mobile, Left Sidebar on Desktop)
│   │   ├── dashboard/page.tsx
│   │   ├── transactions/page.tsx
│   │   ├── budgets/page.tsx
│   │   ├── debt/page.tsx
│   │   ├── wealth/page.tsx
│   │   └── settings/authorization/page.tsx
│   └── api/                          # REST API Layer (Thin Controllers for Web & Flutter)
│       └── v1/
│           ├── auth/
│           ├── households/
│           ├── accounts/
│           ├── categories/
│           ├── budgets/
│           ├── transactions/
│           ├── loans/
│           ├── wealth/
│           ├── analytics/
│           └── cron/                 # Secured endpoints (CRON_SECRET) for recurring & notifications
│
├── modules/                          # DOMAIN, APPLICATION & INFRASTRUCTURE LAYERS
│   ├── identity/
│   ├── budgeting/
│   ├── ledger/
│   │   ├── domain/                   # Pure Entities, Value Objects, Domain Rules (NO Prisma/Next)
│   │   │   ├── transaction.entity.ts
│   │   │   └── transaction.rules.ts
│   │   ├── application/              # Use Cases (Orchestration & ACID transactions)
│   │   │   ├── record-transaction.usecase.ts
│   │   │   └── delete-transaction.usecase.ts
│   │   ├── infrastructure/           # Database Repositories (Prisma implementations)
│   │   │   └── prisma-transaction.repository.ts
│   │   └── interface/                # Zod Schemas & Request/Response DTOs
│   │       └── transaction.dto.ts
│   ├── debt/
│   ├── wealth/
│   └── analytics/
│
├── components/                       # Shared UI Components (Buttons, Charts, Forms)
└── shared/                           # SHARED KERNEL
    ├── db/                           # Prisma client instance & TransactionContext helper
    ├── domain/                       # Shared Value Objects (Money, PeriodYM, HouseholdId)
    ├── auth/                         # Session/JWT extractor & TenantContext builder
    └── http/                         # Standard JSON response wrapper & Error Handler
```

---

## 5. Layer Dependency Rules

To keep the codebase maintainable and prevent circular dependencies, imports must strictly flow inward:

```text
[ Presentation (app/api & app/(web)) ]
                 │
                 ▼
[ Application (modules/*/application) ] ◄── uses ── [ Interface (Zod DTOs) ]
                 │
                 ▼
[ Domain (modules/*/domain & shared/domain) ]
                 ▲
                 │ implements
[ Infrastructure (modules/*/infrastructure) ]
```

- **`domain/`** must have **zero** imports from `next/*`, `react`, or `@prisma/client`.
- **`application/`** orchestrates domain entities and repository interfaces; it does not know about HTTP `Request`/`Response` objects.
- **`infrastructure/`** is the only layer allowed to execute Prisma queries.
- **`app/api/v1/`** acts strictly as a thin controller: authenticate → validate DTO → call Use Case → return standardized JSON.

---

## 6. Multi-Tenant Security & Authorization Flow

Every protected API request passes through a central `TenantContext` resolver:

```typescript
export interface TenantContext {
  householdId: string;
  memberId: string;
  role: 'OWNER' | 'MEMBER';
  allowedMenus: string[];
  visibleMemberIds: string[]; // Members whose transactions this user can view
  isCategoryRestricted: boolean; // When true (for non-OWNER), scopes categories, budgets, and transactions to allowedCategoryIds
  allowedCategoryIds: string[]; // Whitelisted category IDs within the household when isCategoryRestricted is true
}
```

1. **Authentication:** Extracts `memberId` and `householdId` from either the `Authorization: Bearer <jwt>` header (Flutter / API clients) or the `HttpOnly` session cookie (Next.js Web/PWA).
2. **Tenant Scoping:** Every repository method requires `householdId` as an explicit first parameter (e.g., `findById(householdId, transactionId)`).
3. **Granular Visibility:** Queries on `transactions` and `accounts` automatically filter by `visibleMemberIds` and `is_shared = true` for non-owner members. When `isCategoryRestricted` is `true` (non-owner members only), `GET /api/v1/categories`, `GET /api/v1/budgets/[periodYm]`, and `/api/v1/transactions` further scope reads/writes strictly to `allowedCategoryIds`, recalculate budget totals/proportions solely from filtered items, and enforce read-only access on monthly budgets (`403 Forbidden` on budget writes).

---

## 7. Cross-Module ACID Orchestration (`ledger`)

When a user records a transaction, multiple modules must update together. This is handled via a **Shared Database Transaction (`tx`)** passed into repositories by the Use Case:

1. `RecordTransactionUseCase` opens a single `prisma.$transaction(async (tx) => { ... })`.
2. Inserts the record via `LedgerRepository.create(tx, ...)`.
3. Updates affected account balances via `AccountRepository.adjustBalance(tx, ...)`.
4. Depending on `transaction.type`:
   - `expense` → Checks `MonthlyBudget` (triggers Auto-Carryover if the month doesn't exist yet), updates Event RAB if linked, and evaluates over-budget threshold.
   - `saving` → Handles internal transfer vs. external income + updates `FinancialTarget` progress if linked.
   - `transfer` → Validates `accountSourceId !== accountDestId`, moves funds neutrally (no impact on Budget or Ratios); if `adminFee > 0`, atomically logs a separate `expense` transaction for the fee from `accountSource`.
   - `adjustment` → Reconciles an account's balance to its actual balance neutrally without distorting monthly Income/Expense ratios.
   - `debt_payment` → Marks `loan_installment` as `PAID`, reduces `remaining_principal`, and restores Credit Card `available_limit` if applicable.
   - `invest` → Creates `investments` entry + updates `FinancialTarget` progress if linked.
5. If **any** step fails, the entire transaction rolls back, guaranteeing zero balance or budget drift.

---

## 8. API-First Contract Standards

All `/api/v1/*` endpoints follow a uniform JSON envelope so both Next.js and future Flutter clients can use a single HTTP client parser:

- **Success Response:**
  ```json
  {
    "success": true,
    "data": { "...": "..." },
    "meta": { "page": 1, "limit": 20, "total": 100 }
  }
  ```
- **Error Response:**
  ```json
  {
    "success": false,
    "error": {
      "code": "INSUFFICIENT_BALANCE",
      "message": "Source account does not have enough balance.",
      "details": []
    }
  }
  ```

---

## 9. PWA & Mobile-First Strategy (MVP)

1. **Installable Standalone Experience:** Configured via `src/app/manifest.ts` (`display: "standalone"`, `orientation: "portrait"`, maskable icons) so family members can install MSFinance directly to their iOS/Android home screens.
2. **Financial Data Caching Safety:**
   - **Static App Shell (CSS, JS, Fonts, Icons):** *Cache-First* for instant launch.
   - **Financial APIs (`/api/v1/*`):** Strictly *Network-First* for `GET` and *Network-Only* for `POST/PATCH/PUT/DELETE` so users never see stale wallet balances, budgets, or credit limits.
3. **MVP Offline Handling:** Complex offline write-sync is intentionally excluded from MVP to avoid multi-member balance conflicts. When offline, the app displays an offline status banner and serves `/offline` for uncached routes.
4. **Responsive Shell:** Mobile (`< 768px`) renders a **Bottom Navigation Bar** with `env(safe-area-inset-bottom)` padding and a Quick-Add Transaction FAB; Desktop (`>= 768px`) scales up to a **Left Sidebar** layout.