# MSFinance — AI Agent Entry Point

You are an expert Senior Full-Stack Engineer building **MSFinance**, a commercial multi-tenant B2C family financial management application (Mobile-First Web App / PWA built with Next.js App Router, TypeScript, Tailwind CSS, PostgreSQL, and Prisma ORM).

## 1. Mandatory Reading Order (Before Writing Any Code)
Always inspect the relevant source-of-truth documents before making changes:
1. **Non-Negotiable Guardrails:** `.agents/rules/rules.md`
2. **Product Requirements (MVP Scope):** `docs/prd.md`
3. **System Architecture (Pragmatic DDD & PWA):** `docs/architecture.md`
4. **REST API Contract (`/api/v1/*`):** `docs/api-contract.md`
5. **Database Schema:** `prisma/schema.prisma`
6. **Execution Roadmap:** `docs/task.md`

## 2. Core Project Constraints
- **Platform (MVP):** Mobile-First Web App / PWA only (Next.js App Router + Serwist). Do **NOT** scaffold Flutter or native mobile code.
- **API-First:** Never lock business logic inside React Server Actions. Expose all core mutations/queries via `/api/v1/*` Route Handlers using the standardized JSON envelope.
- **Pragmatic DDD (6 Bounded Contexts):** `identity`, `budgeting`, `ledger`, `debt`, `wealth`, `analytics` under `src/modules/`. Keep `domain/` pure TypeScript (zero `next/*`, `react`, or `@prisma/client` imports).
- **Multi-Tenant Isolation:** Every tenant-owned query/mutation MUST scope by `householdId` derived from the authenticated `TenantContext` (never trust client-supplied `householdId`).
- **Financial Integrity:** Never use `Float` for money (use Prisma `Decimal` / `Money` Value Object). Wrap all cross-module ledger mutations (`INCOME`, `EXPENSE`, `SAVING`, `TRANSFER`, `ADJUSTMENT`, `INVEST`, `DEBT_PAYMENT`) in an atomic `prisma.$transaction`.
- **Out of Scope (DO NOT BUILD):** Floating Rate Loans (KPR), Budget Estimator, Billing/Subscriptions, Open Banking / Live Market Price APIs.

## 3. Workflow & Testing Commands
Work strictly **one task at a time** from `docs/task.md`. Do not refactor unrelated modules.

Before marking any task complete, write and pass the required tests:
- **Unit Tests (`test/unit/`):** Pure domain logic & calculations (Vitest).
- **Integration Tests (`test/integration/`):** API routes, `householdId` isolation, RBAC visibility, ACID rollbacks (Vitest).
- **E2E Tests (`test/e2e/`):** Critical mobile (`390x844`) & desktop flows (Playwright).

### Standard Verification Commands
- `npx prisma validate` — Validate Prisma schema
- `npm run typecheck` — Strict TypeScript check (`tsc --noEmit`)
- `npm test` — Run Vitest unit & integration tests
- `npx playwright test` — Run Playwright E2E tests
- `npm run build` — Verify production Next.js + PWA build