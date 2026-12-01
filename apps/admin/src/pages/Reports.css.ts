import { style } from '@vanilla-extract/css';

import { vars } from '@adopt-dont-shop/lib.components/theme';

export const reportList = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

export const reportRow = style({
  display: 'flex',
  justifyContent: 'space-between',
  padding: vars.spacing['3'],
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.base,
  textDecoration: 'none',
  color: 'inherit',
});

export const subtleSmall = style({
  color: vars.text.tertiary,
  fontSize: vars.typography.size.sm,
});

export const subtleScope = style({
  color: vars.text.tertiary,
  fontSize: vars.typography.size.xs,
});

export const templatesGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
  gap: vars.spacing['2'],
});

export const templateCard = style({
  display: 'block',
  padding: vars.spacing['3'],
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.base,
  textDecoration: 'none',
  color: 'inherit',
});

export const templateDescription = style({
  color: vars.text.tertiary,
  fontSize: vars.typography.size.xs,
  marginTop: vars.spacing['1'],
});
