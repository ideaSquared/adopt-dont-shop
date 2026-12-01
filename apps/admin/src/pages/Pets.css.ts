import { style } from '@vanilla-extract/css';

import { vars } from '@adopt-dont-shop/lib.components/theme';

export const petInfo = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
});

export const petName = style({
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
});

export const petDetail = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['1'],
});

export const dimDash = style({
  color: vars.text.muted,
});
