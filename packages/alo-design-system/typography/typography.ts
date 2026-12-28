/**
 * ALO Labs Typography System
 *
 * Font strategy:
 * - Recommended ecosystem spec: Inter (primary), Space Grotesk (display), JetBrains Mono (mono)
 * - Active ALO AI Gateway loaded stack (preserved for zero regression & stronger character):
 *   Plus Jakarta Sans (display), DM Sans (primary body), JetBrains Mono (code & tabular data)
 *
 * Projects adopting @alolabs/design-system can override --alo-font-sans and
 * --alo-font-display in their root stylesheet without altering component code.
 */

export const ALO_FONT_FAMILIES = {
  // Active runtime stack honoring existing loaded webfonts in ALO AI Gateway
  display: '"Plus Jakarta Sans", "Space Grotesk", system-ui, -apple-system, sans-serif',
  sans: '"DM Sans", "Inter", system-ui, -apple-system, sans-serif',
  mono: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
  // Ecosystem reference aliases for downstream products using Inter / Space Grotesk
  referenceDisplay: '"Space Grotesk", "Plus Jakarta Sans", system-ui, sans-serif',
  referenceSans: '"Inter", "DM Sans", system-ui, sans-serif',
} as const;

export const ALO_TYPE_SCALE = {
  display: { size: 'clamp(1.875rem, 3vw, 2.5rem)', lineHeight: '1.15', weight: 600, letterSpacing: '-0.025em' },
  h1: { size: '1.75rem', lineHeight: '1.2', weight: 600, letterSpacing: '-0.02em' },
  h2: { size: '1.25rem', lineHeight: '1.3', weight: 600, letterSpacing: '-0.015em' },
  h3: { size: '1rem', lineHeight: '1.4', weight: 600, letterSpacing: '-0.01em' },
  h4: { size: '0.875rem', lineHeight: '1.4', weight: 600, letterSpacing: '0em' },
  bodyLg: { size: '1rem', lineHeight: '1.6', weight: 400, letterSpacing: '0em' },
  body: { size: '0.875rem', lineHeight: '1.55', weight: 400, letterSpacing: '0em' },
  bodySm: { size: '0.8125rem', lineHeight: '1.5', weight: 400, letterSpacing: '0em' },
  caption: { size: '0.75rem', lineHeight: '1.4', weight: 500, letterSpacing: '0.01em' },
  micro: { size: '0.6875rem', lineHeight: '1.35', weight: 500, letterSpacing: '0.02em' },
  code: { size: '0.75rem', lineHeight: '1.5', weight: 400, letterSpacing: '0em' },
} as const;

export const ALO_FONT_WEIGHTS = {
  regular: 400,
  medium: 500,
  semibold: 600,
  bold: 700,
} as const;
