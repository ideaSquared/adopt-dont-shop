import { style } from '@vanilla-extract/css';

import { vars } from '@adopt-dont-shop/lib.components/theme';

export const userInfo = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
});

export const userDetails = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
});

export const userName = style({
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
});

export const userEmail = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
});
