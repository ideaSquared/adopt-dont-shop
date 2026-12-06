import { style } from '@vanilla-extract/css';

import { media, vars } from '@adopt-dont-shop/lib.components/theme';

// Bottom-aligned so the Export button keeps its own height beside the
// labelled time-range select instead of stretching to match it.
export const headerActions = style({
  display: 'flex',
  alignItems: 'flex-end',
  gap: vars.spacing['2'],
  '@media': {
    // The select and the Export button do not fit side by side on a narrow
    // phone; wrap rather than squeeze the button until its label is clipped.
    [media.down('sm')]: {
      flexWrap: 'wrap',
    },
  },
});

export const statsGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
  gap: vars.spacing['3'],
  marginBottom: vars.spacing['3'],
  '@media': {
    // Two compact columns on a phone instead of one tall card per row.
    [media.down('sm')]: {
      gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
    },
  },
});

export const analyticsGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(500px, 1fr))',
  gap: vars.spacing['4'],
  // The 500px minimum overflows phones; drop to a single full-width column.
  '@media': {
    [media.down('md')]: {
      gridTemplateColumns: '1fr',
    },
  },
});

export const chartCard = style({
  minHeight: '350px',
});

export const chartContainer = style({
  width: '100%',
  height: '280px',
  marginTop: vars.spacing['3'],
  position: 'relative',
});

export const barChart = style({
  display: 'flex',
  alignItems: 'flex-end',
  height: '100%',
  gap: vars.spacing['2'],
  padding: `${vars.spacing['3']} 0`,
  '@media': {
    // Room under the bars for a two-line label ("08" over "Jan").
    [media.down('sm')]: {
      paddingBottom: vars.spacing['6'],
    },
  },
});

export const bar = style({
  flex: 1,
  borderRadius: `${vars.border.radius.base} ${vars.border.radius.base} 0 0`,
  position: 'relative',
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'flex-end',
  alignItems: 'center',
  transition: `opacity ${vars.transitions.base}, transform ${vars.transitions.base}`,
  '@media': {
    '(prefers-reduced-motion: reduce)': {
      transition: 'none',
    },
    '(hover: hover)': {
      selectors: {
        '&:hover': {
          opacity: 0.8,
          transform: 'translateY(-4px)',
        },
      },
    },
  },
  cursor: 'pointer',
});

export const barSuccess = style({
  background: vars.colors.success,
});

export const barLabel = style({
  position: 'absolute',
  bottom: '-30px',
  fontSize: vars.typography.size.xs,
  color: vars.text.tertiary,
  fontWeight: vars.typography.weight.medium,
  whiteSpace: 'nowrap',
  '@media': {
    // A dozen bars are about 20px wide on a phone, so a one-line "08 Jan" label
    // runs into its neighbours. Wrap it inside its bar ("08" over "Jan").
    [media.down('sm')]: {
      whiteSpace: 'normal',
      width: '100%',
      textAlign: 'center',
      lineHeight: 1.2,
      bottom: '-44px',
    },
  },
});

export const barValue = style({
  position: 'absolute',
  top: '-30px',
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
});

export const pieChartContainer = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  height: '100%',
  gap: vars.spacing['5'],
});

export const pieChart = style({
  width: '200px',
  height: '200px',
});

export const pieLegend = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

export const legendItem = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
});

export const legendColor = style({
  width: '16px',
  height: '16px',
  borderRadius: vars.border.radius.sm,
  flexShrink: 0,
});

export const legendLabel = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  flex: 1,
});

export const legendValue = style({
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
});

export const topItemsList = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
  marginTop: vars.spacing['3'],
});

export const topItem = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  padding: vars.spacing['3'],
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.base,
  transition: `background-color ${vars.transitions.fast}, border-color ${vars.transitions.fast}`,
  '@media': {
    '(prefers-reduced-motion: reduce)': {
      transition: 'none',
    },
    '(hover: hover)': {
      selectors: {
        '&:hover': {
          background: vars.background.body,
          borderColor: vars.border.color.muted,
        },
      },
    },
  },
});

export const topItemRank = style({
  width: '32px',
  height: '32px',
  borderRadius: vars.border.radius.base,
  background: vars.colors.gradientPrimary,
  color: vars.background.surface,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  fontWeight: vars.typography.weight.bold,
  fontSize: vars.typography.size.sm,
  flexShrink: 0,
});

export const topItemInfo = style({
  flex: 1,
  marginLeft: vars.spacing['3'],
});

export const topItemName = style({
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  fontSize: vars.typography.size.sm,
});

export const topItemMeta = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.tertiary,
  marginTop: vars.spacing['1'],
});

export const topItemValue = style({
  fontSize: vars.typography.size.lg,
  fontWeight: vars.typography.weight.bold,
  color: vars.text.primary,
});

// Clamp the shared SearchToolbar to a compact width so the single time-range
// select sits inline in the header next to the Export button rather than the
// toolbar's default full width. maxWidth (not width) avoids any CSS
// source-order fight with the toolbar's own `width: 100%`. In the header the
// toolbar's bordered panel only boxes one select (which then overflowed it),
// so drop the panel chrome here; '&&' outranks the toolbar's own class.
export const headerFilter = style({
  maxWidth: '220px',
  selectors: {
    '&&': {
      padding: 0,
      background: 'transparent',
      border: 'none',
    },
  },
});

// Matches the 2.5rem select beside it; '&&' outranks the Button size class.
export const exportButton = style({
  selectors: {
    '&&': {
      boxSizing: 'border-box',
      height: '2.5rem',
      whiteSpace: 'nowrap',
    },
  },
});

export const exportIcon = style({
  marginRight: vars.spacing['2'],
});

export const barLabelCapitalize = style({
  textTransform: 'capitalize',
});
