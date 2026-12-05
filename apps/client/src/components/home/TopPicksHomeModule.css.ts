import { globalStyle, style } from '@vanilla-extract/css';

import { vars } from '@adopt-dont-shop/lib.components/theme';

export const section = style({
  marginBlock: vars.spacing['5'],
});

export const header = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'baseline',
  marginBottom: vars.spacing['3'],
});

globalStyle(`${header} h2`, {
  fontSize: vars.typography.size['2xl'],
  margin: 0,
  color: vars.text.primary,
});

export const seeAll = style({
  '@media': {
    '(hover: hover)': {
      selectors: {
        '&:hover': {
          textDecoration: 'underline',
        },
      },
    },
  },
  fontSize: vars.typography.size.sm,
  color: vars.colors.primary,
  textDecoration: 'none',
  fontWeight: vars.typography.weight.semibold,
});

export const grid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
  gap: vars.spacing['3'],
});

export const card = style({
  display: 'flex',
  overflow: 'hidden',
  padding: 0,
  cursor: 'pointer',
  transition: `transform ${vars.transitions.fast}, box-shadow ${vars.transitions.fast}`,
  '@media': {
    '(hover: hover)': {
      selectors: {
        '&:hover': {
          transform: 'translateY(-2px)',
          boxShadow: vars.shadows.lg,
        },
      },
    },
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
  selectors: {
    '&:focus-visible': {
      outline: `${vars.border.width.base} solid ${vars.colors.primary}`,
      outlineOffset: vars.border.focusOffset,
    },
  },
});

export const imageWrap = style({
  position: 'relative',
  flex: '0 0 110px',
  background: vars.background.muted,
  overflow: 'hidden',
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
  fontSize: vars.typography.size['3xl'],
});

export const body = style({
  flex: 1,
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
  minWidth: 0,
});

export const titleRow = style({
  display: 'flex',
  flexWrap: 'wrap',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: vars.spacing['1'],
});

export const name = style({
  fontSize: vars.typography.size.base,
  fontWeight: vars.typography.weight.bold,
  margin: 0,
  color: vars.text.primary,
  // Let long names wrap (the chip drops below) instead of cutting them to ~9 characters.
  minWidth: 0,
  overflowWrap: 'anywhere',
});

export const scoreChip = style({
  flexShrink: 0,
  background: vars.colors.successBgSubtle,
  color: vars.colors.successTextEmphasis,
  padding: `0 ${vars.spacing['2']}`,
  borderRadius: vars.border.radius.pill,
  fontSize: vars.typography.size.xs,
  fontWeight: vars.typography.weight.bold,
  letterSpacing: vars.typography.letterSpacing.wide,
  whiteSpace: 'nowrap',
});

export const meta = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.secondary,
  margin: 0,
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
});

export const rescue = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.tertiary,
  margin: 0,
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
});

export const reasons = style({
  marginTop: vars.spacing['1'],
});
