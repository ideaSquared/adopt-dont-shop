import { style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const panel = style({
  background: vars.background.muted,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.base,
  padding: vars.spacing['4'],
  margin: `${vars.spacing['3']} 0`,
});

export const title = style({
  fontSize: vars.typography.size.lg,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  margin: `0 0 ${vars.spacing['1']} 0`,
});

export const subtitle = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  margin: `0 0 ${vars.spacing['3']} 0`,
});

export const stageDisplay = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['3'],
  margin: `${vars.spacing['4']} 0`,
  padding: vars.spacing['3'],
  background: vars.background.muted,
  borderRadius: vars.border.radius.base,
});

export const stageBox = style({
  flex: 1,
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  color: vars.text.inverse,
  borderRadius: vars.border.radius.sm,
  textAlign: 'center',
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
});

export const arrow = style({
  fontSize: vars.typography.size.xl,
  color: vars.text.muted,
});

export const formField = style({
  marginBottom: vars.spacing['3'],
});

export const label = style({
  display: 'block',
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.medium,
  color: vars.text.primary,
  marginBottom: vars.spacing['2'],
});

export const actionList = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
  marginBottom: vars.spacing['3'],
});

export const actionOption = recipe({
  base: {
    padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
    borderRadius: vars.border.radius.sm,
    textAlign: 'left',
    cursor: 'pointer',
    transition: `border-color ${vars.transitions.fast}, background-color ${vars.transitions.fast}`,
    ':hover': {
      borderColor: vars.colors.primary,
      background: vars.colors.primaryBgSubtle,
    },
    '@media': {
      '(prefers-reduced-motion: reduce)': { transition: 'none' },
    },
  },
  variants: {
    selected: {
      true: {
        border: `${vars.border.width.base} solid ${vars.colors.primary}`,
        background: vars.colors.primaryBgSubtle,
      },
      false: {
        border: `${vars.border.width.base} solid ${vars.border.color.default}`,
        background: vars.background.surface,
      },
    },
  },
  defaultVariants: {
    selected: false,
  },
});

export const actionLabel = style({
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  marginBottom: vars.spacing['1'],
});

export const actionDescription = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.secondary,
});

export const buttonGroup = style({
  display: 'flex',
  gap: vars.spacing['2'],
  justifyContent: 'flex-end',
  marginTop: vars.spacing['4'],
});

export const noActionsMessage = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  textAlign: 'center',
  padding: vars.spacing['3'],
});
