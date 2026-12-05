import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const container = style({
  margin: `0 0 ${vars.spacing['5']} 0`,
});

export const stepLabel = style({
  margin: `0 0 ${vars.spacing['2']} 0`,
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.secondary,
});

export const track = style({
  height: vars.spacing['2'],
  borderRadius: vars.border.radius.pill,
  background: vars.background.muted,
  overflow: 'hidden',
});

export const fill = style({
  height: '100%',
  borderRadius: vars.border.radius.pill,
  background: vars.colors.primary,
  transition: `width ${vars.transitions.fast}`,
  '@media': {
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
});
