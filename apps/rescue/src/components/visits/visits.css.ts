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

export const visit = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
  padding: vars.spacing['4'],
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.lg,
});

export const visitHeader = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: vars.spacing['2'],
});

export const visitTitle = style({
  margin: 0,
  fontSize: vars.typography.size.lg,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
});

export const details = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
  gap: vars.spacing['3'],
  margin: 0,
});

export const term = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
});

// Notes are free text; let a long word wrap and keep the line breaks.
export const value = style({
  margin: 0,
  color: vars.text.primary,
  overflowWrap: 'anywhere',
  whiteSpace: 'pre-line',
});

export const inlineLink = style({
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: vars.size.touchTarget,
});

export const form = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const actions = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.spacing['2'],
});
