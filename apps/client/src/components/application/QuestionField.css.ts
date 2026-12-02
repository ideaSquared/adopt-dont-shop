import { style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const fieldGroup = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
  marginBottom: vars.spacing['4'],
});

export const label = style({
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.medium,
  color: vars.text.primary,
});

export const requiredMark = style({
  color: vars.colors.danger,
  marginLeft: vars.spacing['1'],
});

export const helpText = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.secondary,
  margin: 0,
});

const baseInputStyle = {
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  borderRadius: vars.border.radius.base,
  fontSize: vars.typography.size.base,
  width: '100%',
  boxSizing: 'border-box' as const,
  transition: `border-color ${vars.transitions.fast}`,
  '@media': {
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
  ':focus-visible': {
    outline: `${vars.border.width.base} solid ${vars.colors.primary}`,
    outlineOffset: vars.border.focusOffset,
  },
};

export const input = recipe({
  base: {
    ...baseInputStyle,
    color: vars.text.primary,
    background: vars.background.body,
    ':focus': {
      borderColor: vars.colors.primary,
      boxShadow: vars.shadows.focus,
    },
  },
  variants: {
    hasError: {
      true: {
        border: `${vars.border.width.thin} solid ${vars.colors.danger}`,
      },
      false: {
        border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
      },
    },
  },
  defaultVariants: {
    hasError: false,
  },
});

export const select = recipe({
  base: {
    ...baseInputStyle,
    color: vars.text.primary,
    background: vars.background.body,
    cursor: 'pointer',
    ':focus': {
      borderColor: vars.colors.primary,
      boxShadow: vars.shadows.focus,
    },
  },
  variants: {
    hasError: {
      true: {
        border: `${vars.border.width.thin} solid ${vars.colors.danger}`,
      },
      false: {
        border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
      },
    },
  },
  defaultVariants: {
    hasError: false,
  },
});

export const checkboxGroup = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

export const errorText = style({
  fontSize: vars.typography.size.xs,
  color: vars.colors.dangerHover,
  margin: 0,
});
