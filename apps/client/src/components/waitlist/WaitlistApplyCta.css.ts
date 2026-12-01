import { vars } from '@adopt-dont-shop/lib.components/theme';
import { style } from '@vanilla-extract/css';

export const wrapper = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const note = style({
  margin: 0,
  color: vars.text.secondary,
});
