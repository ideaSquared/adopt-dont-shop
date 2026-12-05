import { style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const headerActions = style({
  display: 'flex',
  gap: vars.spacing['3'],
  alignItems: 'center',
  '@media': {
    [media.down('md')]: {
      width: '100%',
      justifyContent: 'stretch',
    },
  },
});

export const filtersContainer = style({
  margin: 0,
});

export const statusFilterSection = style({
  marginBottom: vars.spacing['3'],
});

export const advancedFiltersSection = style({
  margin: 0,
});

export const mainContent = style({
  margin: 0,
  padding: 0,
});

export const statsContainer = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
  gap: vars.spacing['3'],
  '@media': {
    [media.down('md')]: {
      // Two cards per row: five stats stacked one per row pushed the pets ~1900px down.
      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
      gap: vars.spacing['2'],
    },
  },
});

export const resultCount = style({
  margin: 0,
  color: vars.text.secondary,
  fontSize: vars.typography.size.sm,
});
