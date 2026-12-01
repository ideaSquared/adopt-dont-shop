import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const container = style({
  listStyle: 'none',
  margin: 0,
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.spacing['3'],
  background: vars.background.muted,
  borderRadius: vars.border.radius.sm,
  marginBottom: vars.spacing['3'],
});

export const item = style({
  fontSize: vars.typography.size.sm,
});

export const label = style({
  color: vars.text.secondary,
});
