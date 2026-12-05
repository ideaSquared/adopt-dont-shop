import { globalStyle, style } from '@vanilla-extract/css';

import { vars } from '@adopt-dont-shop/lib.components/theme';

export const container = style({
  maxWidth: '960px',
  margin: '0 auto',
  padding: `${vars.spacing['5']} ${vars.spacing['3']} ${vars.spacing['7']}`,
});

export const header = style({
  marginBottom: vars.spacing['5'],
});

export const preferencesLink = style({
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: vars.size.touchTarget,
  padding: `${vars.spacing['2']} ${vars.spacing['4']}`,
  borderRadius: vars.border.radius.lg,
  border: `${vars.border.width.thin} solid ${vars.border.color.strong}`,
  background: vars.background.surface,
  color: vars.text.primary,
  fontWeight: vars.typography.weight.semibold,
  textDecoration: 'none',
  transition: `border-color ${vars.transitions.fast}`,
  selectors: {
    '&:focus-visible': {
      outline: `${vars.border.width.base} solid ${vars.border.color.focus}`,
      outlineOffset: vars.border.focusOffset,
    },
  },
  '@media': {
    '(hover: hover)': { selectors: { '&:hover': { borderColor: vars.colors.primary } } },
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
});

export const grid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
  gap: vars.spacing['4'],
});

export const card = style({
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
  padding: 0,
  cursor: 'pointer',
  transition: `transform ${vars.transitions.fast}, box-shadow ${vars.transitions.fast}`,
  selectors: {
    '&:focus-visible': {
      outline: `${vars.border.width.base} solid ${vars.colors.primary}`,
      outlineOffset: vars.border.focusOffset,
    },
  },
  '@media': {
    '(hover: hover)': {
      selectors: {
        '&:hover': {
          transform: 'translateY(-3px)',
          boxShadow: vars.shadows.lg,
        },
      },
    },
    '(prefers-reduced-motion: reduce)': {
      transition: 'none',
      selectors: { '&:hover': { transform: 'none' } },
    },
  },
});

export const imageWrap = style({
  position: 'relative',
  width: '100%',
  aspectRatio: '4 / 3',
  overflow: 'hidden',
  background: vars.background.muted,
});

export const image = style({
  width: '100%',
  height: '100%',
  objectFit: 'cover',
  display: 'block',
});

export const placeholder = style({
  width: '100%',
  height: '100%',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: `linear-gradient(135deg, ${vars.colors.primaryBgSubtle}, ${vars.background.muted})`,
  fontSize: vars.typography.size['5xl'],
});

export const scoreBadge = style({
  position: 'absolute',
  top: vars.spacing['3'],
  right: vars.spacing['3'],
  background: vars.colors.success,
  color: vars.text.inverse,
  padding: `${vars.spacing['1']} ${vars.spacing['3']}`,
  borderRadius: vars.border.radius.pill,
  fontSize: vars.typography.size.xs,
  fontWeight: vars.typography.weight.bold,
  letterSpacing: vars.typography.letterSpacing.wide,
  boxShadow: vars.shadows.base,
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.spacing['1'],
});

export const body = style({
  padding: vars.spacing['3'],
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
  flex: 1,
});

export const name = style({
  fontSize: vars.typography.size.xl,
  fontWeight: vars.typography.weight.bold,
  margin: 0,
  color: vars.text.primary,
  textDecoration: 'none',
});

export const meta = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: `${vars.spacing['1']} ${vars.spacing['2']}`,
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  margin: 0,
});

export const metaDot = style({
  color: vars.text.tertiary,
});

export const rescue = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.tertiary,
  margin: 0,
});

export const reasons = style({
  marginTop: 'auto',
  paddingTop: vars.spacing['2'],
});

export const emptyWrap = style({
  maxWidth: '520px',
  margin: `${vars.spacing['7']} auto`,
  textAlign: 'center',
  padding: vars.spacing['5'],
});

export const emptyIcon = style({
  fontSize: vars.typography.size['5xl'],
  marginBottom: vars.spacing['3'],
});

globalStyle(`${emptyWrap} h2`, {
  margin: `0 0 ${vars.spacing['2']}`,
  color: vars.text.primary,
});

globalStyle(`${emptyWrap} p`, {
  color: vars.text.tertiary,
  marginBottom: vars.spacing['4'],
});
