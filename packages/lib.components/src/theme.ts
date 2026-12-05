export { vars, lightThemeClass, darkThemeClass } from './styles/theme.css';
// Raw token values (light, normal, dark) for tests and contrast checks.
export { lightTheme, normalTheme, darkTheme } from './styles/theme';
export { breakpoints, media } from './styles/breakpoints';
export type { BreakpointName } from './styles/breakpoints';
// Also exported here, so code whose tests mock the component bundle can still use the real hook.
export { useMediaQuery, useIsPhone } from './hooks/useMediaQuery';
export type { UseMediaQueryOptions } from './hooks/useMediaQuery';
