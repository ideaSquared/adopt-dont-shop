import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const section = style({
  background: vars.background.body,
  borderRadius: vars.border.radius.xl,
  padding: vars.spacing['5'],
  marginBottom: vars.spacing['6'],
  textAlign: 'center',
});

export const heading = style({
  fontSize: vars.typography.size['2xl'],
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  marginBottom: vars.spacing['2'],
});

export const intro = style({
  color: vars.text.secondary,
  marginBottom: vars.spacing['4'],
});

export const list = style({
  display: 'flex',
  flexWrap: 'wrap',
  justifyContent: 'center',
  gap: vars.spacing['3'],
  listStyle: 'none',
  margin: 0,
  padding: 0,
});

export const status = style({
  color: vars.text.primary,
  fontWeight: vars.typography.weight.medium,
  margin: 0,
});

// A link styled like the primary Button: it navigates, so it is a real link.
export const ctaLink = style({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  minHeight: vars.size.touchTarget,
  paddingLeft: vars.spacing['4'],
  paddingRight: vars.spacing['4'],
  fontFamily: vars.typography.family.sans,
  fontSize: vars.typography.size.base,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.inverse,
  background: vars.colors.primary,
  textDecoration: 'none',
  borderRadius: vars.border.radius.lg,
  transition: `background ${vars.transitions.fast}`,
  ':focus-visible': {
    outline: `${vars.border.width.base} solid ${vars.border.color.focus}`,
    outlineOffset: vars.border.focusOffset,
    boxShadow: vars.shadows.focus,
  },
  '@media': {
    '(hover: hover)': {
      ':hover': {
        background: vars.colors.primaryHover,
      },
    },
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
});
