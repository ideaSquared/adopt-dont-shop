import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const filtersGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
  gap: vars.spacing['3'],
});

export const listStack = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const skeletonStack = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const muted = style({
  color: vars.text.tertiary,
});

// Adopters write free text; let a long word wrap instead of widening the column.
export const note = style({
  display: 'block',
  overflowWrap: 'anywhere',
  whiteSpace: 'pre-line',
});

export const rowLink = style({
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: vars.size.touchTarget,
});

export const pagination = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: vars.spacing['2'],
});

export const rowAction = style({
  marginTop: vars.spacing['2'],
});
