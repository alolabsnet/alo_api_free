# ALO Design System — Component Catalog

**Package:** `@alolabs/design-system` (`packages/alo-design-system/`)  
**Token Source:** `packages/alo-design-system/tokens/tokens.json` → `styles/tokens.generated.css`  
**Stylesheet Entry:** `packages/alo-design-system/styles/index.css`  
**Type Scale:** `Inter` (primary), `Space Grotesk` (display), `JetBrains Mono` (monospace / tabular)  
**Runtime Dependencies:** Zero extra UI libraries (React `>=18` peer; `lucide-react` used by token-based v2 icon components)  
**Last Updated:** 2026-12-27

---

## 1. Barrel Import (`@alolabs/design-system`)

All active production primitives exported from `packages/alo-design-system/index.ts`:

```ts
import {
  // Brand marks & lockups
  AloMark,
  AloLogoLockup,
  // Actions & forms
  AloButton,
  AloFormField,
  AloInput,
  AloTextarea,
  AloSelect,
  // Surfaces & headers
  AloCard,
  AloMetricCard,
  AloSectionHeader,
  // Data display
  AloDataTable,
  // Feedback & states
  AloAlert,
  AloStatusLabel,
  AloSkeleton,
  AloEmptyState,
  AloErrorState,
  // Overlays & navigation
  AloModal,
  AloTabs,
  AloDropdown,
  // Layout primitives & templates
  AloContainer,
  AloGrid,
  AloDashboardShell,
  AloDashboardTemplate,
} from '@alolabs/design-system';
```

---

## 2. Complete Component Inventory

### 2.1 Active Barrel Exports (`packages/alo-design-system/index.ts`)

| Component | Source File | Category | Accessibility & Key Behavior |
|---|---|---|---|
| `AloMark` | `icons/AloLogo.tsx` | Brand | Provisional geometric SVG mark (`#101D50`, `#FFFFFF`, `#1454B8`, `#F4510B`); `role="img"`, `aria-label` |
| `AloLogoLockup` | `icons/AloLogo.tsx` | Brand | `horizontal`, `compact`, `product` lockups; adaptive light/dark text contrast |
| `AloButton` | `components/Button.tsx` | Action | 6 variants, 3 sizes, `type="button"` default, `aria-busy` spinner, `focus-visible` ring |
| `AloFormField` | `components/Input.tsx` | Form | Linked `htmlFor`, quiet hint, `role="alert"` validation error |
| `AloInput` | `components/Input.tsx` | Form | Forwarded ref, `#1454B8` / `#60A5FA` focus ring |
| `AloTextarea` | `components/Input.tsx` | Form | Forwarded ref, consistent border & dark surface |
| `AloSelect` | `components/Input.tsx` | Form | Forwarded ref, consistent border & dark surface |
| `AloCard` | `components/Card.tsx` | Surface | Single-elevation 1px hairline bordered container |
| `AloMetricCard` | `components/Card.tsx` | Data | KPI cell using `font-mono tabular-nums` |
| `AloSectionHeader` | `components/Card.tsx` | Header | Balanced `<h1>` (`text-wrap: balance`), eyebrow, description, actions |
| `AloDataTable` | `components/DataTable.tsx` | Data | Horizontal-scroll wrapper, `scope="col"`, sr-only `caption`, empty state |
| `AloAlert` | `components/Feedback.tsx` | Feedback | Full-perimeter hairline banner (no left stripe); `role="alert"` / `role="status"` |
| `AloStatusLabel` | `components/Feedback.tsx` | Feedback | Unboxed icon + text label (never hue-only) |
| `AloSkeleton` | `components/Feedback.tsx` | Loading | Pulsing geometry placeholder (`aria-hidden="true"`) |
| `AloEmptyState` | `components/Feedback.tsx` | State | Centered explanation + optional CTA |
| `AloErrorState` | `components/Feedback.tsx` | State | Error banner + monospace error detail + optional Retry |
| `AloModal` | `components/Modal.tsx` | Overlay | `role="dialog"`, `aria-modal="true"`, Escape & backdrop dismiss |
| `AloTabs` | `components/Tabs.tsx` | Navigation | `segmented` / `underline` `role="tablist"`, `aria-selected` |
| `AloDropdown` | `components/Tabs.tsx` | Menu | `aria-haspopup="menu"`, `aria-expanded`, Escape & outside-click close |
| `AloContainer` | `layouts/Grid.tsx` | Layout | Standardized max-width container (`narrow` / `standard` / `dashboard` / `wide`) |
| `AloGrid` | `layouts/Grid.tsx` | Layout | Responsive `4 / 8 / 12` column grid |
| `AloDashboardShell` | `layouts/DashboardShell.tsx` | Layout | Fixed `248px` sidebar + mobile drawer + `56px` top bar + scrollable `<main>` |
| `AloDashboardTemplate` | `templates/DashboardTemplate.tsx` | Template | Page header + optional alert + 4-col KPI strip + content + optional table |

### 2.2 Direct-Import Semantic Token Modules (v2 Additions)

These modules consume semantic CSS token utilities (`bg-canvas`, `bg-surface`, `border-line`, `border-line-strong`, `text-brand`, `type-*`) from `tokens.generated.css`. They live in `packages/alo-design-system/` and are imported directly by path until consolidated into `index.ts`:

| Module / Export | Source File | Purpose & Accessibility Contract |
|---|---|---|
| `Alert` | `components/Alert.tsx` | 4 tones (`success`, `warning`, `error`, `info`) with Lucide icons (`CircleCheck`, `TriangleAlert`, `CircleX`, `Info`); `role="alert"` for error/warning, `role="status"` otherwise |
| `StatusBadge` | `components/StatusBadge.tsx` | 5 tones (`success`, `warning`, `error`, `info`, `neutral`) with `aria-hidden` Lucide icon + readable label (`rounded-md`, `type-caption`) |
| `TextField` | `components/Field.tsx` | Auto-generated `React.useId()`, `<label htmlFor>`, `aria-invalid`, linked `aria-describedby` for hint/error, `border-line-strong` (`≥3:1` boundary), `min-h-8 max-sm:min-h-11` |
| `EmptyState` | `components/States.tsx` | Dashed `border-line-strong` panel with `Inbox` icon, title, description, optional action |
| `ErrorState` | `components/States.tsx` | `role="alert"` panel with `CircleX` icon; renders Retry control **only** when `onRetry` is provided |
| `Skeleton` | `components/States.tsx` | `role="status" aria-busy="true"` with `sr-only` label and `rows` placeholders |
| `ErrorBoundary` | `components/ErrorBoundary.tsx` | React class boundary (`getDerivedStateFromError`); logs details to console and shows recoverable `ErrorState` |
| `cx` | `components/cx.ts` | Zero-dependency conditional class name joiner |
| `AppShell` | `layouts/AppShell.tsx` | `w-64` desktop sidebar (`lg:static`), mobile drawer with backdrop & Escape-to-close, `aria-label="Primary"`, `aria-current="page"`, `aria-expanded` toggle, `max-w-[1320px]` main container |
| `PageHeader` | `layouts/PageHeader.tsx` | Strictly one `<h1>` (`type-h1`), labelled `<nav aria-label="Breadcrumb">`, `aria-current="page"` on last crumb, `actions` slot |
| `PRODUCTS` | `icons/products.ts` | 7-product identity registry (`ai-gateway`, `control-center`, `agentos`, `coding-agent`, `alo-voice`, `video-factory`, `rvm`) with Lucide icon, tagline, tone, and `inWorkspace` flag |

> **Known Alignment Note:** `components/States.tsx` imports a named `Button` from `./Button`, while `components/Button.tsx` currently exports `AloButton`. Reconciling that export (and aligning `src/index.css` / `Card.tsx` / `App.tsx`) will bring `tests/designSystem.test.ts` from `22/27` to `27/27`.

---

## 3. Buttons (`AloButton`)

Source: `packages/alo-design-system/components/Button.tsx`.  
Extends `React.ButtonHTMLAttributes<HTMLButtonElement>`. Defaults: `variant="primary"`, `size="md"`, `type="button"`, `loading={false}`.

### 3.1 Variants (6)

| Variant | Light Theme (bg / text / hover) | Dark Theme (bg / text / hover) | Contrast Note & Intended Use |
|---|---|---|---|
| **`primary`** | `#1454B8` / `#FFFFFF` / `#0F459A` | `#3B82F6` / `#FFFFFF` / `#2563EB` | `7.15:1` AAA (light). Main workflow action (`Manage API Keys`, `Save`). |
| **`secondary`** | `#101D50` / `#FFFFFF` / `#17286A` | `#17213F` / `#F1F5F9` / `#1E2B52` (`border #33446D`) | `15.9:1` AAA (light). High-contrast secondary action. |
| **`accent`** | `#C23E06` / `#FFFFFF` / `#A83405` | `#F4510B` / `#FFFFFF` / `#DC4607` | `5.09:1` AA (light derivative of `#F4510B`). Single focal CTA (`Open Playground`). |
| **`outline`** | `#FFFFFF` / `#101D50` / `#F6F8FC` (`border #E2E8F0`) | `#111830` / `#F1F5F9` / `#17213F` (`border #23304F`) | Neutral bordered action (`Refresh`, `Unlock Admin Access`). |
| **`ghost`** | `transparent` / `#283556` / `#EDF1F8` | `transparent` / `#CBD5E1` / `#17213F` | Low-emphasis toolbar or dialog `Cancel` control. |
| **`danger`** | `#B91C1C` / `#FFFFFF` / `#991B1B` | `#DC2626` / `#FFFFFF` / `#B91C1C` | Destructive actions (`Revoke`, `Delete`). |

### 3.2 Sizes (3)

| Size | Padding | Font | Min Height | Use Case |
|---|---|---|---|---|
| `sm` | `px-3 py-1.5` (`12px × 6px`) | `text-xs` (`12px`) | `32px` | Top bar, dense table actions, sidebar footer |
| `md` | `px-4 py-2` (`16px × 8px`) | `text-xs` (`12px`) | `36px` | Default view headers and forms |
| `lg` | `px-5 py-2.5` (`20px × 10px`) | `text-sm` (`14px`) | `44px` | Primary mobile touch target (`≥44px`) |

### 3.3 Usage Example

```tsx
<AloButton variant="primary" onClick={handleSave}>Save Changes</AloButton>
<AloButton variant="accent" onClick={() => navigate('playground')}>Open Playground</AloButton>
<AloButton variant="outline" loading={isRefreshing}>Refresh</AloButton>
<AloButton variant="ghost" onClick={onClose}>Cancel</AloButton>
<AloButton variant="danger" size="sm" onClick={handleRevoke}>Revoke Key</AloButton>
```

---

## 4. Brand Marks & Lockups

### `AloMark` (`icons/AloLogo.tsx`)
- Props: `size?: number` (`28`), `className?: string`, `title?: string` (`'ALO Labs'`).
- Provisional geometric vector mark preserving `#101D50`, `#FFFFFF`, `#1454B8`, and `#F4510B`. Replace paths once the master vector SVG is supplied.

### `AloLogoLockup` (`icons/AloLogo.tsx`)
- Props: `variant?: 'horizontal' | 'compact' | 'product'` (`'horizontal'`), `productName?: string`, `showTagline?: boolean` (`false`), `size?: 'sm' | 'md' | 'lg'` (`'md'`), `className?: string`.
- Icon sizes map to `24px` (`sm`), `28px` (`md`), and `36px` (`lg`).

```tsx
<AloLogoLockup variant="horizontal" showTagline />
<AloLogoLockup variant="product" productName="AI" size="md" />
<AloLogoLockup variant="compact" size="sm" />
```

---

## 5. Form Components

### Barrel Form Controls (`components/Input.tsx`)
- **`AloFormField`**: `label` (required), `htmlFor?`, `hint?`, `error?`, `children` (required), `className?`. Errors render `role="alert"` and replace `hint`.
- **`AloInput`**, **`AloTextarea`**, **`AloSelect`**: Forwarded-ref wrappers sharing `rounded-lg`, `#CBD5E1` / `#33446D` borders, `#FFFFFF` / `#0B1020` backgrounds, and `#1454B8` / `#60A5FA` focus rings.

### Token Form Control (`components/Field.tsx`)
- **`TextField`**: Extends `InputHTMLAttributes<HTMLInputElement>` with `label`, `hint?`, `error?`. Automatically generates stable IDs via `React.useId()`, wires `aria-invalid` and `aria-describedby`, uses `border-line-strong` (`≥3:1` WCAG 1.4.11), and enforces `min-h-8 max-sm:min-h-11`.

---

## 6. Surfaces, Data Display & Feedback

### Cards & Headers (`components/Card.tsx`)
- **`AloCard`**: `padding?: 'none' | 'sm' | 'md' | 'lg'` (`'md'`). Single-elevation bordered panel (`rounded-xl`). Avoid nesting cards inside cards.
- **`AloMetricCard`**: `label`, `value: string | number`, `meta?`, `className?`. Renders `font-mono tabular-nums` figures.
- **`AloSectionHeader`**: `eyebrow?`, `title`, `description?`, `actions?`. Balanced `<h1>` with bottom hairline divider.

### Data Table (`components/DataTable.tsx`)
- **`AloDataTable`**: `headers: { label: string; align?: 'left' | 'right'; className?: string }[]`, `children`, `caption?`, `isEmpty?`, `emptyState?`.
- Provides `overflow-x-auto`, `scope="col"`, sr-only caption support, and automatic empty-state rendering.

### Feedback & States (`components/Feedback.tsx`, `Alert.tsx`, `StatusBadge.tsx`, `States.tsx`, `ErrorBoundary.tsx`)
- **`AloAlert` / `Alert`**: Full-perimeter hairline alert (`info`, `success`, `warning`, `error`) — never thick left accent stripes (`border-l-4`).
- **`AloStatusLabel` / `StatusBadge`**: Always pairs an icon with readable text (never hue-only status).
- **`AloSkeleton` / `Skeleton`**: Geometry-matched loading skeleton; pulse automatically disabled under `prefers-reduced-motion`.
- **`AloEmptyState` / `EmptyState`**: Explains empty state with optional recovery button.
- **`AloErrorState` / `ErrorState`**: Actionable error message; Retry renders only when `onRetry` is passed.
- **`ErrorBoundary`**: Isolates view render exceptions cleanly with console logging and retry reset.

---

## 7. Overlays, Tabs & Dropdowns

### `AloModal` (`components/Modal.tsx`)
- Props: `open`, `onClose`, `title`, `description?`, `children`, `maxWidthClass?` (`'max-w-md'`).
- Features `role="dialog"`, `aria-modal="true"`, `aria-labelledby="alo-modal-title"`, Escape key listener, and backdrop-click dismiss.

### `AloTabs` (`components/Tabs.tsx`)
- Props: `items: { id: T; label: string }[]`, `activeId: T`, `onChange: (id: T) => void`, `variant?: 'segmented' | 'underline'` (`'segmented'`), `ariaLabel?: string` (`'Tabs'`).
- Renders `role="tablist"`, `role="tab"`, and `aria-selected`, with horizontal scroll safety and `whitespace-nowrap shrink-0`.

### `AloDropdown` (`components/Tabs.tsx`)
- Props: `label: string`, `options: { id: string; label: string; onSelect: () => void; danger?: boolean }[]`.
- Closes automatically on item click, outside `mousedown`, and `Escape` key press.

---

## 8. Layout Primitives & Page Templates

### `AloContainer` (`layouts/Grid.tsx`)
| Width Preset | Max Width | Typical Use |
|---|---|---|
| `narrow` | `768px` | Auth, onboarding, focused reading |
| `standard` | `1200px` | Documentation & marketing grids |
| `dashboard` (default) | `1320px` | Primary console views |
| `wide` | `1440px` | High-density data workspaces |

### `AloGrid` (`layouts/Grid.tsx`)
Responsive 3-tier layout grid: **`4` columns (mobile)** · **`8` columns (tablet `md:`)** · **`12` columns (desktop `lg:`)**, with `gap-4 md:gap-6`.

### `AloDashboardShell` (`layouts/DashboardShell.tsx`)
Active shell used in `src/App.tsx`:
- Fixed `248px` sidebar on desktop (`lg:static lg:translate-x-0`), slide-over drawer with `#0B1020/60` backdrop on mobile/tablet.
- Single-row `56px` (`h-14`) header bar for breadcrumb & single primary action.
- Scrollable `<main>` viewport capped at `max-w-[1320px]`.
- Props: `sidebar`, `header`, `mobileMenuOpen`, `onCloseMobileMenu`, `children`.

### `AppShell` (`layouts/AppShell.tsx`)
Token-based v2 shell adding built-in `brandKicker`, `brandName`, `groups: ShellNavGroup[]`, `activeId`, `onNavigate`, Escape-to-close drawer, `aria-label="Primary"`, `aria-current="page"`, and `aria-expanded` menu toggle.

### `PageHeader` (`layouts/PageHeader.tsx`)
Token-based page header enforcing exactly one `<h1>` (`type-h1`), `<nav aria-label="Breadcrumb">`, `aria-current="page"` on the last crumb, and wrapping `actions` slot.

### `AloDashboardTemplate` (`templates/DashboardTemplate.tsx`)
Ready-made dashboard composition combining `AloSectionHeader`, optional `notice`, optional 4-column hairline `AloMetricCard` strip, arbitrary `children`, and optional `AloDataTable` with built-in `AloEmptyState`.

```tsx
<AloDashboardTemplate
  eyebrow="ALO Labs · Intelligence. Engineered."
  title="Provider Catalog"
  description="Manage free-tier and local inference endpoints for api.alolabs.net."
  actions={<AloButton variant="primary" onClick={openCreate}>Add Provider</AloButton>}
  metrics={[
    { label: 'Active Providers', value: 12, meta: 'Nominal' },
    { label: 'Median Latency', value: '142 ms', meta: 'Last 24h' },
  ]}
  tableHeaders={[{ label: 'Provider' }, { label: 'Status' }, { label: 'Priority', align: 'right' }]}
  tableRows={rows}
  isEmpty={rows.length === 0}
/>
```

---

## 9. CSS Utilities & Generated Artifacts

| File | Purpose |
|---|---|
| `packages/alo-design-system/tokens/tokens.json` | Single source of truth for colors, fonts, type scale, spacing, radius, elevation, grid, touch targets, motion |
| `packages/alo-design-system/scripts/build-tokens.mjs` | Zero-dependency ESM generator converting `tokens.json` → `tokens.generated.css` |
| `packages/alo-design-system/styles/tokens.generated.css` | Generated `:root` / `.dark` custom properties, Tailwind v4 `@theme inline`, and `@utility type-*` classes |
| `packages/alo-design-system/styles/index.css` | Single CSS entry combining Tailwind v4, generated tokens, `@custom-variant dark`, `:focus-visible`, scrollbars, and `prefers-reduced-motion` |
| `packages/alo-design-system/styles/alo-tokens.css` | Standalone CSS variable sheet for non-Tailwind / non-React projects |
| `packages/alo-design-system/styles/alo-tailwind-v4.css` | Tailwind v4 brand-alias bridge |

See `docs/brand/ALO_LABS_BRAND_GUIDELINES.md` for full color contrast math, typography hierarchy, asset governance, and rollout status across repositories.
