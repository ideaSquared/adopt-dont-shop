import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const subheading = style({
  fontSize: vars.typography.size.lg,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  margin: 0,
});

export const text = style({
  color: vars.text.primary,
  margin: 0,
});

export const hint = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  margin: 0,
});

export const list = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['4'],
  listStyle: 'none',
  margin: 0,
  padding: 0,
});

export const block = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
  paddingTop: vars.spacing['4'],
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.default}`,
});

export const videoLink = style({
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: vars.size.touchTarget,
});

export const actions = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.spacing['3'],
});

export const historyEntry = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
});
