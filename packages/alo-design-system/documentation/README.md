# ALO Labs Design System: rules for product teams

Entry point: `packages/alo-design-system/index.ts`. Stylesheet: `styles/index.css`, imported once by `src/index.css`.

1. Use semantic classes: `bg-surface`, `text-foreground`, `text-muted`, `border-line`, `border-line-strong`, `text-brand`, `bg-primary`, `bg-success-soft`, `type-body`, and so on. Do not use raw palette hues for brand or status.
2. Every status shows an icon or a text label as well as color (`StatusBadge`, `Alert`).
3. To change a color, edit `tokens/tokens.json`, then run `node packages/alo-design-system/scripts/build-tokens.mjs`. Never edit `styles/tokens.generated.css` by hand.
4. Run `npm test`. The drift check, the contrast checks, and the off-palette scan fail on any regression.
5. Import components from this package. Do not copy them into a product.

Full documentation: `docs/brand/`.
