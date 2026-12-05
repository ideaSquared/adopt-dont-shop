import { keyframes, style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

const shimmer = keyframes({
  '0%': { backgroundPosition: '-400px 0' },
  '100%': { backgroundPosition: '400px 0' },
});

export const stackContainer = style({
  position: 'relative',
  width: '100%',
  maxWidth: '420px',
  height: '640px',
  margin: '0 auto',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  '@media': {
    [media.down('md')]: {
      // Leave room for the navbar, page header, location row, action buttons and tab bar.
      height: `clamp(320px, calc(100dvh - ${vars.size.topNav} - ${vars.size.bottomNav} - 26rem), 660px)`,
      maxWidth: 'min(92vw, 420px)',
    },
  },
});

export const emptyState = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  height: '100%',
  width: '100%',
  textAlign: 'center',
  color: vars.text.secondary,
  padding: vars.spacing['5'],
  background: vars.background.muted,
  borderRadius: vars.border.radius['2xl'],
  border: `${vars.border.width.base} dashed ${vars.border.color.default}`,
});

export const emptyIcon = style({
  fontSize: vars.typography.size['6xl'],
  marginBottom: vars.spacing['3'],
  opacity: 0.7,
});

export const emptyTitle = style({
  fontSize: vars.typography.size.xl,
  fontWeight: vars.typography.weight.bold,
  marginBottom: vars.spacing['2'],
  color: vars.text.primary,
});

export const emptyText = style({
  fontSize: vars.typography.size.sm,
  lineHeight: vars.typography.lineHeight.normal,
  maxWidth: '320px',
  color: vars.text.secondary,
});

// ADS-C5: screen-reader-only live region + visually-hidden text used by the
// accessible controls. Standard clip technique keeps it in the a11y tree.
export const srOnly = style({
  position: 'absolute',
  width: '1px',
  height: '1px',
  padding: 0,
  margin: 0,
  overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
  border: 0,
});

// ADS-C5: keyboard/AT-operable alternative to the swipe gestures. The group is
// hidden off-screen until one of its buttons receives focus, at which point it
// is revealed (the SkipLink reveal pattern) so keyboard users see the controls
// and screen-reader users can operate like/skip without gestures.
export const accessibleControls = style({
  position: 'absolute',
  left: '-9999px',
  top: 'auto',
  width: '1px',
  height: '1px',
  overflow: 'hidden',
  zIndex: vars.zIndex.dropdown,
  selectors: {
    '&:focus-within': {
      left: '50%',
      top: vars.spacing['3'],
      transform: 'translateX(-50%)',
      width: 'auto',
      height: 'auto',
      display: 'flex',
      gap: vars.spacing['2'],
      padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
      background: vars.background.surface,
      borderRadius: vars.border.radius.base,
      boxShadow: vars.shadows.lg,
      border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
    },
  },
});

export const accessibleControlButton = style({
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  minHeight: vars.size.touchTarget,
  minWidth: vars.size.touchTarget,
  borderRadius: vars.border.radius.base,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  background: vars.background.body,
  color: vars.text.primary,
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
  cursor: 'pointer',
  selectors: {
    '&:focus-visible': {
      outline: `${vars.border.width.base} solid ${vars.colors.primary}`,
      outlineOffset: vars.border.focusOffset,
    },
    '&:disabled': {
      opacity: 0.5,
      cursor: 'not-allowed',
    },
  },
});

export const skeletonCard = style({
  position: 'absolute',
  width: '100%',
  maxWidth: '380px',
  height: '620px',
  borderRadius: vars.border.radius['2xl'],
  background: `linear-gradient(90deg, ${vars.background.muted} 0%, ${vars.border.color.muted} 40%, ${vars.background.muted} 80%)`,
  backgroundSize: '800px 100%',
  animationName: shimmer,
  animationDuration: vars.animations.duration.loopFast,
  animationIterationCount: 'infinite',
  animationTimingFunction: vars.animations.easing.linear,
  boxShadow: vars.shadows.xl,
  '@media': {
    [media.down('md')]: {
      maxWidth: 'min(92vw, 420px)',
      height: ['min(70vh, 640px)', 'min(70dvh, 640px)'],
    },
    '(prefers-reduced-motion: reduce)': { animation: 'none' },
  },
});
