import { style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

// The full step list is hidden on phones; the compact line replaces it.
export const progressContainer = style({
  marginBottom: vars.spacing['6'],
  '@media': {
    [media.down('md')]: {
      display: 'none',
    },
  },
});

export const compactProgress = style({
  display: 'none',
  margin: `0 0 ${vars.spacing['4']} 0`,
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.secondary,
  '@media': {
    [media.down('md')]: {
      display: 'block',
    },
  },
});
