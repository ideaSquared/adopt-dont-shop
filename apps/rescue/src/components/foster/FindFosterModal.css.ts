import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const form = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const intro = style({
  margin: 0,
  color: vars.text.secondary,
});

export const preview = style({
  margin: 0,
  padding: vars.spacing['3'],
  borderRadius: vars.border.radius.base,
  background: vars.background.muted,
  fontWeight: vars.typography.weight.medium,
});

export const actions = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.spacing['2'],
  justifyContent: 'flex-end',
});
