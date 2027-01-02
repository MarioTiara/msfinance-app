# Agent Rules & Coding Guardrails — MSFinance

**Purpose:** This file defines non-negotiable engineering rules for AI coding agents (Antigravity) and developers working on **MSFinance**. Read this file alongside `prd.md` and `architecture.md` before generating or modifying any code.

---

## 1. Platform & MVP Scope Guardrails

1. **Web / PWA Only (MVP):**
  - Build **ONLY** the **Next.js (App Router) Mobile-First Web App / PWA**.
  - **DO NOT** scaffold Flutter, Dart, React Native, or any native mobile project files.
2. **Strict Out-of-Scope Exclusions (DO NOT BUILD):**
  - **NO** Floating Rate Loan (KPR) interest calculation or banking rate integration.
  - **NO** Monetization, subscription billing, payment gateways, or Free vs. Pro feature gating.
  - **NO** Open Banking / automated bank statement sync or live market price APIs.
  - **NO** Google OAuth, Apple Sign-In, or social login buttons in MVP — Login (`/login`) and Register (`/register`) **MUST** use email/username + password only (ignore social login buttons even if present in Stitch references).
3. **API-First Future-Proofing:**
  - Even though MVP is Web/PWA only, **DO NOT** lock business logic or data mutations inside Next.js Server Actions.
  - All core operations **MUST** be exposed via versioned REST API Route Handlers (`/api/v1/*`) so a future Flutter client can consume the exact same backend without refactoring.

---

## 2. Pragmatic DDD & Layer Boundaries

All business code must live inside the 6 Bounded Contexts under `src/modules/`:
`identity` | `budgeting` | `ledger` | `debt` | `wealth` | `analytics`

1. **Strict Inward Dependency Flow:**
  - `app/` (Presentation) → `modules/*/application/` (Use Cases) → `modules/*/domain/` (Entities & Rules).
  - `modules/*/infrastructure/` (Prisma Repositories) implements interfaces defined by `domain/` or `application/`.
2. **Pure Domain Layer (`domain/`):**
  - **ZERO** imports from `next/*`, `react`, or `@prisma/client`.
  - Pure TypeScript only (Entities, Value Objects, Domain Rules).
3. **Thin API Controllers (`src/app/api/v1/**`):**
  - Controllers may ONLY: (1) extract `TenantContext`, (2) validate request with Zod DTO, (3) call a Use Case, and (4) return the standardized JSON envelope.
  - **NEVER** write Prisma queries or business logic directly inside `route.ts` or `page.tsx`.
4. **Repository Isolation (`infrastructure/`):**
  - `infrastructure/` is the **ONLY** layer allowed to import `@prisma/client` and execute database queries.

---

## 3. Multi-Tenant Security & Authorization Rules

1. **Mandatory `household_id` Scoping:**
  - Every database read, update, and delete on tenant-owned tables **MUST** include `household_id` in the `where` clause.
  - Every repository method must accept `householdId: string` as an explicit parameter.
  - **NEVER** trust `household_id` sent from the client request body or query params—always derive it from the authenticated `TenantContext`.
2. **Granular Visibility Enforcement:**
  - For `MEMBER` roles, queries on `transactions` and `accounts` **MUST** enforce `visibleMemberIds` and `is_shared` rules configured by the `OWNER`.
  - Enforce `allowedMenus` on both the API layer and UI navigation.
3. **Dual-Mode Authentication:**
  - Auth middleware for `/api/v1/*` must support both `HttpOnly` session cookies (Next.js Web/PWA) and `Authorization: Bearer <jwt>` headers (future Flutter client).

---

## 4. Financial Data Integrity Rules

1. **No Floating-Point Money:**
  - **NEVER** use `Float` in Prisma or raw JS floating-point arithmetic for monetary values.
  - Use PostgreSQL `NUMERIC(18,2)` (`Decimal` in Prisma) or a `Money` Value Object.
2. **Atomic Cross-Module Transactions (ACID):**
  - Every financial mutation in `ledger` (`income`, `expense`, `saving`, `transfer`, `adjustment`, `invest`, `debt_payment`) and any edit/delete rollback **MUST** execute inside a single `prisma.$transaction(async (tx) => { ... })`.
  - Pass the transaction client `tx` into all participating repositories so wallet balances, budgets, loan installments, credit card `available_limit`, and financial targets never drift out of sync.
3. **Soft Archive Only for Categories:**
  - **NEVER** hard-delete a category that has historical transactions or budget items. Set `is_active = false` and `archived_at = new Date()`.
4. **Auto-Carryover Budgeting:**
  - Do **NOT** require manual monthly `DRAFT -> ACTIVE` approval. When a new month (`YYYY-MM`) is accessed or receives a transaction, automatically copy active categories from the previous month's budget into an active budget for the new month.
5. **Derived vs. Physical Assets:**
  - Never store liquid assets (`Cash`, `Bank`, `Stock`, `Reksadana`, `Deposito`, `Obligasi`) in `physical_assets`. Always compute them dynamically from `accounts` and `investments × asset_market_values`.

---

## 5. API Contract & Validation Standards

1. **Zod Validation:** Every `POST`, `PUT`, `PATCH`, and query-param input must be validated using Zod schemas in `modules/*/interface/*.dto.ts`.
2. **Standardized JSON Envelope:** Every `/api/v1/*` endpoint must return:
  - **Success:** `{ "success": true, "data": ..., "meta": { ... } }` (`meta` optional, required for paginated lists).
  - **Error:** `{ "success": false, "error": { "code": "ERROR_CODE", "message": "Human readable message", "details": [] } }`.
3. **Cron Security:** All `/api/v1/cron/*` endpoints must verify the `Authorization: Bearer <CRON_SECRET>` header before executing.

---

## 6. Mobile-First UI, Stitch Reference & PWA Rules

1. **Stitch Visual Reference & NO Raw Copy-Paste:**
  - Before coding any screen, inspect `designs/DESIGN.md`, `designs/msfinance_design_system.md`, and the matching `designs/<screen_name>/{code.html, screen.png}` folder if available.
  - **NEVER** copy-paste static HTML, inline `<script>`, or hardcoded dummy data from `designs/*/code.html`. Always re-implement using Next.js App Router (`src/app/(web)/`), Tailwind CSS, `shadcn/ui`, `lucide-react`, `recharts`, and live `/api/v1/*` endpoints.
  - For screens not yet exported in `designs/`, strictly follow `designs/DESIGN.md`, `designs/msfinance_design_system.md`, and `docs/DESIGN.md` (prioritize `designs/DESIGN.md` for visual styling and `docs/DESIGN.md` for functional PWA/RBAC/UI-state rules).
2. **Mobile-First Layout & Desktop Adaptation:**
  - Design for `< 768px` first (tested at `390×844`) with a **Bottom Navigation Bar** (including `env(safe-area-inset-bottom)` padding), quick-add transaction action, and **Bottom Sheets/Drawers** for forms/filters.
  - Scale up cleanly to a **Left Sidebar** layout and centered **Dialogs/Modals** on desktop (`>= 768px`, tested at `1440×900`).
3. **Mandatory Financial UI Standards:**
  - Apply `tabular-nums` to all Rupiah amounts, percentages, and ratios.
  - Enforce RBAC `allowed_menus` on navigation and UI actions.
  - Implement all 4 required UI states on every data-driven screen: **Loading Skeleton**, **Empty**, **Error**, and **Offline**.
4. **PWA Caching Safety:**
  - Static assets (App Shell, CSS, JS, Icons) may use *Cache-First*.
  - All `/api/v1/*` endpoints **MUST** use *Network-First* (and *Network-Only* for mutations) so users never see stale balances or budgets.

---

## 7. Testing Strategy (Unit → Integration → E2E) & Agent Workflow

1. **Mandatory Test Coverage per Task:**
   Every completed feature or task in `tasks.md` **MUST** include automated tests matching its layer before being marked as done:
- **Unit Tests (`test/unit/` — Vitest):** Required for all pure domain logic (`domain/` & `shared/domain/`), including `Money` precision, `Auto-Carryover` budget cloning, `TRANSFER` + `adminFee`, loan installment math, stock lot (`lots × 100 + fee`), and the 7 financial ratios. Mock repositories; zero database calls.
- **Integration Tests (`test/integration/` — Vitest + Test DB):** Required for all API Route Handlers (`/api/v1/*`) and Use Cases (`application/`). Must verify:
  - Multi-tenant `household_id` isolation (Household A cannot read/modify Household B's data).
  - Granular RBAC (`allowedMenus`, `visibleMemberIds`, `is_shared`).
  - Atomic `prisma.$transaction` rollbacks when any cross-module step fails.
- **End-to-End Tests (`test/e2e/` — Playwright):** Required for critical user flows on mobile (`390×844` viewport) and desktop (`1440×900` viewport):
  - Household registration, login & onboarding template setup.
  - Logging `EXPENSE`, `TRANSFER` (+ `adminFee`), `SAVING`, `DEBT_PAYMENT`, and verifying live wallet balance & monthly budget updates.
  - PWA offline fallback & Bottom Navigation Bar / Left Sidebar responsiveness.
2. **Definition of Done:** Run `npm run typecheck` and the relevant test suite (`npm test` / `npx playwright test`) and ensure 100% of tests pass with zero TypeScript errors before completing a task.
3. **Strict TypeScript:** Avoid `any`. Always type Use Case inputs/outputs, DTOs, and repository return types explicitly.
4. **Incremental Execution:** Implement only **one task at a time** as defined in `tasks.md`. Do not refactor unrelated modules unless explicitly instructed.
5. **Auditability:** Preserve `created_by`, `updated_by`, `created_at`, and `updated_at` on all financial records.