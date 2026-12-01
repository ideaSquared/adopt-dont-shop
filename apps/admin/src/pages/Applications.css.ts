import { style } from '@vanilla-extract/css';

import { vars } from '@adopt-dont-shop/lib.components/theme';

export const applicantInfo = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
});

export const applicantName = style({
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
});

export const applicantEmail = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
});
