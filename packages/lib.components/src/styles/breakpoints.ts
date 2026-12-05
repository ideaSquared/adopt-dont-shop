// Static breakpoints for media queries.
//
// `vars.breakpoints.*` cannot be used in a media query: it is a theme-contract CSS
// variable, and `var()` is invalid inside a media condition. Use these plain values
// (and the ready-made queries in `media`) in any `.css.ts` or `matchMedia` call instead.
//
//   '@media': { [media.down('md')]: { flexDirection: 'column' } }
//
// `up` is inclusive of the breakpoint width (`up('md')` matches at exactly 768px, so an iPad in
// portrait gets the wide layout, as it always has). `down` stops just short of it (`down('md')`
// matches up to 767.98px), so `up` and `down` of the same breakpoint never match at the same
// width and a component that pairs them has no overlap. Prefer one direction per component
// (mobile-first with `up`, or desktop-first with `down`) regardless.

export const breakpoints = {
  xs: '480px',
  sm: '640px',
  md: '768px',
  lg: '1024px',
  xl: '1280px',
  '2xl': '1536px',
} as const;

export type BreakpointName = keyof typeof breakpoints;

// Just short of the breakpoint: 0.02px is the smallest step browsers distinguish from the whole pixel.
const justShort = (name: BreakpointName): string => `${parseInt(breakpoints[name], 10) - 0.02}px`;

export const media = {
  /** `screen and (min-width: <breakpoint>)`, inclusive of the breakpoint width */
  up: (name: BreakpointName): string => `screen and (min-width: ${breakpoints[name]})`,
  /** `screen and (max-width: <breakpoint - 0.02px>)`, strictly narrower than `up(<breakpoint>)` */
  down: (name: BreakpointName): string => `screen and (max-width: ${justShort(name)})`,
} as const;
