---
name: stitch-to-ui
description: Translate exported Google Stitch screens (`designs/<screen>/{code.html, screen.png}`) into production Next.js App Router + shadcn/ui pages connected to `/api/v1/*`.
---

# Workflow: Stitch Reference to Next.js UI

When implementing any frontend screen in Phase 2:

1. **Inspect References First:**
   - Read `designs/DESIGN.md`, `designs/msfinance_design_system.md`, and `docs/DESIGN.md`.
   - Check if `designs/<screen_name>/` exists. If yes, inspect both `code.html` (structure, Indonesian microcopy, hierarchy) and `screen.png` (visual parity).
2. **Strip Non-Production / Out-of-Scope Elements:**
   - Remove hardcoded dummy data, static `<a href="...html">` links, inline mock scripts, and out-of-scope MVP elements (e.g., Google/Apple OAuth buttons).
3. **Implement Production Components:**
   - Build modular components under `src/app/(web)/` and `src/components/` using `shadcn/ui` + `lucide-react`.
   - Connect all forms, lists, and mutations to live `/api/v1/*` endpoints respecting the `{ success, data, error }` envelope.
   - Adapt mobile Bottom Sheets (`< 768px`) cleanly into Desktop Dialogs/Modals (`>= 768px`).
4. **Verify:**
   - Add or update Playwright E2E tests in `test/e2e/` (both `390×844` and `1440×900`).
   - Run `npm run typecheck` and `npx playwright test`.