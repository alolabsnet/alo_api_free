# ALO Design System — Architecture

**Package:** `@alolabs/design-system` (`packages/alo-design-system/`)  
**Status:** IMPLEMENTED in workspace (`ALO AI Gateway` integrated via `@alolabs/design-system` path alias)

## 1. Directory Structure

```text
packages/alo-design-system/
├── package.json                      # Standalone workspace-ready manifest
├── index.ts                          # Barrel exports
├── tokens/
│   ├── colors.ts                     # Brand + light/dark semantic color tokens
│   ├── spacing.ts                    # 8px base scale, 12/8/4 grid, container widths
│   └── radius.ts                     # Radius, elevation, and <=200ms motion tokens
├── themes/
│   └── themes.ts                     # Light & dark theme definitions + CSS var serializer
├── typography/
│   └── typography.ts                 # Type scale, weights, active stack + ecosystem aliases
├── styles/
│   ├── alo-tokens.css                # Framework-agnostic CSS custom properties
│   └── alo-tailwind-v4.css           # Tailwind v4 @theme bridge
├── icons/
│   └── AloLogo.tsx                   # AloMark + AloLogoLockup React components
├── products/
│   └── registry.ts                   # 15-product ecosystem visual identity registry
├── components/
│   ├── Button.tsx                    # AloButton (6 variants, 3 sizes, loading state)
│   ├── Input.tsx                     # AloFormField, AloInput, AloTextarea, AloSelect
│   ├── Card.tsx                      # AloCard, AloMetricCard, AloSectionHeader
│   ├── DataTable.tsx                 # AloDataTable responsive high-density grid
│   ├── Feedback.tsx                  # AloAlert, AloStatusLabel, AloSkeleton, AloEmptyState, AloErrorState
│   ├── Modal.tsx                     # AloModal (Escape dismiss, backdrop click, ARIA)
│   ├── Tabs.tsx                      # AloTabs (segmented/underline) + AloDropdown
│   └── index.ts
├── layouts/
│   ├── Grid.tsx                      # AloContainer + AloGrid (12/8/4 columns)
│   └── DashboardShell.tsx            # Fixed 248px desktop sidebar + mobile drawer + 56px top bar
├── templates/
│   └── DashboardTemplate.tsx         # Reference dashboard page composition
├── assets/
│   ├── alo-mark.svg                  # Provisional geometric icon mark
│   ├── alo-logo-light.svg            # Light horizontal lockup
│   ├── alo-logo-dark.svg             # Dark horizontal lockup
│   └── favicon.svg                   # Browser favicon
├── examples/
│   └── usage.tsx                     # Minimal React integration example
└── documentation/
    └── README.md                     # Quick-start adoption guide
```

## 2. Zero-Duplication & Multi-Framework Strategy

- **No extra runtime dependencies** were added to the host project.
- **TypeScript + Vite alias:** `@alolabs/design-system` resolves directly to `./packages/alo-design-system/index.ts` in both `tsconfig.json` and `vite.config.ts`.
- **Non-React / Other Frameworks Adapter:** Vue, Svelte, Angular, Next.js App Router, or plain HTML projects import `packages/alo-design-system/styles/alo-tokens.css` directly and toggle `.dark` or `data-theme="dark"` on `<html>`.
- **Tailwind v4 Bridge:** Import `alo-tailwind-v4.css` after `@import "tailwindcss";` and `@custom-variant dark (&:where(.dark, .dark *));`.
- **Single-Elevation Discipline:** Components use crisp 1px hairline borders rather than nested drop shadows or cards-within-cards.
