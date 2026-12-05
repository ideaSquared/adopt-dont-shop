import { style } from '@vanilla-extract/css';
import { media } from '../../styles/breakpoints';

// The renderer sets --report-columns on the grid and --report-span on each cell, so
// the phone layout can override the column count from CSS (inline grid rules would win).
export const grid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(var(--report-columns, 1), minmax(0, 1fr))',
  width: '100%',
  '@media': {
    [media.down('md')]: {
      gridTemplateColumns: '1fr',
    },
  },
});

export const cell = style({
  gridColumn: 'span var(--report-span, 1)',
  minWidth: 0,
  '@media': {
    [media.down('md')]: {
      gridColumn: '1 / -1',
    },
  },
});
