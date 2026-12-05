import { recipe } from '@vanilla-extract/recipes';
import { globalStyle, style } from '@vanilla-extract/css';

import { vars } from '../../styles/theme.css';

export const card = recipe({
  base: {
    position: 'relative',
    borderRadius: vars.border.radius.xl,
    transition: `all ${vars.transitions.base} ${vars.animations.easing.smooth}`,
    overflow: 'hidden',
    isolation: 'isolate',
    selectors: {
      '&:focus-visible': {
        outline: 'none',
        boxShadow: vars.shadows.focus,
        transform: 'translateY(-2px)',
      },
    },
    '@media': {
      '(prefers-reduced-motion: reduce)': {
        transition: 'none',
        selectors: {
          '&:hover': { transform: 'none' },
          '&:active': { transform: 'none' },
        },
      },
    },
  },
  variants: {
    variant: {
      default: {
        background: vars.background.surface,
        border: `1px solid ${vars.border.color.default}`,
        boxShadow: vars.shadows.base,
        backdropFilter: 'blur(10px)',
      },
      outlined: {
        background: vars.background.surface,
        border: `1px solid ${vars.border.color.default}`,
        boxShadow: 'none',
        backdropFilter: 'blur(10px)',
      },
      elevated: {
        background: vars.background.surface,
        border: 'none',
        boxShadow: vars.shadows.xl,
        backdropFilter: 'blur(10px)',
      },
      filled: {
        background: vars.background.muted,
        border: 'none',
        boxShadow: vars.shadows.base,
        backdropFilter: 'blur(10px)',
      },
      glass: {
        background: 'rgba(255, 255, 255, 0.1)',
        border: '1px solid rgba(255, 255, 255, 0.2)',
        boxShadow: vars.shadows.lg,
        backdropFilter: 'blur(20px)',
        selectors: {
          '&::before': {
            content: '""',
            position: 'absolute',
            top: '0',
            left: '0',
            right: '0',
            bottom: '0',
            background:
              'linear-gradient(135deg, rgba(255,255,255,0.1) 0%, rgba(255,255,255,0.05) 100%)',
            borderRadius: 'inherit',
            zIndex: '-1',
          },
        },
      },
    },
    padding: {
      none: { padding: 0 },
      sm: { padding: vars.spacing['2'] },
      md: { padding: vars.spacing['3'] },
      lg: { padding: vars.spacing['4'] },
    },
    clickable: {
      true: { cursor: 'pointer', userSelect: 'none' },
      false: {},
    },
    hoverable: {
      true: {
        // Hover lift only where a pointer can hover: on touch it would stick after a tap and
        // the 1.02 scale pushes a full-width card past the screen edge.
        '@media': {
          '(hover: hover)': {
            selectors: {
              '&:hover': { transform: 'translateY(-4px) scale(1.02)', boxShadow: vars.shadows.xl },
            },
          },
        },
        selectors: {
          '&:active': { transform: 'translateY(-2px) scale(1.01)', boxShadow: vars.shadows.xl },
        },
      },
      false: {},
    },
    bordered: {
      true: { border: `1px solid ${vars.border.color.muted}` },
      false: {},
    },
  },
  defaultVariants: {
    variant: 'default',
    padding: 'md',
    clickable: false,
    hoverable: false,
    bordered: false,
  },
});

const cardHeaderBase = style({
  paddingTop: vars.spacing['3'],
  paddingLeft: vars.spacing['3'],
  paddingRight: vars.spacing['3'],
  paddingBottom: '0',
  marginBottom: vars.spacing['3'],
});
globalStyle(
  `${cardHeaderBase} h1, ${cardHeaderBase} h2, ${cardHeaderBase} h3, ${cardHeaderBase} h4, ${cardHeaderBase} h5, ${cardHeaderBase} h6`,
  {
    marginBottom: vars.spacing['2'],
    color: vars.text.primary,
    fontWeight: vars.typography.weight.semibold,
  }
);
globalStyle(`${cardHeaderBase} p`, { color: vars.text.secondary, marginBottom: '0' });

export const cardHeader = recipe({
  base: cardHeaderBase,
  variants: {
    bordered: {
      true: {
        borderBottom: `1px solid ${vars.border.color.muted}`,
        paddingBottom: vars.spacing['3'],
      },
      false: {},
    },
  },
  defaultVariants: { bordered: false },
});

export const cardContent = style({
  flex: '1',
  color: vars.text.secondary,
  lineHeight: vars.typography.lineHeight.relaxed,
});

export const cardFooter = recipe({
  base: {
    paddingLeft: vars.spacing['3'],
    paddingRight: vars.spacing['3'],
    paddingBottom: vars.spacing['3'],
    paddingTop: '0',
    marginTop: vars.spacing['3'],
    display: 'flex',
    flexWrap: 'wrap',
    gap: vars.spacing['2'],
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  variants: {
    bordered: {
      true: {
        borderTop: `1px solid ${vars.border.color.muted}`,
        paddingTop: vars.spacing['3'],
      },
      false: {},
    },
  },
  defaultVariants: { bordered: false },
});
