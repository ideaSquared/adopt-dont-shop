import { globalStyle, keyframes, style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const swipeDemo = keyframes({
  '0%': { transform: 'translateX(0) rotate(0deg)' },
  '25%': { transform: 'translateX(15px) rotate(5deg)' },
  '50%': { transform: 'translateX(-15px) rotate(-5deg)' },
  '75%': { transform: 'translateX(10px) rotate(3deg)' },
  '100%': { transform: 'translateX(0) rotate(0deg)' },
});

export const modalContent = style({
  textAlign: 'center',
});

export const iconContainer = style({
  marginBottom: vars.spacing['4'],
});

export const swipeIcon = style({
  display: 'inline-block',
  fontSize: vars.typography.size['7xl'],
  color: vars.colors.primary,
  animationName: swipeDemo,
  animationDuration: vars.animations.duration.loopSlow,
  animationTimingFunction: vars.animations.easing.easeInOut,
  animationIterationCount: 'infinite',
  '@media': {
    '(prefers-reduced-motion: reduce)': { animation: 'none' },
  },
});

export const subtitle = style({
  fontSize: vars.typography.size.lg,
  color: vars.text.secondary,
  marginBottom: vars.spacing['5'],
  lineHeight: vars.typography.lineHeight.normal,
  '@media': {
    [media.down('md')]: {
      fontSize: vars.typography.size.base,
    },
  },
});

export const features = style({
  display: 'grid',
  gridTemplateColumns: '1fr',
  gap: vars.spacing['3'],
  marginBottom: vars.spacing['5'],
  textAlign: 'left',
});

export const feature = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['3'],
  padding: vars.spacing['2'],
  background: vars.background.muted,
  borderRadius: vars.border.radius.lg,
});

globalStyle(`${feature} .icon`, {
  fontSize: vars.typography.size['2xl'],
  color: vars.colors.primary,
  flexShrink: 0,
});

globalStyle(`${feature} .content`, {
  flex: 1,
});

globalStyle(`${feature} .title`, {
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  margin: `0 0 ${vars.spacing['1']} 0`,
  fontSize: vars.typography.size.sm,
});

globalStyle(`${feature} .desc`, {
  color: vars.text.secondary,
  margin: 0,
  fontSize: vars.typography.size.xs,
  lineHeight: vars.typography.lineHeight.snug,
});

export const buttonContainer = style({
  display: 'flex',
  gap: vars.spacing['3'],
  justifyContent: 'center',
  '@media': {
    [media.down('md')]: {
      flexDirection: 'column',
    },
  },
});

export const primaryButton = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
  background: vars.colors.gradientPrimary,
  color: vars.text.inverse,
  padding: `${vars.spacing['3']} ${vars.spacing['5']}`,
  borderRadius: vars.border.radius.pill,
  textDecoration: 'none',
  fontWeight: vars.typography.weight.semibold,
  transition: `transform ${vars.transitions.base}, box-shadow ${vars.transitions.base}`,
  boxShadow: vars.shadows.base,
  '@media': {
    '(hover: hover)': {
      ':hover': {
        transform: 'translateY(-2px)',
        boxShadow: vars.shadows.lg,
      },
    },
    [media.down('md')]: {
      justifyContent: 'center',
    },
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
});
