---
name: MSFinance Design System
version: 1.0.0
colors:
  primary: "#0F766E"
  primary-hover: "#115E59"
  primary-soft: "#F0FDFA"
  background: "#F8FAFC"
  surface: "#FFFFFF"
  surface-muted: "#F1F5F9"
  border: "#E2E8F0"
  text-primary: "#0F172A"
  text-secondary: "#475569"
  text-muted: "#94A3B8"
  income: "#059669"
  income-soft: "#ECFDF5"
  warning: "#D97706"
  warning-soft: "#FFFBEB"
  expense: "#DC2626"
  expense-soft: "#FEF2F2"
  saving: "#4F46E5"
  saving-soft: "#EEF2FF"
  neutral: "#475569"
typography:
  hero:
    fontFamily: "Plus Jakarta Sans, Inter, sans-serif"
    fontSize: "30px"
    fontWeight: "700"
    lineHeight: "36px"
  page-title:
    fontFamily: "Plus Jakarta Sans, Inter, sans-serif"
    fontSize: "20px"
    fontWeight: "600"
    lineHeight: "28px"
  section-title:
    fontFamily: "Plus Jakarta Sans, Inter, sans-serif"
    fontSize: "16px"
    fontWeight: "600"
    lineHeight: "24px"
  body:
    fontFamily: "Plus Jakarta Sans, Inter, sans-serif"
    fontSize: "14px"
    fontWeight: "500"
    lineHeight: "20px"
  caption:
    fontFamily: "Plus Jakarta Sans, Inter, sans-serif"
    fontSize: "12px"
    fontWeight: "400"
    lineHeight: "16px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "32px"
rounded:
  card: "16px"
  control: "12px"
  pill: "9999px"
---

# DESIGN.md — MSFinance Design System

**Version:** 1.0 (MVP — Mobile-First Web App / PWA)  
**Target Stack:** Next.js App Router, Tailwind CSS, shadcn/ui, Lucide Icons, Recharts  
**Primary Locale / Currency:** Indonesia (`id-ID`, `Rp`)

---

## 1. Visual Theme & Atmosphere
MSFinance is a calm, high-trust **Family Financial Management PWA**. The interface prioritizes **speed of daily entry (≤ 5 seconds)**, **numeric clarity**, and **at-a-glance financial health** without visual clutter.

- **Aesthetic:** Clean modern fintech — crisp white elevated cards on a soft cool-neutral background, generous breathing room, and restrained accent colors so semantic financial indicators (income, overspending, debt alerts) stand out immediately.
- **Mode:** Light Mode primary for MVP (CSS variable architecture ready for Dark Mode).

---

## 2. Color Palette & Semantic Tokens

All color pairings must maintain **WCAG AA contrast** (>= 4.5:1 for normal text, >= 3:1 for large text and UI controls).

### Brand & Neutral Surfaces
| Role | Token | Hex | Usage |
| :--- | :--- | :--- | :--- |
| **Primary Brand** | `--color-primary` | `#0F766E` (Teal 700) | Primary CTAs, active nav state, Quick-Add FAB, progress fills |
| **Primary Hover** | `--color-primary-hover` | `#115E59` (Teal 800) | Button hover/pressed states |
| **Primary Soft** | `--color-primary-soft` | `#F0FDFA` (Teal 50) | Active sidebar item tint, subtle highlight banners |
| **App Canvas** | `--color-bg` | `#F8FAFC` (Slate 50) | Page background |
| **Card Surface** | `--color-surface` | `#FFFFFF` | Cards, drawers, modals, bottom nav |
| **Subtle Surface** | `--color-surface-muted` | `#F1F5F9` (Slate 100) | Input backgrounds, skeleton loaders, table headers |
| **Border Default** | `--color-border` | `#E2E8F0` (Slate 200) | Card dividers, hairline borders |
| **Text Primary** | `--color-text-primary` | `#0F172A` (Slate 900) | Headings, primary Rupiah amounts |
| **Text Secondary** | `--color-text-secondary` | `#475569` (Slate 600) | Labels, subtitles, metadata |
| **Text Muted** | `--color-text-muted` | `#94A3B8` (Slate 400) | Placeholders, timestamps, archived items |

### Financial Semantic Colors (Strict Meaning Across All Modules)
| Domain Meaning | Foreground / Accent | Soft Background | Usage |
| :--- | :--- | :--- | :--- |
| **Income / Positive / Underspending** | `#059669` (Emerald 600) | `#ECFDF5` (Emerald 50) | `INCOME`, surplus cash flow, healthy ratio, `Underspending` badge |
| **Warning / On Track (80–100%)** | `#D97706` (Amber 600) | `#FFFBEB` (Amber 50) | 80% over-budget warning, `On Track` badge, D-3 bill reminder |
| **Expense / Danger / Overspending** | `#DC2626` (Rose 600) | `#FEF2F2` (Rose 50) | `EXPENSE`, `Overspending`, `Unbudgeted Expense`, overdue bills, CC limit > 80% |
| **Saving / Investment / Target** | `#4F46E5` (Indigo 600) | `#EEF2FF` (Indigo 50) | `SAVING`, `INVEST`, Sinking Funds, Financial Targets progress |
| **Neutral Transfer / Adjustment** | `#475569` (Slate 600) | `#F1F5F9` (Slate 100) | `TRANSFER`, `ADJUSTMENT` (neutral to ratios) |

---

## 3. Typography & Financial Number Rules

- **Font Family:** `Plus Jakarta Sans` (headings & UI) or `Inter`, loaded via `next/font/google` with system sans-serif fallback.
- **Mandatory Numeric Rule:** **Every** currency amount, percentage, ratio, and balance **MUST** use `font-variant-numeric: tabular-nums` (`tabular-nums` in Tailwind) so digits align cleanly in vertical lists and tables.
- **Rupiah Formatting Standard:**
  - Full display: `Rp 1.500.000` (dot thousand separators, no trailing `,00` on summary cards unless decimals exist).
  - Compact display (charts/mobile pills): `Rp 1,5 jt`, `Rp 750 rb`.
  - Sign convention: `+Rp 5.000.000` (Emerald) for Income, `-Rp 150.000` (Primary/Rose) for Expense, `Rp 500.000` (Slate) for Transfer.

### Type Scale
| Role | Tailwind Class | Usage |
| :--- | :--- | :--- |
| **Hero Metric** | `text-3xl font-bold tracking-tight tabular-nums` | Net Worth & Total Balance on Dashboard |
| **Page Title** | `text-xl font-semibold tracking-tight` | Top header page titles |
| **Section / Card Title** | `text-base font-semibold` | Card headers, budget main categories |
| **Body / List Item** | `text-sm font-medium` | Transaction rows, form labels |
| **Caption / Meta** | `text-xs text-slate-500` | Dates, wallet names, member attribution |

---

## 4. Layout Shell & Responsive Breakpoints

- **Mobile-First Default (`< 768px`, tested at `390×844`):**
  - Single-column scrollable layout with `16px` (`px-4`) horizontal padding.
  - Persistent **Bottom Navigation Bar** (`h-16` + `pb-[env(safe-area-inset-bottom)]`) with 5 fixed slots:
    1. **Dashboard** (`/dashboard`)
    2. **Transactions** (`/transactions`)
    3. **Quick-Add (`+`)** — Elevated primary Teal FAB opening the Quick-Add Bottom Sheet
    4. **Budgets** (`/budgets`)
    5. **More** — Opens navigation sheet for Debt, Wealth, Targets, Event RAB, Accounts, Categories, Authorization
  - *RBAC Rule:* Hide any navigation item not included in the member's `allowed_menus`.
- **Desktop (`>= 768px`):**
  - Persistent **Left Sidebar** (`w-64`, `256px`) listing all permitted modules grouped into *Core* (Dashboard, Transactions, Budgets, Savings), *Commitments & Wealth* (Debt & Loans, Investments, Net Worth, Targets, Event RAB), and *Household* (Accounts, Categories, Members & Access).
  - Prominent **"Quick Add Transaction"** button at top of sidebar.
  - Max content width `max-w-6xl mx-auto` with 2–3 column card grids for Dashboard and Wealth screens.

---

## 5. Component Patterns & Elevation

- **UI Kit:** `shadcn/ui` primitives + `lucide-react` icons (`strokeWidth={1.75}`) + `recharts` for financial charts.
- **Border Radius:**
  - Cards & Modals: `rounded-2xl` (`16px`)
  - Buttons & Inputs: `rounded-xl` (`12px`)
  - Badges & Status Pills: `rounded-full`
- **Elevation:** Flat borders (`border border-slate-200`) with subtle shadow (`shadow-xs`) on cards; reserve stronger elevation (`shadow-lg`) only for floating FAB, Bottom Sheets, and Modals.
- **Responsive Overlays:**
  - **Mobile (`< 768px`):** Use **Bottom Sheet / Drawer** for Quick-Add Transaction, filters, and quick edits (thumb-friendly).
  - **Desktop (`>= 768px`):** Use centered **Dialog / Modal** (`max-w-lg`).
- **Touch Targets:** Minimum `44×44px` interactive area on mobile for all buttons, tabs, and list actions.

---

## 6. Required UI States

Every data-driven screen must implement all 4 states consistently:
1. **Loading:** Structural **Skeleton loaders** matching card/list layout (never a blank screen or raw "Loading..." text).
2. **Empty State:** Concise icon + 1-sentence explanation + 1 clear primary CTA (e.g., *"Belum ada transaksi bulan ini"* + `"Catat Transaksi Pertama"`).
3. **Error State:** Non-blocking inline alert banner with retry action; map backend `{ success: false, error }` messages cleanly without exposing technical stack traces.
4. **Offline State (PWA):** Persistent subtle top amber/slate banner (`"Anda sedang offline — menampilkan data terakhir"`) when `navigator.onLine === false`, plus clean `/offline` fallback page.

---

## 7. Core App Sitemap (`src/app/(web)/`)

| Route | Section | Primary UI Components |
| :--- | :--- | :--- |
| `/login`, `/register`, `/onboarding` | Section 1 | Auth cards, 3 Family Preset template cards (*Newlywed*, *Family with Children*, *Sandwich Generation*) |
| `/settings/accounts` | Section 1 | Wallet/Account cards (`BANK`, `EWALLET`, `CASH`, `POCKET`, `CREDIT_CARD` limit bar), Shared/Personal badge, Soft Archive toggle |
| `/settings/categories` | Section 1 | 2-level Category accordion (Income `ACTIVE`/`PASSIVE`, Expense Main → Sub, `is_sinking_fund` tag, Soft Archive toggle) |
| `/settings/authorization` | Section 1 | Family member list, Menu-Level permission checkboxes, Member-Level visibility matrix |
| `/transactions` | Section 2 | Quick-Add Sheet (≤ 5s: `INCOME`, `EXPENSE`, `SAVING`, `TRANSFER` + `adminFee`, `ADJUSTMENT`), filter bar, grouped daily feed |
| `/budgets` | Section 2 | Month switcher, Auto-Carryover banner, 2-level Budget progress bars, member breakdown, `Unbudgeted Expense` card |
| `/savings` | Section 2 | Pocket balance cards (Emergency Fund, Sinking Funds), Debit/Credit ledger, monthly Net Cashflow |
| `/debt` | Section 3 | Active loans list, CC utilization bars, installment schedule table, one-tap *"Pay Installment"* action |
| `/wealth` | Section 4 | Net Worth breakdown (Derived Liquid vs Physical Assets), Investment Portfolio + manual Market Value editor, Financial Targets cards, Event RAB |
| `/dashboard` | Section 5 | Net Worth hero card, 7 Financial Ratios grid, Budget vs Actual bar chart, Income vs Expense trend, Category donut chart, Rule-Based Insights |
| `/settings/automation` | Section 6 | Recurring Rules list, Notification Inbox (Over-Budget, Bill Due, Weekly Digest), CSV/Excel Export trigger |