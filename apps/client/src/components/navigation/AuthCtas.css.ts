import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const row = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
});

export const ghostLink = style({
  color: vars.onMedia.text,
  textDecoration: 'none',
  padding: `${vars.spacing['2']} ${vars.spacing['2']}`,
  borderRadius: vars.border.radius.base,
  fontWeight: vars.typography.weight.medium,
  fontSize: vars.typography.size.sm,
  transition: `background ${vars.transitions.fast}`,
  ':focus-visible': {
    outline: `${vars.border.width.base} solid ${vars.onMedia.textMuted}`,
    outlineOffset: vars.border.focusOffset,
  },
  '@media': {
    '(hover: hover)': {
      ':hover': {
        background: vars.onMedia.surfaceSubtle,
      },
    },
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
});

export const solidLink = style({
  color: vars.colors.primaryActive,
  background: vars.background.surface,
  textDecoration: 'none',
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  borderRadius: vars.border.radius.base,
  fontWeight: vars.typography.weight.semibold,
  fontSize: vars.typography.size.sm,
  transition: `transform ${vars.transitions.fast}, box-shadow ${vars.transitions.fast}`,
  ':focus-visible': {
    outline: `${vars.border.width.base} solid ${vars.onMedia.textMuted}`,
    outlineOffset: vars.border.focusOffset,
  },
  '@media': {
    '(hover: hover)': {
      ':hover': {
        transform: 'translateY(-1px)',
        boxShadow: vars.shadows.base,
      },
    },
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
});
