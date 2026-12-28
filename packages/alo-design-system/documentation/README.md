# `@alolabs/design-system`

Centralized brand identity, semantic tokens, light/dark themes, typography, brand marks, and accessible React primitives for **ALO Labs** (`https://alolabs.net` / `https://api.alolabs.net`).

## Usage

### 1. Tailwind v4 / React (e.g. ALO AI Gateway)
```css
@import "tailwindcss";
@custom-variant dark (&:where(.dark, .dark *));
@import "../packages/alo-design-system/styles/alo-tokens.css";
@import "../packages/alo-design-system/styles/alo-tailwind-v4.css";
```

### 2. Framework-Agnostic Adapter (Vue, Svelte, Next.js, plain HTML)
Import `styles/alo-tokens.css` directly and toggle `.dark` or `data-theme="dark"` on `<html>`.
All semantic colors (`--alo-primary`, `--alo-accent`, `--alo-bg`, `--alo-surface`, `--alo-text`, `--alo-border`) update automatically.

### 3. Official Brand Artwork Note
SVGs in `assets/` are clean **provisional geometric emblems** constructed strictly from the official ALO Labs colors (`#101D50`, `#1454B8`, `#F4510B`, `#FFFFFF`). Replace them with the official master vector logo SVG when supplied.
