---
name: "MSFinance"
description: "Calm, trustworthy modern fintech design system for family financial management in Indonesian Rupiah."
---

## Overview

MSFinance is a calm, trustworthy, mobile-first personal and family finance Progressive Web App designed for Indonesian households. The aesthetic prioritizes clarity, financial stability, and low-friction daily tracking: crisp white elevated cards rest on a soft neutral slate canvas (`#F8FAFC`), anchored by a deep emerald-teal brand accent (`#0F766E`) and high-contrast typography with tabular numerals (`tabular-nums`) for every Rupiah amount.

The design style blends **Minimalism** with **Corporate / Modern** fintech precision—generous whitespace, clear typographic hierarchy, and purposeful semantic color coding so family members can scan net worth, health ratios, and budget status in seconds.

## Colors

The palette pairs a deep emerald-teal primary (`#0F766E`) with a soft neutral slate canvas (`#F8FAFC`) and crisp white card surfaces (`#FFFFFF`). Semantic financial colors are strictly functional—never decorative—and always paired with accessible container tints and high-contrast foreground text:

- **Primary (`#0F766E`):** Stability, growth, primary actions, and active navigation states.
- **Income / Underspending (`#059669`):** Emerald green for incoming cashflow and healthy budget headroom.
- **Warning / On Track (`#D97706`):** Amber for 80%+ budget utilization alerts and approaching thresholds.
- **Expense / Overspending / Debt (`#E11D48`):** Rose red for outgoing expenses, overspent categories, and debt obligations.
- **Savings / Investments (`#4F46E5`):** Indigo for savings goals, investments, and wealth-building transfers.
- **Neutral Transfers (`#475569`):** Slate for internal account-to-account transfers that do not alter net worth.

```yaml
colors:
  income: "#059669"
  on-income: "#1C1C1C"
  income-container: "#ECFDF5"
  on-income-container: "#065F46"
  warning: "#B45309"
  on-warning: "#FFFFFF"
  warning-container: "#FEF3C7"
  on-warning-container: "#92400E"
  expense: "#E11D48"
  on-expense: "#FFFFFF"
  expense-container: "#FFE4E6"
  on-expense-container: "#9F1239"
  savings: "#4F46E5"
  on-savings: "#FFFFFF"
  savings-container: "#EEF2FF"
  on-savings-container: "#3730A3"
  transfer: "#475569"
  on-transfer: "#FFFFFF"
  transfer-container: "#F1F5F9"
  on-transfer-container: "#334155"
  light:
    primary: "#0F766E"
    on-primary: "#FFFFFF"
    primary-container: "#CCFBF1"
    on-primary-container: "#115E59"
    secondary: "#466460"
    on-secondary: "#FFFFFF"
    secondary-container: "#C5E6E1"
    on-secondary-container: "#173532"
    tertiary: "#7F4025"
    on-tertiary: "#FFFFFF"
    tertiary-container: "#FFE5DB"
    on-tertiary-container: "#552007"
    error: "#E11D48"
    on-error: "#FFFFFF"
    error-container: "#FFE4E6"
    on-error-container: "#9F1239"
    background: "#F8FAFC"
    on-background: "#0F172A"
    surface: "#F8FAFC"
    surface-dim: "#E2E8F0"
    surface-bright: "#FFFFFF"
    surface-container-lowest: "#FFFFFF"
    surface-container-low: "#F1F5F9"
    surface-container: "#E2E8F0"
    surface-container-high: "#CBD5E1"
    surface-container-highest: "#94A3B8"
    on-surface: "#0F172A"
    surface-variant: "#E2E8F0"
    on-surface-variant: "#475569"
    outline: "#64748B"
    outline-variant: "#CBD5E1"
    inverse-surface: "#1E293B"
    inverse-on-surface: "#F8FAFC"
    inverse-primary: "#5EEAD4"
```

## Typography

**Plus Jakarta Sans** anchors headlines, card titles, and hero Rupiah balances with geometric warmth and clarity, while **Inter** handles body copy, category labels, and dense financial metadata for effortless mobile legibility. **Red Hat Mono** is reserved for account numbers and reference codes. Every currency value, percentage, and ratio uses `tabular-nums` (`font-variant-numeric: tabular-nums`) so figures align cleanly in lists and summaries.

```yaml
typography:
  display-lg:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 36px
    fontWeight: 700
    lineHeight: 42px
    letterSpacing: -0.75px
  display-lg-mobile:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 30px
    fontWeight: 700
    lineHeight: 36px
    letterSpacing: -0.5px
  headline-lg:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 34px
    letterSpacing: -0.4px
  headline-lg-mobile:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 22px
    fontWeight: 700
    lineHeight: 28px
    letterSpacing: -0.3px
  headline-md:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: -0.2px
  title-md:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: -0.1px
  body-md:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Inter"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0px
  label-md:
    fontFamily: "Inter"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 16px
    letterSpacing: 0.1px
  label-sm:
    fontFamily: "Inter"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 14px
    letterSpacing: 0.2px
  mono-sm:
    fontFamily: "Red Hat Mono"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0px
```

## Layout & Spacing

MSFinance uses a **Fluid Grid** on mobile (`390px` viewport) with `16px` horizontal page margins and a strict `4px` base spacing grid (`8px`, `12px`, `16px`, `20px`, `24px`). Cards sit in single-column vertical stacks or balanced 2-column/3-column summary strips with `12px`–`16px` gutters. Persistent bottom navigation (`72px` height plus safe-area padding) is anchored at the bottom, so main scrollable content reserves `96px` bottom clearance.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 24px
  section: 24px
  page-margin: 16px
```

## Elevation & Depth

Hierarchy relies on **tonal surface layering** and **crisp hairline outlines** (`1px solid outline-variant` at subtle opacity) paired with whisper-soft ambient shadows (`0 1px 3px rgba(15, 23, 42, 0.04)`) on white cards (`surface-container-lowest`) over the `#F8FAFC` slate canvas. Avoid heavy drop shadows or glassmorphism; keep surfaces calm, flat-layered, and immediately scannable.

## Shapes

Corners are friendly and modern without feeling toy-like: cards use `16px` (`lg`), inner tiles and inputs use `12px` (`md`), chips and badges use `full` (`9999px`), and bottom sheets use `24px` (`xl`) top corners.

```yaml
rounded:
  sm: 8px
  DEFAULT: 12px
  md: 12px
  lg: 16px
  xl: 24px
  full: 9999px
```

## Motion & Micro-interaction

Motion is crisp, purposeful, and understated. Button presses, segmented tab switches, and chip selections respond within `120ms`, while bottom sheets and carryover banners enter with a smooth `250ms` deceleration curve.

```yaml
motion:
  state-change:
    duration: 120ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 250ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 160ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

- **Tone of voice:** Calm, reassuring, practical, and bilingual-friendly (natural Indonesian/English fintech phrasing as used by modern Indonesian families—e.g., *"Keluarga Mario & Sintia"*, *"Desember 2026"*, *"Save Transaction"*, *"Budget Desember aktif mengikuti bulan lalu — sesuaikan?"*).
- **Capitalisation:** Sentence case for alerts, banners, and helper notes; Title Case for screen titles, section headers, and primary CTA buttons.
- **Numbers & Currency:** Always format Indonesian Rupiah with `Rp` prefix, period thousands separators, and no trailing decimals for whole numbers (e.g., `Rp 145.250.000`, `Rp 850.000`), rendered with `tabular-nums`.
- **Action labels:** Clear, outcome-focused verbs (`Save Transaction`, `Sesuaikan`, `Tambah Kategori`).

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Chip** → `@components/chip.html` — `chip-action`, `chip-input`, `chip-with-icon`
- **Input Field** → `@components/input-field.html` — `input-field-text`, `input-field-icon`
