# ALO Labs Brand Guidelines

Status: PARTIAL. Colors, type, components, and the AI Gateway application are IMPLEMENTED and tested. The official logo is BLOCKED. Other ALO products are BLOCKED or MISSING (see `ALO_PRODUCT_DESIGN_MATRIX.md`).

Tagline: **Intelligence. Engineered.** · Site: https://alolabs.net · API domain: api.alolabs.net

## 1. Brand colors

| Role | Color | Use |
|---|---|---|
| ALO Orange | `#F4510B` | Accent fills and highlights. Never body text on white (3.48:1). Text uses the derived `#B83A06` (5.76:1). |
| ALO Blue | `#1454B8` | Primary actions, links, focus. White label on it: 7.02:1. |
| ALO Navy | `#101D50` | Headings and body text in the light theme (15.99:1 on white). |
| White | `#FFFFFF` | Surfaces and text on blue. |
| Background light | `#F6F8FC` | Page canvas (light). |
| Background dark | `#0B1020` | Page canvas (dark). |
| Border | `#E2E8F0` | Decorative dividers only (1.23:1 on white). Controls use `#7A879C` (3.64:1). |
| Muted text | `#64748B` | Kept as the brand reference. Text uses `#5E6E85` because `#64748B` is 4.48:1 on the light canvas, which fails AA. |

Each directive value is in `packages/alo-design-system/tokens/tokens.json` under `brand.directiveColors`. The test suite asserts them. Where a directive value fails WCAG AA for a use, a derived token is used and the reason is recorded in `tokens.json` under `brand.derivedNotes`.

## 2. Logo: BLOCKED

- No logo file exists in the repository. `public/assets/aistudio/*` are text pastes.
- Figma is connected, but folder listing returns "Invalid scope" and no file key was supplied. The connected tools need a file URL.
- The public site https://alolabs.net was read. Its page references brand assets under `/brand/`, but the sandbox cannot download them. Image search returned unrelated companies (`alo-labs.com`, `aloelabs.com`, a directory profile), which were rejected and not used.
- Required from the owner: the official SVG (primary horizontal, icon-only, light and dark variants), or a Figma file key the connection can read.
- Until then the app uses a text wordmark: "ALO Labs" over "ALO AI Gateway". No logo was recreated or traced.

## 3. Voice

Plain, specific, operational. Name the state ("Not probed", "Unconfigured") rather than hide it. Sentence case for labels. No marketing claims inside product UI.

## 4. Visual rules

- Semantic tokens only (see `ALO_COLOR_TYPOGRAPHY_TOKENS.md`). No raw palette hues for brand or status anywhere in `src/` or the package. A test enforces this.
- Status is never color-only: every status has an icon and a text label (`StatusBadge`, `Alert`).
- Radius 4 / 6 / 8 / 12 px; flat surfaces with a 1 px border; shadows only for elevation tokens.
- Motion 120 and 200 ms. Removed under `prefers-reduced-motion`.
- No gradients.

## 5. Accessibility (WCAG 2.2 AA)

- IMPLEMENTED and tested: text contrast at least 4.5:1 and UI boundaries and focus at least 3:1 in both themes; visible focus ring; 32 px desktop and 44 px touch targets; reduced motion; labelled form fields with `aria-invalid` and linked hint and error text; `role="alert"` for errors and warnings.
- NOT TESTED: screen-reader behavior with real assistive technology, a full keyboard-only walkthrough of every view, and color-blindness simulation.

## 6. Product identity

Products inherit the parent system and differ only in label, icon, and tag tone (`packages/alo-design-system/icons/products.ts`). Products do not get their own palette, font, or radius.

See also: `ALO_DESIGN_SYSTEM_ARCHITECTURE.md`, `ALO_COMPONENT_CATALOG.md`.
