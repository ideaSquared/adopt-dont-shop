import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const panel = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: vars.spacing['3'],
  padding: vars.spacing['4'],
  borderBottom: `${vars.border.width.thin} solid ${vars.border.color.default}`,
});

export const title = style({
  fontSize: vars.typography.size.base,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  margin: 0,
});

export const text = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  margin: `${vars.spacing['1']} 0 0 0`,
});
