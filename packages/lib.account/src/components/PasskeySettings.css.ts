import { style } from '@vanilla-extract/css';

import { vars } from '@adopt-dont-shop/lib.components/theme';

export const list = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
  listStyle: 'none',
  margin: 0,
  padding: 0,
});

export const item = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: vars.spacing['4'],
});

export const itemText = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
  minWidth: 0,
});

export const itemName = style({
  margin: 0,
  color: vars.text.primary,
  fontWeight: vars.typography.weight.medium,
  overflowWrap: 'anywhere',
});

export const removeButton = style({
  flexShrink: 0,
});
