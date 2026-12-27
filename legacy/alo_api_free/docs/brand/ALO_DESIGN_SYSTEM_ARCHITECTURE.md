# ALO Design System Architecture

Status: IMPLEMENTED for the in-repo package and the ALO AI Gateway application. The package is consumed by source import. It is not published to npm.

## 1. Layout

```
packages/alo-design-system/
  tokens/tokens.json            Source of truth: brand, light/dark themes, fonts, type scale, space, radius, elevation, grid, touch, motion
  scripts/build-tokens.mjs      Generates styles/tokens.generated.css (no dependencies). Exports buildTokensCss().
  styles/tokens.generated.css   GENERATED. Light and dark variables, Tailwind @theme bridge, type-* utilities
  styles/index.css              Stylesheet entry: Tailwind, generated tokens, dark variant, base rules, focus ring, scrollbars, reduced motion
  components/                   Button, Panel, StatusBadge, Alert, TextField, EmptyState/ErrorState/Skeleton, ErrorBoundary, cx
  layouts/                      AppShell (sidebar, top bar, main), Grid/Col (4/8/12 columns), PageHeader
  icons/products.ts             Product identity registry
  index.ts                      Public exports
  documentation/README.md       Rules for product teams
  templates/README.md           Placeholder. No page templates yet (MISSING)
  examples/README.md            Placeholder. No gallery yet (MISSING)
```

Light and dark are both emitted from one JSON source, so they cannot drift apart. `themes/` is not a separate folder for that reason.

## 2. Token pipeline

1. Edit `tokens/tokens.json`.
2. Run `node packages/alo-design-system/scripts/build-tokens.mjs`.
3. Commit the JSON and the generated CSS together.
4. `tests/designSystem.test.ts` fails if the generated CSS is stale, if any contrast pair falls below its threshold, or if a raw palette hue appears in the code.

Tailwind utilities read the tokens through `@theme inline`. The values reference runtime variables, so toggling the `dark` class on `<html>` switches every utility. Components never branch on the theme.

## 3. Use in the application

- `src/index.css` is a single import of `packages/alo-design-system/styles/index.css`. It holds no theme of its own.
- `index.html` loads Inter, Space Grotesk, and JetBrains Mono. DM Sans and Plus Jakarta Sans were removed.
- `src/App.tsx` imports `AppShell`, `Button`, `ErrorBoundary`, `ErrorState`, and `Skeleton`. Each view renders inside an `ErrorBoundary` keyed by section, so a failing view does not blank the app.
- The 16 migrated view and component files under `src/components/` use semantic token classes. They do not import components yet (see Migration Report, section 7).

## 4. Why not a workspace package

The repository is a single application. Adding npm workspaces would change the lockfile, install layout, and Docker build, with no second consumer yet. The package boundary is kept clean so it can be moved into a workspace or published later.

## 5. Dependencies

No new dependencies were added. The package uses `lucide-react`, Tailwind v4, and React, which the app already has. Dev-only: none.

## 6. Development CSP and host allowlist

- Production CSP is strict: `script-src 'self'`, `connect-src 'self'`. `tests/webSecurity.test.ts` asserts this with `NODE_ENV=production`.
- Development adds `'unsafe-inline'` to `script-src` and `ws: wss:` to `connect-src`, because Vite's React preamble and HMR need them. A test asserts this relaxation applies only outside production.
- Without the dev relaxation the dev app rendered a blank page, because the production CSP blocked the Vite preamble and HMR websocket.
- `vite.config.ts` allows `.e2b.app`, `localhost`, and `127.0.0.1`, so the sandbox preview is not rejected with HTTP 403.

## 7. Known limits

- No Storybook. Visual evidence comes from browser captures of the real app (`docs/brand/screenshots/`).
- Only the shell, error handling, and error state use components from the package. The views still use their own buttons, cards, and tables.
- Templates and gallery examples are placeholders and are reported as MISSING.
