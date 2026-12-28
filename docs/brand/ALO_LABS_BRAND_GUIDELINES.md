# ALO Labs — Universal Brand Identity & Design Guidelines

**Organization:** ALO Labs  
**Tagline:** Intelligence. Engineered.  
**Official Website:** https://alolabs.net  
**Canonical API Domain:** https://api.alolabs.net (`https://api.alolabs.net/v1`)  
**Design System Source of Truth:** `packages/alo-design-system/tokens/tokens.json`  
**Generated Stylesheet:** `packages/alo-design-system/styles/tokens.generated.css`  
**Stylesheet Entry:** `packages/alo-design-system/styles/index.css` (imported by `src/index.css`)  
**Token Build Command:** `node packages/alo-design-system/scripts/build-tokens.mjs`  
**Version:** 2.0.0  
**Last Updated:** 2026-12-27

---

## 1. Brand Foundation & Visual Philosophy

ALO Labs builds enterprise AI infrastructure, orchestration platforms, engineering workspaces, and applied AI applications. Every interface across the ecosystem must project one cohesive, engineered identity:

- **Enterprise Authority** — restrained neutral surfaces, crisp `1px` borders, predictable density, and clear typographic hierarchy.
- **Technical Clarity** — scannable tables, tabular numerals for all metrics/timestamps, and explicit state labels (never hue-only).
- **Controlled Brand Energy** — ALO Blue (`#1454B8`) anchors primary interactions and trust; ALO Orange (`#F4510B`) highlights innovation and focal action; ALO Navy (`#101D50`) grounds structure and stability.
- **Zero Off-Palette Drift** — raw Tailwind hue classes (`teal-*`, `indigo-*`, `violet-*`, `purple-*`, `emerald-*`, `green-*`, `red-*`, `amber-*`, `orange-*`, `sky-*`, `cyan-*`, `blue-*`, etc.) are prohibited in application code and verified by `tests/designSystem.test.ts`.

---

## 2. Official Color Tokens

### 2.1 Master Directive Brand Palette

| Directive Token | Hex | Brand Meaning & Primary Role |
|---|---|---|
| **ALO Orange** | `#F4510B` | Innovation, energy, and high-intent brand accent |
| **ALO Blue** | `#1454B8` | Intelligence, technology, trust, and primary actions |
| **ALO Navy** | `#101D50` | Engineering, stability, professionalism, and light-mode primary foreground |
| **White** | `#FFFFFF` | Clarity, visual balance, and light-mode elevated surfaces |
| **Background Light** | `#F6F8FC` | Light-theme viewport canvas |
| **Background Dark** | `#0B1020` | Dark-theme viewport canvas |
| **Border** | `#E2E8F0` | Subtle structural divider (`1.23:1` on white — decorative divider only) |
| **Muted Text** | `#64748B` | Baseline reference gray (`4.48:1` on `#F6F8FC` — see WCAG-derived tokens below) |

### 2.2 WCAG-Derived Accessibility Notes (from `tokens.json`)

- **Orange text (`--alo-accent-text`):** Raw ALO Orange `#F4510B` measures `3.48:1` on white (below AA `4.5:1` for small text). Small orange text uses **`#B83A06`** (light) and **`#FF7A3D`** (dark).
- **Muted text (`--alo-muted`):** `#64748B` measures `4.48:1` on `#F6F8FC` (just under AA `4.5:1`). Light-mode muted text uses **`#5E6E85`**; dark-mode muted text uses **`#9AA8C2`**.
- **Interactive control boundaries (`--alo-line-strong`):** `#E2E8F0` measures `1.23:1` on white (fails WCAG 1.4.11 non-text `3:1`). Decorative dividers use `--alo-line`, while inputs/controls use **`#7A879C`** (light) and **`#5C6B92`** (dark).
- **Dark-mode brand text (`--alo-brand`):** Raw ALO Blue `#1454B8` is too dark for text on `#0B1020`. Dark-mode brand links/text/icons use **`#7FA8F5`**.

### 2.3 Complete Semantic Color Token Table (Light & Dark Themes)

All CSS custom properties are defined in `:root` (light) and `.dark` (dark) inside `packages/alo-design-system/styles/tokens.generated.css` and bridged into Tailwind v4 `@theme inline`.

| Semantic Token | CSS Variable | Tailwind Token | Light Theme | Dark Theme | Purpose |
|---|---|---|---|---|---|
| `canvas` | `--alo-canvas` | `bg-canvas` | `#F6F8FC` | `#0B1020` | Root viewport canvas |
| `surface` | `--alo-surface` | `bg-surface` | `#FFFFFF` | `#121A33` | Cards, sidebar, header, table body |
| `surface-elevated` | `--alo-surface-elevated` | `bg-surface-elevated` | `#FFFFFF` | `#1A2446` | Modals, dropdowns, active tabs |
| `surface-subtle` | `--alo-surface-subtle` | `bg-surface-subtle` | `#EEF2F8` | `#0F1730` | Hover rows, skeletons, subtle tracks |
| `field` | `--alo-field` | `bg-field` | `#FFFFFF` | `#0B1020` | Input, select, and textarea background |
| `foreground` | `--alo-foreground` | `text-foreground` | `#101D50` | `#E8EDF7` | Headings, strong labels, metric values |
| `muted` | `--alo-muted` | `text-muted` | `#5E6E85` | `#9AA8C2` | Secondary copy, timestamps, captions |
| `on-primary` | `--alo-on-primary` | `text-on-primary` | `#FFFFFF` | `#FFFFFF` | Label/icon on `primary` or `secondary` |
| `on-accent` | `--alo-on-accent` | `text-on-accent` | `#101D50` | `#0B1020` | Label/icon on `accent` fill |
| `line` | `--alo-line` | `border-line` | `#E2E8F0` | `#243056` | Decorative hairline dividers & card borders |
| `line-strong` | `--alo-line-strong` | `border-line-strong` | `#7A879C` | `#5C6B92` | Input/control boundaries (`≥3:1` WCAG 1.4.11) |
| `primary` | `--alo-primary` | `bg-primary` | `#1454B8` | `#1454B8` | Primary interactive CTA fill |
| `primary-hover` | `--alo-primary-hover` | `hover:bg-primary-hover` | `#0F4497` | `#0F4497` | Hover fill for primary actions |
| `primary-soft` | `--alo-primary-soft` | `bg-primary-soft` | `#EEF4FC` | `#13203F` | Active navigation item & subtle tint |
| `brand` | `--alo-brand` | `text-brand` | `#1454B8` | `#7FA8F5` | Accessible brand text, links, active icons |
| `secondary` | `--alo-secondary` | `bg-secondary` | `#101D50` | `#1A2446` | Secondary button fill |
| `secondary-hover` | `--alo-secondary-hover` | `hover:bg-secondary-hover` | `#1A2B6E` | `#243056` | Secondary hover fill |
| `accent` | `--alo-accent` | `bg-accent` | `#F4510B` | `#FF6A2E` | Accent graphic fill / focal CTA |
| `accent-hover` | `--alo-accent-hover` | `hover:bg-accent-hover` | `#D94408` | `#FF7A3D` | Hover fill for accent actions |
| `accent-text` | `--alo-accent-text` | `text-accent-text` | `#B83A06` | `#FF7A3D` | Accessible orange text (`≥4.5:1`) |
| `success` | `--alo-success` | `text-success` | `#047857` | `#34D399` | Healthy / nominal / passed |
| `success-soft` | `--alo-success-soft` | `bg-success-soft` | `#ECFDF5` | `#0F2A22` | Success alert/badge surface |
| `warning` | `--alo-warning` | `text-warning` | `#92400E` | `#FBBF24` | Degraded / expiring / blocked |
| `warning-soft` | `--alo-warning-soft` | `bg-warning-soft` | `#FFFBEB` | `#2B2110` | Warning alert/badge surface |
| `error` | `--alo-error` | `text-error` | `#B91C1C` | `#F87171` | Offline / failed / validation error |
| `error-soft` | `--alo-error-soft` | `bg-error-soft` | `#FEF2F2` | `#2E1516` | Error alert/badge surface |
| `info` | `--alo-info` | `text-info` | `#1454B8` | `#7FA8F5` | Informational notice / routing state |
| `info-soft` | `--alo-info-soft` | `bg-info-soft` | `#EEF4FC` | `#13203F` | Info alert/badge surface |
| `focus` | `--alo-focus` | `outline-focus` | `#1454B8` | `#7FA8F5` | `:focus-visible` ring (`2px`, `2px` offset) |
| `shadow` | `--alo-shadow` | `--alo-shadow` | `rgba(16,29,80,0.08)` | `rgba(0,0,0,0.45)` | Elevation shadow base tint |

### 2.4 Contrast Verification Contract (Enforced by `tests/designSystem.test.ts`)

- **26 Text Pairs (`≥4.5:1` WCAG 1.4.3):** `foreground`, `muted`, `brand`, `accent-text`, `on-primary`, `on-accent`, `success`, `warning`, `error`, `info`, and `focus` tested across their corresponding surfaces in **both** light and dark themes.
- **6 Non-Text UI Pairs (`≥3.0:1` WCAG 1.4.11):** `line-strong` on `surface`/`field`/`canvas`, `focus` on `canvas`/`surface`, and `accent` on `surface`.
- **Dark Theme Rule:** Never invert light colors programmatically; dark tokens use deliberate deep navy layering (`#0B1020` → `#121A33` → `#1A2446`) so luminance stays balanced without glare.

### 2.5 60-30-10 Allocation Discipline

- **60% Neutral Canvas:** `--alo-canvas` (`#F6F8FC` / `#0B1020`).
- **30% Structural Surfaces:** `--alo-surface`, `--alo-surface-subtle`, `--alo-line`, and `--alo-muted`.
- **10% Brand Accents:** `--alo-primary` / `--alo-brand` (blue) and controlled `--alo-accent` (orange).

---

## 3. Typography System & Scales

Source of truth: `packages/alo-design-system/tokens/tokens.json` and `index.html`.

### 3.1 Official Font Families

| Role | Token / CSS Variable | Font Stack | Loaded Weights (`index.html`) |
|---|---|---|---|
| **Display / Headings** | `--font-display` | `"Space Grotesk", "Inter", system-ui, -apple-system, sans-serif` | `500`, `600`, `700` |
| **Primary / Body UI** | `--font-sans` | `"Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` | `400`, `500`, `600` |
| **Technical / Mono** | `--font-mono` | `"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace` | `400`, `500`, `600` |

### 3.2 Complete Type Scale (`@utility type-*`)

Every type role is generated automatically as a Tailwind v4 `@utility` inside `tokens.generated.css` and enforces a **12px readability floor** (tested by `tests/designSystem.test.ts`).

| Utility Class | Family | Size | Line Height | Letter Spacing | Weight | Transform / Features | Usage |
|---|---|---|---|---|---|---|---|
| `type-display` | `display` (`Space Grotesk`) | `32px` | `40px` | `-0.02em` | `600` | — | Hero / marketing headlines |
| `type-h1` | `display` (`Space Grotesk`) | `24px` | `32px` | `-0.01em` | `600` | — | Page titles (strictly one `<h1>` per page) |
| `type-h2` | `display` (`Space Grotesk`) | `20px` | `28px` | `-0.005em` | `600` | — | Major section headings |
| `type-h3` | `display` (`Space Grotesk`) | `16px` | `24px` | `0em` | `600` | — | Panel, card, modal, empty-state titles |
| `type-body-lg` | `sans` (`Inter`) | `16px` | `24px` | `0em` | `400` | — | Lead prose, onboarding intros |
| `type-body` | `sans` (`Inter`) | `14px` | `20px` | `0em` | `400` | — | Default body text, descriptions, alerts |
| `type-small` | `sans` (`Inter`) | `13px` | `18px` | `0em` | `400` | — | Dense nav items, form labels, secondary copy |
| `type-caption` | `sans` (`Inter`) | `12px` | `16px` | `0.01em` | `500` | — | Breadcrumbs, badges, hints, metadata |
| `type-label` | `sans` (`Inter`) | `12px` | `16px` | `0.04em` | `600` | `uppercase` | Sidebar group headers & short brand kickers |
| `type-technical` | `mono` (`JetBrains Mono`) | `12px` | `16px` | `0em` | `500` | `font-variant-numeric: tabular-nums` | Metrics, IDs, latency, API keys, endpoints |

### 3.3 Typographic Governance Rules

- Use **tabular numerals** (`tabular-nums` / `type-technical`) for every number in tables, KPI strips, costs, latency values, and timestamps.
- Enforce **one `<h1>` per page** (`PageHeader`).
- Maintain `65–75ch` reading measure on prose (`max-w-3xl` in `PageHeader`).
- Never use mechanical code-comment headings (`// 01 ARCHITECTURE`, `>_ TERMINAL`) or decorative ghost watermarks.

---

## 4. Spacing Scale, Responsive Grid, Radius, Elevation & Motion

### 4.1 8px Base Spacing Scale (`tokens.json`)

| Key | Pixels | Usage |
|---|---|---|
| `0` | `0px` | Flush reset |
| `1` | `4px` | Half-step micro gap |
| `2` | `8px` | Base unit; tight control spacing |
| `3` | `12px` | Compact nav/list vertical padding |
| `4` | `16px` | Mobile gutter & minimum container padding |
| `5` | `24px` | Desktop/tablet gutter & card section gap |
| `6` | `32px` | Desktop horizontal page margin & major rhythm |
| `7` | `40px` | Section transitions |
| `8` | `48px` | Large layout separation |
| `9` | `64px` | Hero / empty vertical rest |
| `10` | `80px` | Landing section padding |

### 4.2 Responsive Grid System

- **Mobile (`<768px`):** `4` columns · `16px` gutter · `16px` margin · slide-over navigation drawer.
- **Tablet (`768px–1023px`):** `8` columns · `20px` gutter · `24px` margin · slide-over navigation drawer.
- **Desktop (`≥1024px`):** `12` columns · `24px` gutter · `32px` margin · static `256px` (`w-64`) / `248px` sidebar.
- **Max Content Width:** `1320px` (`max-w-[1320px]`).
- **Touch Targets:** `32px` minimum desktop height (`min-h-8`), **`44px` minimum touch target below `640px`** (`max-sm:min-h-11`).

### 4.3 Border Radius & Elevation

| Radius Token | Size | Usage |
|---|---|---|
| `sm` | `4px` | Focus outlines, micro swatches |
| `md` | `6px` | `StatusBadge`, small icon buttons |
| `lg` | `8px` | Buttons, inputs, sidebar nav items |
| `xl` | `12px` | Cards, panels, alerts, empty/error states |
| `full` | `9999px` | Circular avatars, spinners, progress bars only |

| Elevation | Value | Usage |
|---|---|---|
| `elevation-1` | `0 1px 2px var(--alo-shadow)` | Subtle flat card emphasis |
| `elevation-2` | `0 4px 12px var(--alo-shadow)` | Dropdowns, popovers |
| `elevation-3` | `0 12px 32px var(--alo-shadow)` | Modals, dialogs |

### 4.4 Motion & Reduced Motion

- **Fast:** `120ms` · **Base:** `200ms` · **Easing:** `cubic-bezier(0.2, 0, 0, 1)`.
- Only animate compositor-safe properties (`transform`, `opacity`).
- `@media (prefers-reduced-motion: reduce)` inside `packages/alo-design-system/styles/index.css` sets animation/transition durations to `0.01ms !important` and `scroll-behavior: auto !important` (WCAG 2.3.3).

---

## 5. Brand Assets & Logo Inventory

| Asset Location | Type | Notes |
|---|---|---|
| `image-search/alo-labs-logo-alolabs-net-1.webp` | Reference raster | Retrieved logo search image for `alolabs.net` |
| `image-search/alo-labs-logo-alolabs-net-2.webp` | Reference raster | Retrieved logo search image for `alolabs.net` |
| `image-search/alo-labs-logo-alolabs-net-3.jpg` | Reference raster | Retrieved logo search image for `alolabs.net` |
| `image-search/alo-labs-logo-alolabs-net-4.png` | Reference raster | Retrieved logo search image for `alolabs.net` |
| `packages/alo-design-system/assets/alo-mark.svg` | Vector SVG (`32×32`) | Provisional geometric square mark using `#101D50`, `#FFFFFF`, `#1454B8`, `#F4510B` |
| `packages/alo-design-system/assets/alo-logo-light.svg` | Vector SVG (`180×40`) | Provisional horizontal lockup (light surfaces) |
| `packages/alo-design-system/assets/alo-logo-dark.svg` | Vector SVG (`180×40`) | Provisional horizontal lockup (dark surfaces) |
| `packages/alo-design-system/assets/favicon.svg` & `public/favicon.svg` | Vector SVG (`32×32`) | Active browser favicon linked in `index.html` |

**Governance:** Never distort, stretch, rotate, or recolor the ALO Labs logo. Keep at least `25%` clear space around the emblem. Replace the provisional SVGs with the official master vector SVG artwork from the brand owner once approved and supplied.

---

## 6. Enterprise UI Component Standards

All reusable primitives live in `packages/alo-design-system/`:

| Standard Area | Required Primitive(s) | Mandatory Contract |
|---|---|---|
| **Application Shell** | `AppShell` (`layouts/AppShell.tsx`) / `AloDashboardShell` | Static sidebar `≥1024px`, drawer below with labelled toggle, backdrop button, Escape-to-close, `aria-label="Primary"`, `aria-current="page"` on active item |
| **Page Header** | `PageHeader` (`layouts/PageHeader.tsx`) | Exactly one `<h1>` per page, labelled `<nav aria-label="Breadcrumb">`, `aria-current="page"` on last crumb, actions wrap cleanly |
| **Buttons** | `Button` (`components/Button.tsx`) | `type="button"` default, `32px` desktop / `44px` mobile touch target, plain verb labels, no dead clicks |
| **Forms & Inputs** | `TextField` (`components/Field.tsx`), `AloFormField` / `AloInput` | Visible `<label htmlFor>`, `3:1` `--alo-line-strong` boundary, linked `aria-describedby` hint/error, `aria-invalid` on error |
| **Cards & Panels** | `Card` / `Panel` (`components/Card.tsx`) | Single-elevation hairline border (`border-line`), titled panels act as labelled regions (`aria-labelledby`), no cards nested inside cards |
| **Alerts** | `Alert` (`components/Alert.tsx`) | Full-perimeter border (never `border-l-4`), icon + text, `role="alert"` for error/warning and `role="status"` for info/success |
| **Status Indicators** | `StatusBadge` (`components/StatusBadge.tsx`) / `AloStatusLabel` | **Never color-only** — always pairs icon (`aria-hidden`) with readable text label |
| **Loading / Empty / Error** | `Skeleton`, `EmptyState`, `ErrorState`, `ErrorBoundary` | `Skeleton` sets `role="status" aria-busy="true"`; `ErrorState` renders Retry **only** when a handler is provided; `ErrorBoundary` isolates crashing views without blanking the app |
| **Tables & Data Grids** | `AloDataTable` (`components/DataTable.tsx`) | `overflow-x-auto`, `scope="col"`, optional sr-only `caption`, right-aligned `tabular-nums` numbers, explicit empty state |
| **Modals & Menus** | `AloModal`, `AloTabs`, `AloDropdown` | `role="dialog" aria-modal="true"`, Escape & backdrop dismissal, `role="tablist"`/`aria-selected` for tabs, `aria-haspopup="menu"` for dropdowns |
| **Focus Visibility** | Global CSS (`styles/index.css`) | One uniform `2px solid var(--alo-focus)` outline with `2px` offset on `:focus-visible` (WCAG 2.4.7 / 2.4.11) |

---

## 7. Product Ecosystem & Target Repositories

### 7.1 Product Identity Registry (`packages/alo-design-system/icons/products.ts`)

Every product inherits the parent ALO Labs design system and differentiates strictly via **name, tagline, Lucide icon, and approved tone token** (`primary`, `accent`, `info`, `neutral`):

| Product ID | Name | Tagline | Tone | In Workspace |
|---|---|---|---|---|
| `ai-gateway` | ALO AI Gateway | One API for every model provider | `primary` | `true` |
| `control-center` | ALO Control Center | Health, security and governance | `primary` | `true` |
| `agentos` | AgentOS | Agents, workflows and permissions | `accent` | `true` |
| `coding-agent` | Coding Agent | Sandboxed engineering tasks | `info` | `false` |
| `alo-voice` | ALO Voice | Bangla-first voice systems | `accent` | `true` |
| `video-factory` | Video Factory | Generated media production | `info` | `true` |
| `rvm` | RVM | Verification and review | `neutral` | `false` |

### 7.2 Referenced GitHub Repositories & Rollout Status

The following three repositories were specified for ecosystem alignment:

| Repository URL | Alignment Status | Notes / Adoption Path |
|---|---|---|
| `https://github.com/aminulislamcontent-bit/alo-ai.git` | **PARTIAL / Local workspace active** | Current ALO AI Gateway codebase carries `@alolabs/design-system`, `tokens.json`, and `tests/designSystem.test.ts`; remote push requires credentials outside this sandbox |
| `https://github.com/aminulislamcontent-bit/TRY-API-WITH-all-.git` | **BLOCKED (not cloned in workspace)** | Copy or workspace-link `packages/alo-design-system/` and import `styles/index.css` (or `tokens.generated.css` if non-Tailwind) |
| `https://github.com/alolabsnet/alo_api_free.git` | **BLOCKED (not cloned in workspace)** | Copy or workspace-link `packages/alo-design-system/` and import `styles/index.css` (or `tokens.generated.css` if non-Tailwind) |

> **Honest Governance:** External repositories not mounted in this workspace are never marked migrated or verified. Apply `@alolabs/design-system` incrementally inside each repo on a dedicated feature branch and run the token/contrast audit before merging.

---

## 8. Token Maintenance & Multi-Framework Adoption

1. **Edit tokens only in** `packages/alo-design-system/tokens/tokens.json`.
2. **Regenerate CSS:**
   ```bash
   node packages/alo-design-system/scripts/build-tokens.mjs
   ```
3. **Verify zero drift, WCAG AA contrast, and zero off-palette classes:**
   ```bash
   npx tsx --test tests/designSystem.test.ts
   ```
4. **Consume in any Tailwind v4 app (`src/index.css`):**
   ```css
   @import "../packages/alo-design-system/styles/index.css";
   ```
5. **Consume in non-Tailwind / non-React apps (Vue, Svelte, Next.js, plain HTML):**
   Import `packages/alo-design-system/styles/tokens.generated.css` and toggle `.dark` on `<html>`.
