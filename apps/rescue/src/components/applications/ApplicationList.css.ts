import { style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const container = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const statsSection = style({
  marginBottom: vars.spacing['3'],
});

export const filtersSection = style({
  marginBottom: vars.spacing['3'],
});

export const header = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  marginBottom: vars.spacing['3'],
});

export const headerLeft = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['3'],
});

export const headerRight = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
});

export const title = style({
  fontSize: vars.typography.size.lg,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  margin: 0,
});

export const tableContainer = style({
  background: vars.background.surface,
  boxShadow: vars.shadows.sm,
  borderRadius: vars.border.radius.base,
  overflow: 'hidden',
});

export const tableRow = style({
  cursor: 'pointer',
  selectors: {
    '&:hover': {
      background: vars.background.muted,
    },
  },
});

export const applicantInfo = style({
  display: 'flex',
  flexDirection: 'column',
});

export const applicantName = style({
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.medium,
  color: vars.text.primary,
});

export const applicantEmail = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
});

export const petInfo = style({
  display: 'flex',
  flexDirection: 'column',
});

export const petName = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.primary,
});

export const petDetails = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
});

export const progressIndicators = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['1'],
  minWidth: '200px',
});

export const progressBar = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['1'],
  flex: 1,
});

export const progressStep = recipe({
  base: {
    height: '4px',
    flex: 1,
    borderRadius: vars.border.radius.pill,
    position: 'relative',
  },
  variants: {
    status: {
      completed: {
        background: vars.colors.success,
        '::after': {
          content: "''",
          position: 'absolute',
          right: '-3px',
          top: '50%',
          transform: 'translateY(-50%)',
          width: '6px',
          height: '6px',
          borderRadius: vars.border.radius.pill,
          background: vars.colors.success,
          border: `${vars.border.width.base} solid ${vars.background.surface}`,
          boxShadow: `0 0 0 ${vars.border.width.base} ${vars.colors.success}`,
        },
      },
      current: {
        background: vars.colors.primary,
        '::after': {
          content: "''",
          position: 'absolute',
          right: '-3px',
          top: '50%',
          transform: 'translateY(-50%)',
          width: '6px',
          height: '6px',
          borderRadius: vars.border.radius.pill,
          background: vars.colors.primary,
          border: `${vars.border.width.base} solid ${vars.background.surface}`,
          boxShadow: `0 0 0 ${vars.border.width.base} ${vars.colors.primary}`,
        },
      },
      pending: {
        background: vars.border.color.default,
        '::after': {
          content: "''",
          position: 'absolute',
          right: '-3px',
          top: '50%',
          transform: 'translateY(-50%)',
          width: '6px',
          height: '6px',
          borderRadius: vars.border.radius.pill,
          background: vars.text.muted,
          border: `${vars.border.width.base} solid ${vars.background.surface}`,
        },
      },
    },
    isLast: {
      true: {
        '::after': {
          display: 'none',
        },
      },
      false: {},
    },
  },
  defaultVariants: {
    status: 'pending',
    isLast: false,
  },
});

export const progressLabel = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.secondary,
  marginLeft: vars.spacing['2'],
  whiteSpace: 'nowrap',
});

export const actionsContainer = style({
  display: 'flex',
  gap: vars.spacing['1'],
  alignItems: 'center',
});

// Visually hidden, still announced by screen readers.
export const srOnly = style({
  position: 'absolute',
  width: '1px',
  height: '1px',
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
});
