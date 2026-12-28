import { ALO_SEMANTIC_DARK, ALO_SEMANTIC_LIGHT, type SemanticColorTokens } from '../tokens/colors';
import { ALO_ELEVATION, ALO_RADIUS } from '../tokens/radius';
import { ALO_FONT_FAMILIES } from '../typography/typography';

export type AloThemeMode = 'light' | 'dark';

export interface AloThemeDefinition {
  mode: AloThemeMode;
  colors: SemanticColorTokens;
  elevation: typeof ALO_ELEVATION.light | typeof ALO_ELEVATION.dark;
  radius: typeof ALO_RADIUS;
  fonts: typeof ALO_FONT_FAMILIES;
}

export const ALO_THEMES: Record<AloThemeMode, AloThemeDefinition> = {
  light: {
    mode: 'light',
    colors: ALO_SEMANTIC_LIGHT,
    elevation: ALO_ELEVATION.light,
    radius: ALO_RADIUS,
    fonts: ALO_FONT_FAMILIES,
  },
  dark: {
    mode: 'dark',
    colors: ALO_SEMANTIC_DARK,
    elevation: ALO_ELEVATION.dark,
    radius: ALO_RADIUS,
    fonts: ALO_FONT_FAMILIES,
  },
};

export function themeToCssVars(mode: AloThemeMode): Record<string, string> {
  const c = ALO_THEMES[mode].colors;
  return {
    '--alo-primary': c.primary,
    '--alo-primary-hover': c.primaryHover,
    '--alo-primary-fg': c.primaryForeground,
    '--alo-secondary': c.secondary,
    '--alo-secondary-fg': c.secondaryForeground,
    '--alo-accent': c.accent,
    '--alo-accent-accessible': c.accentAccessible,
    '--alo-accent-fg': c.accentForeground,
    '--alo-bg': c.background,
    '--alo-surface': c.surface,
    '--alo-surface-elevated': c.elevatedSurface,
    '--alo-text': c.text,
    '--alo-text-body': c.textBody,
    '--alo-text-muted': c.mutedText,
    '--alo-border': c.border,
    '--alo-border-strong': c.borderStrong,
    '--alo-success': c.success,
    '--alo-warning': c.warning,
    '--alo-error': c.error,
    '--alo-info': c.info,
    '--alo-focus': c.focus,
  };
}
