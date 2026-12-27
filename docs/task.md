# Execution Roadmap — MSFinance

## Section 1: Foundation, Multi-Tenant Auth & Master Data

### Task 1.1: Project Initialization & Configuration
- [ ] Initialize Next.js (App Router, TypeScript), Tailwind CSS, Prisma, Zod, `@serwist/next` (PWA), Vitest, and Playwright
- [ ] Configure `next.config.ts` (including Serwist PWA), `tsconfig.json`, `vitest.config.ts`, `playwright.config.ts`, `.gitignore`, and `.env.example`
- [ ] Scaffold the folder structure according to `docs/architecture.md`:
  - `src/modules/` (`identity`, `budgeting`, `ledger`, `debt`, `wealth`, `analytics`)
  - `src/shared/` (`db/`, `domain/`, `auth/`, `http/`)
  - `public/icons/` and `test/{unit,integration,e2e}`
- [ ] Set up core PWA files: `src/app/manifest.ts`, `src/app/sw.ts` (Network-First/Network-Only for `/api/v1/*`), and `src/app/offline/page.tsx`
- [ ] Validate `prisma/schema.prisma` (`npx prisma validate`) and run the initial migration (`npx prisma migrate dev --name init`) if `DATABASE_URL` is configured
- [ ] Add 1 sanity test in `test/unit/` to verify Vitest runs properly
- [ ] Verify `npm run typecheck`, `npm run build`, and `npm test` pass with zero errors