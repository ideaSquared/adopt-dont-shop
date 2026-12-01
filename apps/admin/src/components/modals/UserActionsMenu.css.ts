import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const confirmationContent = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const confirmationMessage = style({
  margin: '0',
  color: vars.text.secondary,
  lineHeight: vars.typography.lineHeight.normal,
});

export const userInfoBox = style({
  padding: vars.spacing['3'],
  background: vars.background.muted,
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  borderRadius: vars.border.radius.base,
  fontWeight: vars.typography.weight.medium,
  color: vars.text.primary,
});

export const buttonGroup = style({
  display: 'flex',
  gap: vars.spacing['2'],
  justifyContent: 'flex-end',
  paddingTop: vars.spacing['3'],
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
});

export const dangerBox = style({
  padding: `${vars.spacing['3']} ${vars.spacing['3']}`,
  background: vars.background.danger,
  border: `${vars.border.width.thin} solid ${vars.border.color.danger}`,
  borderRadius: vars.border.radius.base,
  color: vars.text.danger,
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.medium,
});
