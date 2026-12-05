import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const filtersGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
  gap: vars.spacing['3'],
});

export const skeletonStack = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const modalForm = style({
  display: 'grid',
  gap: vars.spacing['2'],
});

export const modalActions = style({
  display: 'flex',
  gap: vars.spacing['2'],
  justifyContent: 'flex-end',
});

// Row links in the table were 16px tall; give them a full touch target.
export const rowLink = style({
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: vars.size.touchTarget,
});

export const fosterEmail = style({
  display: 'block',
  overflowWrap: 'anywhere',
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
});
