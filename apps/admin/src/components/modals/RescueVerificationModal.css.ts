import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const infoBox = style({
  background: vars.background.muted,
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  borderRadius: vars.border.radius.base,
  padding: vars.spacing['3'],
  marginBottom: vars.spacing['4'],
});

export const infoLabel = style({
  fontSize: vars.typography.size.xs,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.tertiary,
  textTransform: 'uppercase',
  letterSpacing: vars.typography.letterSpacing.wider,
  marginBottom: vars.spacing['1'],
});

export const infoValue = style({
  fontSize: vars.typography.size.base,
  color: vars.text.primary,
  fontWeight: vars.typography.weight.medium,
});
