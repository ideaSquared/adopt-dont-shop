import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const image = style({
  width: '100%',
  height: '14rem',
  objectFit: 'cover',
  borderRadius: vars.border.radius.lg,
  marginBottom: vars.spacing['3'],
});

export const body = style({
  textAlign: 'center',
});

export const subtitle = style({
  fontSize: vars.typography.size.base,
  color: vars.text.primary,
  margin: `0 0 ${vars.spacing['4']} 0`,
});

export const cta = style({
  '@media': { '(hover: hover)': { ':hover': { background: vars.colors.primaryHover } } },
  display: 'inline-block',
  padding: `${vars.spacing['2']} ${vars.spacing['4']}`,
  background: vars.colors.primary,
  color: vars.text.inverse,
  borderRadius: vars.border.radius.pill,
  fontWeight: vars.typography.weight.bold,
  textDecoration: 'none',
});
