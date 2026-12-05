import { style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

// From md up the wrappers vanish (display: contents) so every field stays a
// direct item of the form grid, exactly as it was before the sections existed.
export const section = style({
  display: 'contents',
  '@media': {
    [media.down('md')]: {
      display: 'block',
      borderBottom: `${vars.border.width.thin} solid ${vars.border.color.default}`,
    },
  },
});

export const heading = style({
  display: 'none',
  margin: 0,
  '@media': {
    [media.down('md')]: {
      display: 'block',
    },
  },
});

export const toggle = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  width: '100%',
  minHeight: vars.size.touchTarget,
  padding: `${vars.spacing['2']} 0`,
  border: 'none',
  background: 'none',
  color: vars.text.primary,
  fontFamily: 'inherit',
  fontSize: vars.typography.size.lg,
  fontWeight: vars.typography.weight.semibold,
  textAlign: 'left',
  cursor: 'pointer',
});

export const chevron = recipe({
  base: {
    flexShrink: 0,
    transition: `transform ${vars.transitions.fast}`,
    '@media': {
      '(prefers-reduced-motion: reduce)': {
        transition: 'none',
      },
    },
  },
  variants: {
    open: {
      true: { transform: 'rotate(180deg)' },
      false: {},
    },
  },
});

export const body = style({
  display: 'contents',
  '@media': {
    [media.down('md')]: {
      display: 'grid',
      gap: vars.spacing['3'],
      gridTemplateColumns: 'minmax(0, 1fr)',
      paddingBottom: vars.spacing['3'],
      selectors: {
        '&[data-collapsed="true"]': {
          display: 'none',
        },
      },
    },
  },
});
