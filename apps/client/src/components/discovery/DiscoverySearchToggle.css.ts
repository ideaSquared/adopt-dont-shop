import { style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const toggle = style({
  display: 'inline-flex',
  gap: vars.spacing['1'],
  padding: vars.spacing['1'],
  borderRadius: vars.border.radius.pill,
  background: vars.background.surface,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
});

export const option = recipe({
  base: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: vars.spacing['1'],
    // Meets the 44px minimum touch target (ADS-C4).
    minHeight: vars.size.touchTarget,
    padding: `0 ${vars.spacing['3']}`,
    borderRadius: vars.border.radius.pill,
    fontSize: vars.typography.size.sm,
    fontWeight: vars.typography.weight.semibold,
    textDecoration: 'none',
    cursor: 'pointer',
    color: vars.text.secondary,
    selectors: {
      '&:focus-visible': {
        outline: `${vars.border.width.base} solid ${vars.colors.primary}`,
        outlineOffset: vars.border.focusOffset,
      },
    },
  },
  variants: {
    active: {
      true: {
        background: vars.colors.primary,
        color: vars.text.inverse,
        cursor: 'default',
      },
      false: {
        '@media': {
          '(hover: hover)': {
            selectors: {
              '&:hover': {
                color: vars.text.primary,
                background: vars.colors.primaryBgSubtle,
              },
            },
          },
        },
      },
    },
  },
});
