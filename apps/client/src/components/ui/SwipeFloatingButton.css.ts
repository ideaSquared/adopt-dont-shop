import { globalStyle, keyframes, style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const bounce = keyframes({
  '0%, 20%, 53%, 80%, 100%': { transform: 'translate3d(0,0,0)' },
  '40%, 43%': { transform: 'translate3d(0, -8px, 0)' },
  '70%': { transform: 'translate3d(0, -4px, 0)' },
  '90%': { transform: 'translate3d(0, -2px, 0)' },
});

export const pulse = keyframes({
  '0%': { boxShadow: `0 0 0 0 ${vars.colors.primary}` },
  '70%': { boxShadow: `0 0 0 ${vars.spacing['3']} transparent` },
  '100%': { boxShadow: `0 0 0 0 transparent` },
});

export const slideUp = keyframes({
  from: { transform: `translateY(${vars.spacing['7']})`, opacity: 0 },
  to: { transform: 'translateY(0)', opacity: 1 },
});

export const floatingContainer = recipe({
  base: {
    position: 'fixed',
    bottom: vars.spacing['5'],
    right: vars.spacing['5'],
    zIndex: vars.zIndex.sticky,
    flexDirection: 'column',
    alignItems: 'flex-end',
    gap: vars.spacing['3'],
    animationName: slideUp,
    animationDuration: vars.animations.duration.slow,
    animationTimingFunction: vars.animations.easing.easeOut,
    // Desktop-only floating CTA. On mobile the "Discover" action is already
    // surfaced as the first tab in BottomTabBar, so we hide this nudge to
    // avoid duplication and to keep clear of the bottom nav.
    '@media': {
      [media.down('md')]: {
        display: 'none',
      },
      '(prefers-reduced-motion: reduce)': { animation: 'none' },
    },
  },
  variants: {
    show: {
      true: {
        display: 'flex',
      },
      false: {
        display: 'none',
      },
    },
  },
  defaultVariants: { show: false },
});

export const calloutBubbleBase = style({
  background: vars.background.surface,
  padding: `${vars.spacing['3']} ${vars.spacing['4']}`,
  borderRadius: vars.border.radius.xl,
  boxShadow: vars.shadows.lg,
  position: 'relative',
  maxWidth: '200px',
  animationName: slideUp,
  animationDuration: vars.animations.duration.normal,
  animationTimingFunction: vars.animations.easing.easeOut,
  animationDelay: vars.animations.duration.fast,
  animationFillMode: 'both',
  '::after': {
    content: '""',
    position: 'absolute',
    bottom: `calc(-1 * ${vars.spacing['2']})`,
    right: vars.spacing['5'],
    width: 0,
    height: 0,
    borderLeft: `${vars.spacing['2']} solid transparent`,
    borderRight: `${vars.spacing['2']} solid transparent`,
    borderTop: `${vars.spacing['2']} solid ${vars.background.surface}`,
  },
  '@media': {
    [media.down('md')]: {
      maxWidth: '160px',
      padding: vars.spacing['3'],
    },
    '(prefers-reduced-motion: reduce)': { animation: 'none' },
  },
});

globalStyle(`${calloutBubbleBase} h4`, {
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
  margin: `0 0 ${vars.spacing['2']} 0`,
  color: vars.text.primary,
});

globalStyle(`${calloutBubbleBase} p`, {
  fontSize: vars.typography.size.xs,
  margin: 0,
  color: vars.text.secondary,
  lineHeight: vars.typography.lineHeight.normal,
});

export const calloutBubble = recipe({
  base: [calloutBubbleBase],
  variants: {
    show: {
      true: {
        display: 'block',
      },
      false: {
        display: 'none',
      },
    },
  },
  defaultVariants: { show: false },
});

export const closeButton = style({
  '@media': {
    '(hover: hover)': {
      ':hover': {
        color: vars.text.secondary,
      },
    },
  },
  position: 'absolute',
  top: `calc(-1 * ${vars.spacing['2']})`,
  right: `calc(-1 * ${vars.spacing['2']})`,
  background: 'transparent',
  border: 'none',
  color: vars.text.muted,
  cursor: 'pointer',
  padding: 0,
  // WCAG 2.5.5 AA: 44x44 minimum touch target. Visible icon stays small;
  // tap area is enlarged via min dimensions on a transparent background.
  minWidth: vars.size.touchTarget,
  minHeight: vars.size.touchTarget,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  fontSize: vars.typography.size.sm,
});

export const floatingButton = style({
  width: '60px',
  height: '60px',
  background: vars.colors.gradientPrimary,
  borderRadius: vars.border.radius.pill,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  color: vars.text.inverse,
  textDecoration: 'none',
  boxShadow: vars.shadows.lg,
  transition: `transform ${vars.transitions.base}, box-shadow ${vars.transitions.base}`,
  animationName: `${pulse}, ${bounce}`,
  animationDuration: `${vars.animations.duration.loop}, ${vars.animations.duration.loopSlow}`,
  animationTimingFunction: vars.animations.easing.easeInOut,
  animationIterationCount: 'infinite',
  animationDelay: '0s, 1s',
  '@media': {
    '(hover: hover)': {
      ':hover': {
        transform: 'scale(1.1)',
        boxShadow: vars.shadows.xl,
      },
    },
    [media.down('md')]: {
      width: '56px',
      height: '56px',
    },
    '(prefers-reduced-motion: reduce)': { animation: 'none', transition: 'none' },
  },
});

globalStyle(`${floatingButton} .icon`, {
  fontSize: vars.typography.size['2xl'],
});

globalStyle(`${floatingButton} .icon`, {
  '@media': {
    [media.down('md')]: {
      fontSize: vars.typography.size.xl,
    },
  },
});
