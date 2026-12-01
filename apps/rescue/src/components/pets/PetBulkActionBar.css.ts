import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const container = style({
  display: 'flex',
  gap: vars.spacing['2'],
  alignItems: 'center',
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  background: vars.background.muted,
  borderRadius: vars.border.radius.sm,
  marginBottom: vars.spacing['2'],
  flexWrap: 'wrap',
});

export const spacer = style({
  flex: 1,
});

export const fullWidthRow = style({
  width: '100%',
});
