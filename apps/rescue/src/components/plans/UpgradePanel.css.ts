import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const panel = style({
  display: 'grid',
  gap: vars.spacing['4'],
  marginTop: vars.spacing['4'],
});

export const choices = style({
  display: 'grid',
  gap: vars.spacing['3'],
  maxWidth: '28rem',
});

export const buttons = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.spacing['3'],
});

export const note = style({
  margin: 0,
  color: vars.text.secondary,
});
