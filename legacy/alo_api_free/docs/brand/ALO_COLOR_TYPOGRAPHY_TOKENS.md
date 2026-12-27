# ALO Color, Typography, and Spacing Tokens

Source: `packages/alo-design-system/tokens/tokens.json`. Generated CSS: `packages/alo-design-system/styles/tokens.generated.css`.
Status: IMPLEMENTED. Enforced by `tests/designSystem.test.ts`, which computes WCAG contrast from the JSON values.

## 1. Brand palette

| Token | Hex | Contrast (verified) |
|---|---|---|
| ALO Orange | `#F4510B` | 3.48:1 with white, so white text on it fails AA. Navy text on it: 4.59:1 (used). |
| ALO Orange text (derived) | `#B83A06` | 5.76:1 on white, 5.42:1 on canvas |
| ALO Blue | `#1454B8` | 7.02:1 with white; 6.61:1 as text on the light canvas |
| ALO Navy | `#101D50` | 15.99:1 on white |
| Muted (derived) | `#5E6E85` | 5.19:1 on white, 4.88:1 on canvas |
| Directive muted | `#64748B` | 4.48:1 on canvas, fails AA for text. Kept only as the brand reference. |
| Directive border | `#E2E8F0` | 1.23:1 on white. Decorative divider only. |

## 2. Semantic tokens

Each text pair meets 4.5:1 on the surface it sits on. Each boundary and focus indicator meets 3:1. The test checks these pairs.

| Token | Light | Dark | Use |
|---|---|---|---|
| canvas | `#F6F8FC` | `#0B1020` | Page background |
| surface | `#FFFFFF` | `#121A33` | Panels, header, sidebar |
| surface-elevated | `#FFFFFF` | `#1A2446` | Dialogs, popovers |
| surface-subtle | `#EEF2F8` | `#0F1730` | Hover, skeletons, inactive chips |
| field | `#FFFFFF` | `#0B1020` | Input backgrounds |
| foreground | `#101D50` | `#E8EDF7` | Text |
| muted | `#5E6E85` | `#9AA8C2` | Secondary text |
| on-primary | `#FFFFFF` | `#FFFFFF` | Label on blue fills (7.02:1) |
| on-accent | `#101D50` | `#0B1020` | Label on orange fills (4.59:1 light, 6.63:1 dark) |
| line | `#E2E8F0` | `#243056` | Dividers and card borders |
| line-strong | `#7A879C` | `#5C6B92` | Input and control boundaries (3.64:1 light, 3.25:1 dark on surface) |
| primary / primary-hover | `#1454B8` / `#0F4497` | same | Primary fill |
| primary-soft | `#EEF4FC` | `#13203F` | Selected navigation, soft tint |
| brand | `#1454B8` | `#7FA8F5` | Brand-colored text and icons (dark is lighter for legibility) |
| secondary / secondary-hover | `#101D50` / `#1A2B6E` | `#1A2446` / `#243056` | Secondary buttons |
| accent / accent-hover | `#F4510B` / `#D94408` | `#FF6A2E` / `#FF7A3D` | Orange fills |
| accent-text | `#B83A06` | `#FF7A3D` | Orange text |
| success / success-soft | `#047857` / `#ECFDF5` | `#34D399` / `#0F2A22` | Success status |
| warning / warning-soft | `#92400E` / `#FFFBEB` | `#FBBF24` / `#2B2110` | Warning status |
| error / error-soft | `#B91C1C` / `#FEF2F2` | `#F87171` / `#2E1516` | Error status |
| info / info-soft | `#1454B8` / `#EEF4FC` | `#7FA8F5` / `#13203F` | Information status |
| focus | `#1454B8` | `#7FA8F5` | Focus ring |

Status is shown by color plus an icon and a text label. Color alone never carries it.

Filled primary buttons: the WCAG 1.4.11 requirement applies to the white label (4.5:1), so the fill itself is not required to reach 3:1. The test documents this.

## 3. Typography

Families: **Space Grotesk** (display and headings), **Inter** (interface and body), **JetBrains Mono** (technical text). Loaded from Google Fonts.

| Role | Class | Family | Size / line | Weight |
|---|---|---|---|---|
| Display | `type-display` | Space Grotesk | 32 / 40 | 600 |
| H1 | `type-h1` | Space Grotesk | 24 / 32 | 600 |
| H2 | `type-h2` | Space Grotesk | 20 / 28 | 600 |
| H3 | `type-h3` | Space Grotesk | 16 / 24 | 600 |
| Body large | `type-body-lg` | Inter | 16 / 24 | 400 |
| Body | `type-body` | Inter | 14 / 20 | 400 |
| Small | `type-small` | Inter | 13 / 18 | 400 |
| Caption | `type-caption` | Inter | 12 / 16 | 500 |
| Label | `type-label` | Inter | 12 / 16, uppercase | 600 |
| Technical | `type-technical` | JetBrains Mono | 12 / 16 | 500 |

The minimum size is 12 px. The test checks that each `type-*` utility in the generated CSS matches `tokens.json`.

Font loading: the sandbox blocks Google Fonts, so the captures use system fallbacks. Real font rendering on the owner's network is NOT TESTED.

## 4. Spacing, radius, elevation, grid

- **Spacing:** 8 px base. Tailwind's default spacing unit is 4 px, which sits on this scale. Tokens: `space.0`–`space.10` (0, 4, 8, 12, 16, 24, 32, 40, 48, 64, 80 px).
- **Radius:** sm 4, md 6, lg 8, xl 12, full. These match Tailwind v4 defaults.
- **Elevation:** three levels per theme. Dark uses black shadows.
- **Grid:** 4 columns below 768 px, 8 from 768 px, 12 from 1024 px. Gutters 16 / 20 / 24 px. Max width 1320 px. Margins 16 / 24 / 32 px.
- **Touch targets:** 32 px desktop, 44 px below 640 px.
- **Motion:** 120 ms fast, 200 ms base, removed under `prefers-reduced-motion`.

## 5. Known gaps

- No data-visualization palette (sequential or categorical). Charts reuse status and brand tokens. MISSING.
- `info` and `primary` share the same blue on purpose. They differ by meaning.
