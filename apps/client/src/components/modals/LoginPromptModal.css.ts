import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const content = style({
  textAlign: 'center',
});

export const icon = style({
  fontSize: vars.typography.size['7xl'],
  marginBottom: vars.spacing['4'],
  color: vars.colors.primary,
});

export const message = style({
  fontSize: vars.typography.size.base,
  color: vars.text.secondary,
  lineHeight: vars.typography.lineHeight.relaxed,
  marginBottom: vars.spacing['5'],
});

export const buttonGroup = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const primaryButton = style({
  background: vars.colors.gradientPrimary,
  color: vars.text.inverse,
  padding: `${vars.spacing['3']} ${vars.spacing['5']}`,
  borderRadius: vars.border.radius.lg,
  textDecoration: 'none',
  fontWeight: vars.typography.weight.semibold,
  fontSize: vars.typography.size.base,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: vars.spacing['2'],
  transition: `transform ${vars.transitions.base}, box-shadow ${vars.transitions.base}`,
  boxShadow: vars.shadows.base,
  '@media': {
    '(hover: hover)': {
      ':hover': {
        transform: 'translateY(-2px)',
        boxShadow: vars.shadows.lg,
      },
    },
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
});

export const secondaryButton = style({
  background: 'transparent',
  color: vars.colors.primary,
  padding: `${vars.spacing['3']} ${vars.spacing['5']}`,
  border: `${vars.border.width.base} solid ${vars.colors.primary}`,
  borderRadius: vars.border.radius.lg,
  textDecoration: 'none',
  fontWeight: vars.typography.weight.semibold,
  fontSize: vars.typography.size.base,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: vars.spacing['2'],
  transition: `background-color ${vars.transitions.base}, color ${vars.transitions.base}, transform ${vars.transitions.base}`,
  '@media': {
    '(hover: hover)': {
      ':hover': {
        background: vars.colors.primary,
        color: vars.text.inverse,
        transform: 'translateY(-2px)',
      },
    },
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
});
