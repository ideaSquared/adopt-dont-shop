// Static breakpoints for media queries.
//
// `vars.breakpoints.*` cannot be used in a media query: it is a theme-contract CSS
// variable, and `var()` is invalid inside a media condition. Use these plain values
// (and the ready-made queries in `media`) in any `.css.ts` or `matchMedia` call instead.
//
//   '@media': { [media.down('md')]: { flexDirection: 'column' } }
//
// Both `up` and `down` are inclusive of the breakpoint width, so `up('md')` and
// `down('md')` both match at exactly 768px. Do not use both for the same property of the same
// element. New and touched styles are mobile-first (`up`); see DESIGN_TOKENS.md.

export const breakpoints = {
  xs: '480px',
  sm: '640px',
  md: '768px',
  lg: '1024px',
  xl: '1280px',
  '2xl': '1536px',
} as const;

export type BreakpointName = keyof typeof breakpoints;

/**
 * A phone held sideways. It is wider than `md`, so `down('md')` misses it, but only a few hundred
 * pixels tall, which is what a phone's browser chrome and on-screen keyboard leave. Apps that
 * switch to their phone layout here (a bottom tab bar, say) use the same condition.
 */
const landscapePhone = 'screen and (max-height: 500px) and (orientation: landscape)';

export const media = {
  /** `screen and (min-width: <breakpoint>)` */
  up: (name: BreakpointName): string => `screen and (min-width: ${breakpoints[name]})`,
  /** `screen and (max-width: <breakpoint>)` */
  down: (name: BreakpointName): string => `screen and (max-width: ${breakpoints[name]})`,
  /** `screen and (max-height: 500px) and (orientation: landscape)` */
  landscapePhone,
  /**
   * The phone layout: a narrow screen (`down('md')`) OR a landscape phone. A comma-separated
   * media query list, so use it as a key in `'@media'` like any other query.
   */
  phone: `screen and (max-width: ${breakpoints.md}), ${landscapePhone}`,
} as const;
