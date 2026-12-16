import { globalStyle, style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const panel = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const filtersGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
  gap: vars.spacing['3'],
});

export const list = style({
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const card = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
  padding: vars.spacing['4'],
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.lg,
  background: vars.background.surface,
});

export const cardHeader = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: vars.spacing['2'],
});

export const cardTitle = style({
  margin: 0,
  fontSize: vars.typography.size.lg,
});

export const meta = style({
  margin: 0,
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
});

export const answers = style({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: vars.spacing['1'],
  margin: 0,
  overflowWrap: 'anywhere',
  '@media': {
    // Question and answer side by side once there is room; stacked on a phone.
    [media.up('md')]: {
      gridTemplateColumns: 'minmax(10rem, max-content) minmax(0, 1fr)',
      columnGap: vars.spacing['4'],
    },
  },
});

globalStyle(`${answers} dt`, { fontWeight: vars.typography.weight.semibold });
globalStyle(`${answers} dd`, { margin: 0 });

export const actions = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.spacing['2'],
  justifyContent: 'flex-end',
});
