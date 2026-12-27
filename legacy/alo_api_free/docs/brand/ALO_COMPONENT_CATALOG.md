# ALO Component Catalog

Location: `packages/alo-design-system/components/`, `layouts/`, `icons/`.

Status meanings: IMPLEMENTED = in use in the app and covered by a test. PARTIAL = implemented but not yet used in the app, or covered only by static contract tests.

| Component | Import | Props | Accessibility | App usage | Status |
|---|---|---|---|---|---|
| `Button` | `components/Button` | `variant`: primary, secondary, accent, outline, ghost, danger. `size`: sm, md | Native button, `type="button"` default, focus ring, 44 px touch target below 640 px | Top bar action in `App.tsx` | IMPLEMENTED (app); static contract test |
| `Panel` | `components/Card` | `title`, `description`, `actions`, `elevation` 0–3, `padded` | Titled panel is a labelled `section` | Not yet used. Views keep their own cards. | PARTIAL |
| `StatusBadge` | `components/StatusBadge` | `tone`: success, warning, error, info, neutral | Icon (aria-hidden) plus text label | Not yet used | PARTIAL |
| `Alert` | `components/Alert` | `tone`, `title` | `role="alert"` for error and warning, `role="status"` otherwise | Not yet used | PARTIAL |
| `TextField` | `components/Field` | `label` (required), `hint`, `error` | Visible label linked by `htmlFor`; `aria-describedby`; `aria-invalid` | Not yet used | PARTIAL |
| `EmptyState` | `components/States` | `title`, `description`, `action` | Plain text; action is caller-supplied | Not yet used | PARTIAL |
| `ErrorState` | `components/States` | `title`, `message`, `onRetry` | `role="alert"`; "Try again" only when `onRetry` is given | Backend-unreachable state in `App.tsx`; view failure in `ErrorBoundary` | IMPLEMENTED (app) |
| `Skeleton` | `components/States` | `rows`, `label` | `role="status"`, `aria-busy`, screen-reader label | Loading state in `App.tsx` | IMPLEMENTED (app) |
| `ErrorBoundary` | `components/ErrorBoundary` | `region` | Class boundary; shows `ErrorState`; detail goes to the console only | Wraps every section in `App.tsx`, keyed by section | IMPLEMENTED (app) |
| `AppShell` | `layouts/AppShell` | `brandKicker`, `brandName`, `groups`, `activeId`, `onNavigate`, `mobileNavOpen`, `setMobileNavOpen`, `topbarTitle`, `topbarAction`, `footer` | Labelled "Primary" sidebar; `aria-current` on the active item; drawer with labelled close, backdrop button, Escape to close; `aria-expanded` on the menu toggle | `App.tsx` | IMPLEMENTED (app) |
| `Grid` / `Col` | `layouts/Grid` | `Col base` (1–4), `md` (1–8), `lg` (1–12) | Layout only | Not yet used | PARTIAL |
| `PageHeader` | `layouts/PageHeader` | `title`, `description`, `breadcrumbs`, `actions` | One `h1`; labelled breadcrumb nav; `aria-current` on the last crumb | Not yet used. Views keep their own headers. | PARTIAL |
| `cx` | `components/cx` | Class joiner | n/a | Used by all components | IMPLEMENTED |
| `PRODUCTS` | `icons/products` | Product id, name, tagline, icon, tone, `inWorkspace` | Icon decorative; name is text | Not yet used in UI | PARTIAL |

## Missing components (MISSING)

- Tabs, dropdown menu, modal dialog, toast, sortable data table, command palette. Views implement these ad hoc. A shared version needs focus trapping and Escape handling before views move to it.
- Page templates (`templates/`) and gallery examples (`examples/`). Both directories hold a README only.

## Migration of views

Token migration covers all 16 affected view and component files (see `ALO_DESIGN_MIGRATION_REPORT.md`). Component migration covers the shell, the error state, the loading state, and the error boundary. The rest still use the view's own buttons, cards, and tables.
