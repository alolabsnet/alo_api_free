/**
 * ALO Labs Border, Nested Radius, Elevation & Shadow Standards
 * Follow r_inner = r_outer - padding when nesting containers.
 */

export const ALO_RADIUS = {
  none: '0px',
  xs: '4px',
  sm: '6px',
  md: '8px',    // buttons, inputs, nested controls
  lg: '12px',   // cards, panels, tables
  xl: '16px',   // modals, major surfaces
  full: '9999px', // reserved for circular icon buttons/avatars only (zero-pill metadata rule)
} as const;

export const ALO_ELEVATION = {
  light: {
    none: 'none',
    flat: '0 0 0 1px #E2E8F0',
    sm: '0 1px 2px 0 rgba(16, 29, 80, 0.05)',
    md: '0 4px 12px -2px rgba(16, 29, 80, 0.08)',
    lg: '0 12px 32px -4px rgba(16, 29, 80, 0.14)',
  },
  dark: {
    none: 'none',
    flat: '0 0 0 1px #23304F',
    sm: '0 1px 2px 0 rgba(0, 0, 0, 0.35)',
    md: '0 6px 16px -4px rgba(0, 0, 0, 0.45)',
    lg: '0 16px 40px -6px rgba(0, 0, 0, 0.60)',
  },
} as const;

export const ALO_MOTION = {
  duration: {
    instant: '100ms',
    fast: '150ms',
    normal: '200ms', // max routine interaction budget
  },
  easing: {
    standard: 'cubic-bezier(0.16, 1, 0.3, 1)',
    exit: 'cubic-bezier(0.4, 0, 1, 1)',
  },
} as const;
