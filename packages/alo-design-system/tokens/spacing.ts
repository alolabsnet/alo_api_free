/**
 * ALO Labs 8px Base Spacing Scale & Responsive Grid Standards
 */

export const ALO_SPACING = {
  0: '0px',
  1: '4px',   // half-unit micro spacing
  2: '8px',   // base unit (1x)
  3: '12px',  // 1.5x
  4: '16px',  // 2x — minimum container padding
  5: '20px',  // 2.5x
  6: '24px',  // 3x
  8: '32px',  // 4x
  10: '40px', // 5x — minimum desktop touch target
  11: '44px', // 5.5x — minimum mobile touch target
  12: '48px', // 6x
  16: '64px', // 8x
  20: '80px', // 10x
} as const;

export const ALO_GRID = {
  columns: {
    mobile: 4,
    tablet: 8,
    desktop: 12,
  },
  breakpoints: {
    sm: '640px',
    md: '768px',
    lg: '1024px',
    xl: '1280px',
    '2xl': '1536px',
  },
  containers: {
    narrow: '768px',
    standard: '1200px',
    dashboard: '1320px',
    wide: '1440px',
  },
  sidebarWidth: '248px',
  topBarHeight: '56px',
  pageMargin: {
    mobile: '16px',
    tablet: '24px',
    desktop: '32px',
  },
} as const;
