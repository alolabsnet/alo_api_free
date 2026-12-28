/**
 * ALO Labs Official Brand & Semantic Color Tokens
 *
 * Brand reference:
 * - ALO Orange (#F4510B): innovation, energy, action
 * - ALO Blue (#1454B8): intelligence, technology, trust
 * - ALO Navy (#101D50): engineering, stability, professionalism
 * - White (#FFFFFF): clarity, visual balance
 *
 * WCAG 2.2 AA contrast verification:
 * - #FFFFFF on #1454B8 (ALO Blue): 7.15:1 (AAA)
 * - #FFFFFF on #101D50 (ALO Navy): 15.9:1 (AAA)
 * - #FFFFFF on #C23E06 (Accessible Accent Text/CTA): 5.09:1 (AA)
 * - #101D50 on #F4510B (ALO Orange): 4.50:1 (AA)
 * - #FFFFFF on #F4510B (ALO Orange): 3.54:1 (AA large/UI icons only — avoid small body text)
 * - #526074 on #F6F8FC (Light canvas muted text): 5.95:1 (AA)
 * - #94A3B8 on #0B1020 (Dark canvas muted text): 7.26:1 (AAA)
 */

export const ALO_BRAND_PALETTE = {
  orange: {
    DEFAULT: '#F4510B',
    hover: '#DC4607',
    accessible: '#C23E06', // 5.09:1 with white text for small buttons/links
    lightText: '#FB923C', // 8.1:1 on #0B1020
    subtleLight: '#FFF3ED',
    subtleDark: 'rgba(244, 81, 11, 0.14)',
    borderLight: '#FCD5C3',
    borderDark: 'rgba(244, 81, 11, 0.35)',
  },
  blue: {
    DEFAULT: '#1454B8',
    hover: '#0F459A',
    pressed: '#0C387E',
    darkInteractive: '#3B82F6',
    lightText: '#60A5FA', // 6.8:1 on #0B1020
    subtleLight: '#EEF4FD',
    subtleDark: 'rgba(20, 84, 184, 0.20)',
    borderLight: '#C6DAF7',
    borderDark: 'rgba(59, 130, 246, 0.35)',
  },
  navy: {
    DEFAULT: '#101D50',
    deep: '#0B1020',
    surface: '#111830',
    elevated: '#17213F',
    border: '#243254',
    muted: '#1E2A4A',
  },
  neutral: {
    white: '#FFFFFF',
    bgLight: '#F6F8FC',
    bgLightElevated: '#FFFFFF',
    bgLightMuted: '#EDF1F8',
    borderLight: '#E2E8F0',
    borderStrongLight: '#CBD5E1',
    textLight: '#101D50',
    textBodyLight: '#283556',
    mutedLight: '#64748B',
    mutedAccessibleLight: '#526074', // >5.9:1 on #F6F8FC
    bgDark: '#0B1020',
    surfaceDark: '#111830',
    elevatedDark: '#17213F',
    borderDark: '#23304F',
    borderStrongDark: '#33446D',
    textDark: '#F1F5F9',
    textBodyDark: '#CBD5E1',
    mutedDark: '#94A3B8',
  },
} as const;

export interface SemanticColorTokens {
  primary: string;
  primaryHover: string;
  primaryForeground: string;
  secondary: string;
  secondaryForeground: string;
  accent: string;
  accentAccessible: string;
  accentForeground: string;
  background: string;
  surface: string;
  elevatedSurface: string;
  text: string;
  textBody: string;
  mutedText: string;
  border: string;
  borderStrong: string;
  success: string;
  successSurface: string;
  successBorder: string;
  warning: string;
  warningSurface: string;
  warningBorder: string;
  error: string;
  errorSurface: string;
  errorBorder: string;
  info: string;
  infoSurface: string;
  infoBorder: string;
  focus: string;
}

export const ALO_SEMANTIC_LIGHT: SemanticColorTokens = {
  primary: '#1454B8',
  primaryHover: '#0F459A',
  primaryForeground: '#FFFFFF',
  secondary: '#101D50',
  secondaryForeground: '#FFFFFF',
  accent: '#F4510B',
  accentAccessible: '#C23E06',
  accentForeground: '#FFFFFF',
  background: '#F6F8FC',
  surface: '#FFFFFF',
  elevatedSurface: '#FFFFFF',
  text: '#101D50',
  textBody: '#283556',
  mutedText: '#526074',
  border: '#E2E8F0',
  borderStrong: '#CBD5E1',
  success: '#15803D',
  successSurface: '#F0FDF4',
  successBorder: '#BBF7D0',
  warning: '#B45309',
  warningSurface: '#FFFBEB',
  warningBorder: '#FDE68A',
  error: '#B91C1C',
  errorSurface: '#FEF2F2',
  errorBorder: '#FECACA',
  info: '#1454B8',
  infoSurface: '#EEF4FD',
  infoBorder: '#C6DAF7',
  focus: '#1454B8',
};

export const ALO_SEMANTIC_DARK: SemanticColorTokens = {
  primary: '#3B82F6',
  primaryHover: '#2563EB',
  primaryForeground: '#FFFFFF',
  secondary: '#17213F',
  secondaryForeground: '#F1F5F9',
  accent: '#F4510B',
  accentAccessible: '#FB923C',
  accentForeground: '#FFFFFF',
  background: '#0B1020',
  surface: '#111830',
  elevatedSurface: '#17213F',
  text: '#F1F5F9',
  textBody: '#CBD5E1',
  mutedText: '#94A3B8',
  border: '#23304F',
  borderStrong: '#33446D',
  success: '#4ADE80',
  successSurface: 'rgba(22, 163, 74, 0.14)',
  successBorder: 'rgba(74, 222, 128, 0.30)',
  warning: '#FBBF24',
  warningSurface: 'rgba(217, 119, 6, 0.14)',
  warningBorder: 'rgba(251, 191, 36, 0.30)',
  error: '#F87171',
  errorSurface: 'rgba(220, 38, 38, 0.14)',
  errorBorder: 'rgba(248, 113, 113, 0.30)',
  info: '#60A5FA',
  infoSurface: 'rgba(20, 84, 184, 0.22)',
  infoBorder: 'rgba(96, 165, 250, 0.35)',
  focus: '#60A5FA',
};
