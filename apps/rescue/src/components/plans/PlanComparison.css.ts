import { style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

// Tighter on a phone so the table fits without sideways scrolling; if a very
// narrow screen still cannot fit it, it scrolls instead of squashing columns.
export const scroller = style({
  overflowX: 'auto',
});

export const table = style({
  width: '100%',
  borderCollapse: 'collapse',
  color: vars.text.primary,
  fontSize: vars.typography.size.base,
  '@media': {
    [media.down('md')]: {
      fontSize: vars.typography.size.sm,
    },
  },
});

export const cell = style({
  padding: `${vars.spacing['3']} ${vars.spacing['4']}`,
  textAlign: 'left',
  borderBottom: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  '@media': {
    [media.down('md')]: {
      padding: `${vars.spacing['2']} ${vars.spacing['1']}`,
    },
  },
});

export const planHeading = style([
  cell,
  {
    fontSize: vars.typography.size.lg,
    fontWeight: vars.typography.weight.semibold,
    verticalAlign: 'bottom',
    '@media': {
      [media.down('md')]: {
        fontSize: vars.typography.size.sm,
      },
    },
  },
]);

export const rowHeading = style([
  cell,
  {
    fontWeight: vars.typography.weight.medium,
    color: vars.text.secondary,
  },
]);

export const currentColumn = style({
  backgroundColor: vars.colors.primaryBgSubtle,
});

export const currentLabel = style({
  display: 'block',
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.normal,
  color: vars.text.secondary,
});

// Phone layout: one stacked card per plan instead of the table.
export const cardList = style({
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'grid',
  gap: vars.spacing['3'],
});

export const planCard = style({
  padding: vars.spacing['3'],
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.lg,
  background: vars.background.surface,
});

export const currentCard = style({
  borderColor: vars.colors.primary,
  backgroundColor: vars.colors.primaryBgSubtle,
});

export const planCardTitle = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: vars.spacing['2'],
  margin: 0,
  marginBottom: vars.spacing['2'],
  fontSize: vars.typography.size.lg,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
});

export const currentBadge = style({
  padding: `${vars.spacing['1']} ${vars.spacing['2']}`,
  borderRadius: vars.border.radius.pill,
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.medium,
  color: vars.text.inverse,
  backgroundColor: vars.colors.primary,
});

export const planCardRows = style({
  margin: 0,
  display: 'grid',
  gap: vars.spacing['2'],
});

export const planCardRow = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'baseline',
  gap: vars.spacing['3'],
  paddingTop: vars.spacing['2'],
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
});

export const planCardLabel = style({
  color: vars.text.secondary,
  fontSize: vars.typography.size.sm,
});

export const planCardValue = style({
  margin: 0,
  color: vars.text.primary,
  fontWeight: vars.typography.weight.medium,
  textAlign: 'right',
});
