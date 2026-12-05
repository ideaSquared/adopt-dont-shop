import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const triggerButton = style({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  minWidth: vars.size.touchTarget,
  minHeight: vars.size.touchTarget,
  gap: vars.spacing['2'],
  background: 'transparent',
  border: 'none',
  padding: vars.spacing['1'],
  borderRadius: vars.border.radius.pill,
  cursor: 'pointer',
  color: 'inherit',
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

// Bottom tab bar variant: avatar with its label stacked underneath, like the other tabs.
export const triggerWithLabel = style({
  flexDirection: 'column',
  gap: vars.spacing['1'],
  color: vars.text.secondary,
});

export const triggerLabel = style({
  fontSize: vars.typography.size.xs,
  lineHeight: 1.2,
});

export const identity = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
});

export const name = style({
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
});

export const email = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
});
