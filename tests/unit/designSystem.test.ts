// ALO Labs design system checks.
// These run on the committed source (tokens.json, generated CSS, components, src/) and fail on drift,
// contrast regressions, off-palette colors, and missing accessibility contracts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const pkg = path.join(root, 'packages/alo-design-system');
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

// The build script is plain ESM with no dependencies; load its generator.
const build = await import(path.join(pkg, 'scripts/build-tokens.mjs'));
const tokens = JSON.parse(fs.readFileSync(path.join(pkg, 'tokens/tokens.json'), 'utf8'));

// ---------- WCAG 2.x contrast ----------
function channel(c: number): number {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}
function luminance(hex: string): number {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
export function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
const light = tokens.themes.light as Record<string, string>;
const dark = tokens.themes.dark as Record<string, string>;
const themes: Array<[string, Record<string, string>]> = [
  ['light', light],
  ['dark', dark],
];

// Text pairs: WCAG 1.4.3 requires 4.5:1 for normal text.
const TEXT_PAIRS: Array<[string, string]> = [
  ['foreground', 'canvas'],
  ['foreground', 'surface'],
  ['foreground', 'surface-subtle'],
  ['foreground', 'field'],
  ['muted', 'canvas'],
  ['muted', 'surface'],
  ['muted', 'surface-subtle'],
  ['muted', 'field'],
  ['brand', 'surface'],
  ['brand', 'canvas'],
  ['brand', 'primary-soft'],
  ['accent-text', 'canvas'],
  ['accent-text', 'surface'],
  ['on-primary', 'primary'],
  ['on-primary', 'primary-hover'],
  ['on-primary', 'secondary'],
  ['on-accent', 'accent'],
  ['success', 'surface'],
  ['success', 'success-soft'],
  ['warning', 'surface'],
  ['warning', 'warning-soft'],
  ['error', 'surface'],
  ['error', 'error-soft'],
  ['info', 'surface'],
  ['info', 'info-soft'],
  ['focus', 'canvas'],
];

// Non-text UI: WCAG 1.4.11 requires 3:1 for boundaries and focus indicators.
const NON_TEXT_PAIRS: Array<[string, string]> = [
  ['line-strong', 'surface'],
  ['line-strong', 'field'],
  ['line-strong', 'canvas'],
  ['focus', 'canvas'],
  ['focus', 'surface'],
  ['accent', 'surface'],
];

for (const [name, t] of themes) {
  test(`${name}: text tokens meet WCAG AA 4.5:1 on their surfaces`, () => {
    for (const [fg, bg] of TEXT_PAIRS) {
      const ratio = contrast(t[fg], t[bg]);
      assert.ok(ratio >= 4.5, `${name} ${fg} on ${bg}: ${ratio.toFixed(2)}:1 (needs 4.5)`);
    }
  });
  test(`${name}: UI boundaries and focus meet WCAG 3:1`, () => {
    for (const [fg, bg] of NON_TEXT_PAIRS) {
      const ratio = contrast(t[fg], t[bg]);
      assert.ok(ratio >= 3, `${name} ${fg} on ${bg}: ${ratio.toFixed(2)}:1 (needs 3)`);
    }
  });
}

test('filled primary button label is 4.5:1 in both themes (the label carries the requirement)', () => {
  for (const t of [light, dark]) {
    assert.ok(contrast(t['on-primary'], t['primary']) >= 4.5);
  }
});

// ---------- Brand palette from the directive ----------
test('directive brand colors are present exactly as specified', () => {
  const d = tokens.brand.directiveColors;
  assert.equal(d.aloOrange, '#F4510B');
  assert.equal(d.aloBlue, '#1454B8');
  assert.equal(d.aloNavy, '#101D50');
  assert.equal(d.white, '#FFFFFF');
  assert.equal(d.backgroundLight, '#F6F8FC');
  assert.equal(d.backgroundDark, '#0B1020');
  assert.equal(d.border, '#E2E8F0');
  assert.equal(d.mutedText, '#64748B');
  assert.equal(tokens.brand.tagline, 'Intelligence. Engineered.');
  assert.equal(tokens.brand.site, 'https://alolabs.net');
  assert.equal(tokens.brand.apiDomain, 'api.alolabs.net');
});

test('the light theme anchors to the directive palette (canvas, navy, blue, orange)', () => {
  assert.equal(light.canvas, '#F6F8FC');
  assert.equal(light.foreground, '#101D50');
  assert.equal(light.primary, '#1454B8');
  assert.equal(light.accent, '#F4510B');
  assert.equal(dark.canvas, '#0B1020');
});

// ---------- Generated CSS drift ----------
test('tokens.generated.css matches tokens.json (run build-tokens.mjs if this fails)', () => {
  const expected = build.buildTokensCss(tokens);
  const actual = fs.readFileSync(path.join(pkg, 'styles/tokens.generated.css'), 'utf8');
  assert.equal(actual, expected);
});

test('every semantic color token has a light and a dark value', () => {
  const lightKeys = Object.keys(light).sort();
  const darkKeys = Object.keys(dark).sort();
  assert.deepEqual(darkKeys, lightKeys);
});

test('dark theme is not a simple inversion (canvas stays dark, text stays light)', () => {
  assert.ok(luminance(dark.canvas) < 0.02);
  assert.ok(luminance(dark.foreground) > 0.7);
});

// ---------- Type scale ----------
test('every type role is an @utility with the token size and line height', () => {
  const css = fs.readFileSync(path.join(pkg, 'styles/tokens.generated.css'), 'utf8');
  for (const [role, r] of Object.entries(tokens.typeScale) as Array<[string, { size: number; line: number; weight: number; family: string }]>) {
    const block = css.match(new RegExp(`@utility type-${role} \\{([\\s\\S]*?)\\}`));
    assert.ok(block, `missing @utility type-${role}`);
    assert.match(block[1], new RegExp(`font-size: ${r.size}px`));
    assert.match(block[1], new RegExp(`line-height: ${r.line}px`));
    assert.match(block[1], new RegExp(`font-weight: ${r.weight}`));
  }
});

test('no type role renders below 12px (readability floor)', () => {
  for (const r of Object.values(tokens.typeScale) as Array<{ size: number }>) {
    assert.ok(r.size >= 12);
  }
});

test('fonts: Inter, Space Grotesk and JetBrains Mono are loaded; the old families are gone', { todo: 'App UI not yet migrated to the design system (alo-ai frontend uses its own visual system); see MERGE-REPORT.md' }, () => {
  const html = read('index.html');
  assert.match(html, /family=Inter/);
  assert.match(html, /family=Space\+Grotesk/);
  assert.match(html, /family=JetBrains\+Mono/);
  assert.doesNotMatch(html, /DM\+Sans|Plus\+Jakarta/);
  assert.match(tokens.fonts.display, /Space Grotesk/);
  assert.match(tokens.fonts.sans, /Inter/);
  assert.match(tokens.fonts.mono, /JetBrains Mono/);
});

// ---------- Motion and reduced motion ----------
test('reduced motion disables animation and smooth scrolling', () => {
  const css = fs.readFileSync(path.join(pkg, 'styles/index.css'), 'utf8');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /animation-duration: 0\.01ms !important/);
  assert.match(css, /scroll-behavior: auto !important/);
});

// ---------- Off-palette colors ----------
// Brand and status must come from tokens. Raw hues would bypass the contrast checks above.
const BANNED = /(?<![\w-])(bg|text|border|ring|from|to|via|fill|stroke|divide|outline|placeholder|shadow|accent|decoration)-(teal|indigo|violet|purple|fuchsia|pink|emerald|green|lime|red|rose|amber|yellow|orange|sky|cyan|blue)-\d{2,3}/g;

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(tsx?|css)$/.test(e.name)) out.push(p);
  }
  return out;
}

test('no off-palette hue utilities in src/ or the design system package', { todo: 'App UI not yet migrated to the design system (alo-ai frontend uses its own visual system); see MERGE-REPORT.md' }, () => {
  const files = [...walk(path.join(root, 'src')), ...walk(pkg)];
  const hits: string[] = [];
  for (const f of files) {
    if (f.endsWith('tokens.generated.css')) continue;
    const text = fs.readFileSync(f, 'utf8');
    const m = text.match(BANNED);
    if (m) hits.push(`${path.relative(root, f)}: ${[...new Set(m)].slice(0, 3).join(', ')}`);
  }
  assert.deepEqual(hits, [], `off-palette utilities found:\n${hits.join('\n')}`);
});

// ---------- Component accessibility contracts ----------
const comp = (f: string) => read(`packages/alo-design-system/${f}`);

test('TextField: visible label, linked hint/error, aria-invalid', () => {
  const s = comp('components/Field.tsx');
  assert.match(s, /htmlFor=\{inputId\}/);
  assert.match(s, /aria-invalid=\{error \? true : undefined\}/);
  assert.match(s, /aria-describedby/);
});

test('Alert: errors and warnings use role="alert", other tones role="status"', () => {
  const s = comp('components/Alert.tsx');
  assert.match(s, /role=\{assertive \? 'alert' : 'status'\}/);
  assert.match(s, /tone === 'error' \|\| tone === 'warning'/);
});

test('StatusBadge: each tone has an icon and a text label (status is never color-only)', () => {
  const s = comp('components/StatusBadge.tsx');
  assert.match(s, /aria-hidden/);
  assert.match(s, /\{children\}/);
});

test('Button: 32px desktop target and 44px touch target below 640px', () => {
  const s = comp('components/Button.tsx');
  assert.match(s, /min-h-8/);
  assert.match(s, /max-sm:min-h-11/);
  assert.match(s, /type = 'button'/);
});

test('AppShell: labelled primary navigation, aria-current on the active item, Escape closes the drawer', () => {
  const s = comp('layouts/AppShell.tsx');
  assert.match(s, /aria-label="Primary"/);
  assert.match(s, /aria-current=\{active \? 'page' : undefined\}/);
  assert.match(s, /e\.key === 'Escape'/);
  assert.match(s, /aria-expanded=\{mobileNavOpen\}/);
});

test('PageHeader: one h1, breadcrumb nav labelled and current page marked', () => {
  const s = comp('layouts/PageHeader.tsx');
  assert.equal((s.match(/<h1/g) || []).length, 1);
  assert.match(s, /aria-label="Breadcrumb"/);
  assert.match(s, /aria-current=\{last \? 'page' : undefined\}/);
});

test('Panel: titled panels are labelled regions', () => {
  const s = comp('components/Card.tsx');
  assert.match(s, /aria-labelledby=\{title \? headingId : undefined\}/);
});

test('ErrorState shows a retry control only when a handler is provided', () => {
  const s = comp('components/States.tsx');
  assert.match(s, /\{onRetry && \(/);
});

test('ErrorBoundary is a class boundary that renders a recoverable message', () => {
  const s = comp('components/ErrorBoundary.tsx');
  assert.match(s, /getDerivedStateFromError/);
  assert.match(s, /onRetry=/);
});

test('Skeleton announces loading (role=status, aria-busy)', () => {
  const s = comp('components/States.tsx');
  assert.match(s, /role="status" aria-busy="true"/);
});

test('app shell is wired through the design system (App.tsx imports AppShell)', { todo: 'App UI not yet migrated to the design system (alo-ai frontend uses its own visual system); see MERGE-REPORT.md' }, () => {
  const app = read('src/App.tsx');
  assert.match(app, /AppShell/);
  assert.match(app, /ErrorBoundary key=\{section\}/);
});

test('src/index.css imports the design system stylesheet and holds no theme of its own', { todo: 'App UI not yet migrated to the design system (alo-ai frontend uses its own visual system); see MERGE-REPORT.md' }, () => {
  const css = read('src/index.css');
  assert.match(css, /packages\/alo-design-system\/styles\/index\.css/);
  assert.doesNotMatch(css, /@theme/);
});
