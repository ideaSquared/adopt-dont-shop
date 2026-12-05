import { style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const statsContainer = style({
  display: 'grid',
  // Two cards per row on phones: four stacked one per row pushed the list far down the page.
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  gap: vars.spacing['3'],
  marginBottom: vars.spacing['6'],
  '@media': {
    [media.up('md')]: { gridTemplateColumns: 'repeat(2, 1fr)' },
    [media.up('lg')]: { gridTemplateColumns: 'repeat(4, 1fr)' },
  },
});
