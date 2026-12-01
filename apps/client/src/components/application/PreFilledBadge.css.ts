import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const chip = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.spacing['1'],
  marginLeft: vars.spacing['2'],
  padding: `${vars.spacing['1']} ${vars.spacing['2']}`,
  borderRadius: vars.border.radius.pill,
  fontSize: vars.typography.size.xs,
  fontWeight: vars.typography.weight.medium,
  background: vars.colors.primaryBgSubtle,
  color: vars.colors.primaryActive,
  border: `${vars.border.width.thin} solid ${vars.colors.primaryBorderSubtle}`,
  verticalAlign: 'middle',
  whiteSpace: 'nowrap',
});
