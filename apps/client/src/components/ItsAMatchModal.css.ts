import { keyframes, style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

// ADS-633: Tinder-inspired "It's a Match!" celebration. The animations are
// intentionally large — this is meant to be the dopamine peak of the flow.

const pulse = keyframes({
  '0%': { transform: 'scale(1)' },
  '50%': { transform: 'scale(1.05)' },
  '100%': { transform: 'scale(1)' },
});

const slideUp = keyframes({
  from: { transform: `translateY(${vars.spacing['5']})`, opacity: 0 },
  to: { transform: 'translateY(0)', opacity: 1 },
});

export const celebration = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  textAlign: 'center',
  padding: `${vars.spacing['3']} ${vars.spacing['2']} ${vars.spacing['2']}`,
  animationName: slideUp,
  animationDuration: vars.animations.duration.normal,
  animationTimingFunction: vars.animations.easing.easeOut,
  '@media': {
    '(prefers-reduced-motion: reduce)': { animation: 'none' },
  },
});

export const headline = style({
  fontSize: vars.typography.size['4xl'],
  fontWeight: vars.typography.weight.bold,
  margin: 0,
  background: vars.colors.gradientPrimary,
  WebkitBackgroundClip: 'text',
  WebkitTextFillColor: 'transparent',
  backgroundClip: 'text',
  letterSpacing: vars.typography.letterSpacing.tight,
});

export const subhead = style({
  fontSize: vars.typography.size.base,
  color: vars.text.secondary,
  marginTop: vars.spacing['2'],
  marginBottom: vars.spacing['4'],
  lineHeight: vars.typography.lineHeight.normal,
});

export const photoFrame = style({
  width: '180px',
  height: '180px',
  borderRadius: vars.border.radius.pill,
  overflow: 'hidden',
  border: `${vars.border.width.thick} solid ${vars.colors.primary}`,
  boxShadow: vars.shadows.xl,
  marginBottom: vars.spacing['4'],
  animationName: pulse,
  animationDuration: vars.animations.duration.loop,
  animationIterationCount: 'infinite',
  animationTimingFunction: vars.animations.easing.easeInOut,
  '@media': {
    '(prefers-reduced-motion: reduce)': { animation: 'none' },
  },
});

export const photo = style({
  width: '100%',
  height: '100%',
  objectFit: 'cover',
  display: 'block',
});

export const photoPlaceholder = style({
  width: '100%',
  height: '100%',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: vars.colors.gradientBrand,
  color: vars.text.inverse,
  fontSize: vars.typography.size['7xl'],
  fontWeight: vars.typography.weight.bold,
});

export const petName = style({
  fontSize: vars.typography.size['2xl'],
  fontWeight: vars.typography.weight.bold,
  color: vars.text.primary,
  margin: 0,
});

export const buttonGroup = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
  width: '100%',
  marginTop: vars.spacing['4'],
});

export const primaryButton = style({
  background: vars.colors.gradientPrimary,
  color: vars.text.inverse,
  padding: `${vars.spacing['3']} ${vars.spacing['4']}`,
  borderRadius: vars.border.radius.pill,
  border: 'none',
  textDecoration: 'none',
  fontWeight: vars.typography.weight.bold,
  fontSize: vars.typography.size.base,
  cursor: 'pointer',
  textAlign: 'center',
  transition: `transform ${vars.transitions.fast}, box-shadow ${vars.transitions.fast}`,
  boxShadow: vars.shadows.lg,
  '@media': {
    '(hover: hover)': {
      ':hover': {
        transform: 'translateY(-2px)',
        boxShadow: vars.shadows.xl,
      },
    },
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
});

export const dismissButton = style({
  '@media': {
    '(hover: hover)': {
      ':hover': {
        color: vars.text.primary,
      },
    },
  },
  background: 'transparent',
  color: vars.text.secondary,
  border: 'none',
  padding: vars.spacing['2'],
  fontSize: vars.typography.size.sm,
  cursor: 'pointer',
});
