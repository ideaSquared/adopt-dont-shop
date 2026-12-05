import { style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const controlsContainer = style({
  display: 'flex',
  justifyContent: 'center',
  alignItems: 'flex-start',
  gap: vars.spacing['3'],
  padding: `${vars.spacing['3']} ${vars.spacing['3']}`,
  '@media': {
    [media.down('sm')]: {
      gap: vars.spacing['2'],
      padding: `${vars.spacing['3']} ${vars.spacing['2']}`,
    },
  },
});

export const controlItem = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: vars.spacing['1'],
});

// Visible text so the icon-only buttons are understandable without a hover tooltip.
export const controlLabel = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.secondary,
  lineHeight: 1.2,
  whiteSpace: 'nowrap',
});

export const actionButton = recipe({
  base: {
    border: 'none',
    borderRadius: vars.border.radius.pill,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    transition: `transform ${vars.transitions.fast}, box-shadow ${vars.transitions.fast}, background-color ${vars.transitions.fast}`,
    background: vars.background.surface,
    fontSize: vars.typography.size['2xl'],
    flexShrink: 0,
    ':disabled': {
      opacity: 0.4,
      cursor: 'not-allowed',
    },
    ':focus-visible': {
      outline: `${vars.border.width.base} solid ${vars.border.color.focus}`,
      outlineOffset: vars.border.focusOffset,
    },
    selectors: {
      '&:not(:disabled):active': {
        transform: 'translateY(0) scale(0.95)',
      },
    },
    '@media': {
      '(hover: hover)': {
        selectors: {
          '&:not(:disabled):hover': {
            transform: 'translateY(-3px)',
          },
        },
      },
      '(prefers-reduced-motion: reduce)': { transition: 'none' },
    },
  },
  variants: {
    variant: {
      undo: {
        '@media': {
          '(hover: hover)': {
            selectors: {
              '&:not(:disabled):hover': {
                boxShadow: vars.shadows.lg,
                background: vars.colors.warningBgSubtle,
              },
            },
          },
        },
        width: '48px',
        height: '48px',
        color: vars.colors.warning,
        boxShadow: vars.shadows.base,
        fontSize: vars.typography.size.xl,
      },
      pass: {
        '@media': {
          '(hover: hover)': {
            selectors: {
              '&:not(:disabled):hover': {
                boxShadow: vars.shadows.xl,
                background: vars.colors.dangerBgSubtle,
              },
            },
          },
        },
        width: '64px',
        height: '64px',
        color: vars.colors.danger,
        boxShadow: vars.shadows.lg,
        fontSize: vars.typography.size['3xl'],
      },
      info: {
        '@media': {
          '(hover: hover)': {
            selectors: {
              '&:not(:disabled):hover': {
                boxShadow: vars.shadows.lg,
                background: vars.colors.secondaryBgSubtle,
              },
            },
          },
        },
        width: '48px',
        height: '48px',
        color: vars.colors.secondary,
        boxShadow: vars.shadows.base,
        fontSize: vars.typography.size.xl,
      },
      super: {
        '@media': {
          '(hover: hover)': {
            selectors: {
              '&:not(:disabled):hover': {
                boxShadow: vars.shadows.lg,
                background: vars.colors.infoBgSubtle,
              },
            },
          },
        },
        width: '48px',
        height: '48px',
        color: vars.colors.accentSky,
        boxShadow: vars.shadows.base,
        fontSize: vars.typography.size.xl,
      },
      like: {
        '@media': {
          '(hover: hover)': {
            selectors: {
              '&:not(:disabled):hover': {
                boxShadow: vars.shadows.xl,
                background: vars.colors.successBgSubtle,
              },
            },
          },
        },
        width: '64px',
        height: '64px',
        color: vars.colors.success,
        boxShadow: vars.shadows.lg,
        fontSize: vars.typography.size['3xl'],
      },
    },
  },
  defaultVariants: { variant: 'like' },
});

export const buttonIcon = style({
  fontSize: 'inherit',
  lineHeight: 1,
  display: 'flex',
});
