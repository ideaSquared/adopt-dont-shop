import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const container = style({
  display: 'flex',
  gap: vars.spacing['2'],
  alignItems: 'center',
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  background: vars.background.muted,
  borderRadius: vars.border.radius.sm,
  marginBottom: vars.spacing['3'],
  flexWrap: 'wrap',
});

export const spacer = style({
  flex: 1,
});

export const fullWidthRow = style({
  width: '100%',
});

export const confirmRow = style({
  width: '100%',
  display: 'flex',
  gap: vars.spacing['2'],
  alignItems: 'center',
  paddingTop: vars.spacing['2'],
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  marginTop: vars.spacing['2'],
  flexWrap: 'wrap',
});

export const reasonInput = style({
  flex: 1,
  minWidth: '12rem',
  padding: `${vars.spacing['1']} ${vars.spacing['2']}`,
});

export const templateSelect = style({
  minWidth: '14rem',
});
