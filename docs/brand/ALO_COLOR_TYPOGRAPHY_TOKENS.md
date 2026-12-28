# ALO Color & Typography Tokens

## 1. Official Brand & Semantic Color Tokens

| Semantic Token | CSS Variable | Light Theme | Dark Theme |
|---|---|---|---|
| Primary | `--alo-primary` | `#1454B8` | `#3B82F6` |
| Primary Hover | `--alo-primary-hover` | `#0F459A` | `#2563EB` |
| Secondary | `--alo-secondary` | `#101D50` | `#17213F` |
| Accent (Brand) | `--alo-accent` | `#F4510B` | `#F4510B` |
| Accent (AA Text/CTA) | `--alo-accent-accessible` | `#C23E06` | `#FB923C` |
| Background Canvas | `--alo-bg` | `#F6F8FC` | `#0B1020` |
| Surface | `--alo-surface` | `#FFFFFF` | `#111830` |
| Elevated Surface | `--alo-surface-elevated` | `#FFFFFF` | `#17213F` |
| Primary Text | `--alo-text` | `#101D50` | `#F1F5F9` |
| Body Text | `--alo-text-body` | `#283556` | `#CBD5E1` |
| Muted Text | `--alo-text-muted` | `#526074` | `#94A3B8` |
| Border | `--alo-border` | `#E2E8F0` | `#23304F` |
| Border Strong | `--alo-border-strong` | `#CBD5E1` | `#33446D` |
| Success | `--alo-success` | `#15803D` | `#4ADE80` |
| Warning | `--alo-warning` | `#B45309` | `#FBBF24` |
| Error | `--alo-error` | `#B91C1C` | `#F87171` |
| Information | `--alo-info` | `#1454B8` | `#60A5FA` |
| Focus Ring | `--alo-focus` | `#1454B8` | `#60A5FA` |

## 2. WCAG 2.2 AA Contrast Audit

| Pairing | Ratio | Result | Usage Rule |
|---|---|---|---|
| `#FFFFFF` on `#101D50` (ALO Navy) | `15.9:1` | AAA | Primary dark buttons & brand emblem |
| `#FFFFFF` on `#1454B8` (ALO Blue) | `7.15:1` | AAA | Primary buttons, links, active states |
| `#FFFFFF` on `#C23E06` (Accessible Orange) | `5.09:1` | AA | Small CTA buttons (`AloButton variant="accent"`) |
| `#101D50` on `#F4510B` (ALO Orange) | `4.50:1` | AA | Dark-text badges/highlights on orange |
| `#FFFFFF` on `#F4510B` (ALO Orange) | `3.54:1` | AA Large/UI | Reserve raw `#F4510B` for icons, emblem dot, chart bars, and borders — not small body text |
| `#526074` on `#F6F8FC` (Light Canvas) | `5.95:1` | AA | Preferred accessible muted text on light canvas |
| `#94A3B8` on `#0B1020` (Dark Canvas) | `7.26:1` | AAA | Muted metadata & labels on dark canvas |
| `#FB923C` on `#0B1020` (Dark Canvas) | `8.10:1` | AAA | Accessible orange accent text on dark backgrounds |

## 3. Typography System

To respect existing loaded webfonts and zero-regression performance in ALO AI Gateway while keeping the ecosystem specification extensible:

- **Display (`--alo-font-display`):** `Plus Jakarta Sans` active (falls back to `Space Grotesk`, `system-ui`)
- **Primary Body (`--alo-font-sans`):** `DM Sans` active (falls back to `Inter`, `system-ui`)
- **Monospace (`--alo-font-mono`):** `JetBrains Mono` (with `font-variant-numeric: tabular-nums` on all numeric/KPI/table values)

Downstream projects standardized on `Inter` + `Space Grotesk` can override `--alo-font-sans` and `--alo-font-display` at `:root` with no component changes.

| Token | Size | Line Height | Weight | Tracking |
|---|---|---|---|---|
| `display` | `clamp(1.875rem, 3vw, 2.5rem)` | `1.15` | `600` | `-0.025em` |
| `h1` | `1.75rem` | `1.2` | `600` | `-0.02em` |
| `h2` | `1.25rem` | `1.3` | `600` | `-0.015em` |
| `h3` | `1rem` | `1.4` | `600` | `-0.01em` |
| `body` | `0.875rem` | `1.55` | `400` | `0em` |
| `bodySm` | `0.8125rem` | `1.5` | `400` | `0em` |
| `caption` | `0.75rem` | `1.4` | `500` | `0.01em` |
| `micro` | `0.6875rem` | `1.35` | `500` | `0.02em` |
| `code` | `0.75rem` | `1.5` | `400` | `0em` |

## 4. 8px Spacing Scale & Responsive Grid

- **Base unit:** `8px` (`4px` micro half-step)
- **Desktop (`>=1024px`):** 12-column grid, `24px` gap, `32px` page margin, `248px` fixed sidebar, `1320px` dashboard container
- **Tablet (`768px–1023px`):** 8-column grid, `24px` gap, `24px` page margin, slide-over drawer navigation
- **Mobile (`<768px`):** 4-column grid, `16px` gap, `16px` page margin, `>=44px` comfortable touch targets on primary actions
- **Nested Radius Math:** `12px` card / `8px` control / `6px` inner tab (`r_inner ≈ r_outer - padding`)
