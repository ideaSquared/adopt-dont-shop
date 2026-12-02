import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const description = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  lineHeight: vars.typography.lineHeight.normal,
  margin: 0,
});

export const countBadge = style({
  display: 'inline-block',
  padding: `${vars.spacing['1']} ${vars.spacing['3']}`,
  borderRadius: vars.border.radius.pill,
  background: vars.background.info,
  color: vars.text.primary,
  fontSize: vars.typography.size.xs,
  fontWeight: vars.typography.weight.semibold,
  width: 'fit-content',
});

export const severityWarning = style({
  background: vars.background.warning,
  border: `${vars.border.width.thin} solid ${vars.border.color.warning}`,
  borderRadius: vars.border.radius.base,
  padding: `${vars.spacing['3']} ${vars.spacing['3']}`,
  fontSize: vars.typography.size.sm,
  color: vars.text.primary,
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

export const severityCritical = style({
  background: vars.background.danger,
  border: `${vars.border.width.thin} solid ${vars.border.color.danger}`,
  borderRadius: vars.border.radius.base,
  padding: `${vars.spacing['3']} ${vars.spacing['3']}`,
  fontSize: vars.typography.size.sm,
  color: vars.text.danger,
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

export const formGroup = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
});

export const resultBanner = style({
  background: vars.background.success,
  border: `${vars.border.width.thin} solid ${vars.border.color.success}`,
  borderRadius: vars.border.radius.base,
  padding: `${vars.spacing['3']} ${vars.spacing['3']}`,
  fontSize: vars.typography.size.sm,
  color: vars.text.primary,
});

export const resultBannerFailed = style({
  background: vars.background.danger,
  border: `${vars.border.width.thin} solid ${vars.border.color.danger}`,
  color: vars.text.danger,
});

export const severityHeading = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
});
