// Generates styles/tokens.generated.css from tokens/tokens.json.
// No dependencies. Run: node packages/alo-design-system/scripts/build-tokens.mjs
// tests/designSystem.test.ts calls buildTokensCss() and fails if the committed CSS is stale.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const pkgRoot = resolve(here, '..');
export const tokensPath = resolve(pkgRoot, 'tokens/tokens.json');
export const outputPath = resolve(pkgRoot, 'styles/tokens.generated.css');

const px = (n) => (n === 0 ? '0' : `${n}px`);

export function buildTokensCss(t) {
  const lines = [];
  lines.push('/* GENERATED FILE. Do not edit. Source: packages/alo-design-system/tokens/tokens.json */');
  lines.push('/* Regenerate: node packages/alo-design-system/scripts/build-tokens.mjs */');
  lines.push('');
  const themeBlock = (selector, theme, scheme) => {
    lines.push(`${selector} {`);
    lines.push(`  color-scheme: ${scheme};`);
    for (const [name, value] of Object.entries(theme)) {
      lines.push(`  --alo-${name}: ${value};`);
    }
    lines.push('}');
    lines.push('');
  };
  themeBlock(':root', t.themes.light, 'light');
  themeBlock('.dark', t.themes.dark, 'dark');

  // Tailwind v4 bridge: utilities (bg-surface, text-foreground, border-line, ...) read these.
  // Values reference the runtime CSS variables, so switching .dark on <html> changes every utility.
  lines.push('@theme inline {');
  for (const name of Object.keys(t.themes.light)) {
    if (name === 'shadow') continue;
    lines.push(`  --color-${name}: var(--alo-${name});`);
  }
  lines.push(`  --font-display: ${t.fonts.display};`);
  lines.push(`  --font-sans: ${t.fonts.sans};`);
  lines.push(`  --font-mono: ${t.fonts.mono};`);
  for (const [k, v] of Object.entries(t.radius)) {
    lines.push(`  --radius-${k}: ${px(v)};`);
  }
  for (const [k, v] of Object.entries(t.elevation)) {
    lines.push(`  --shadow-elevation-${k}: ${v};`);
  }
  lines.push(`  --ease-alo: ${t.motion.easing};`);
  lines.push(`  --duration-alo-fast: ${t.motion.fast};`);
  lines.push(`  --duration-alo-base: ${t.motion.base};`);
  lines.push('}');
  lines.push('');
  // Type scale as utilities: type-h1, type-body, type-label, ... Each role is one class.
  for (const [role, r] of Object.entries(t.typeScale)) {
    lines.push(`@utility type-${role} {`);
    lines.push(`  font-family: var(--font-${r.family});`);
    lines.push(`  font-size: ${px(r.size)};`);
    lines.push(`  line-height: ${px(r.line)};`);
    lines.push(`  letter-spacing: ${r.tracking}em;`);
    lines.push(`  font-weight: ${r.weight};`);
    if (r.uppercase) lines.push('  text-transform: uppercase;');
    if (r.family === 'mono') lines.push('  font-variant-numeric: tabular-nums;');
    lines.push('}');
    lines.push('');
  }
  return lines.join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const tokens = JSON.parse(readFileSync(tokensPath, 'utf8'));
  writeFileSync(outputPath, buildTokensCss(tokens));
  console.log(`wrote ${outputPath}`);
}
