import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const form = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const fieldsGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
  gap: vars.spacing['3'],
});

export const actions = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.spacing['2'],
});

export const stack = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const muted = style({
  color: vars.text.tertiary,
});
