import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

// Scrolls sideways on a narrow screen instead of squashing three columns.
export const scroller = style({
  overflowX: 'auto',
});

export const table = style({
  width: '100%',
  borderCollapse: 'collapse',
  color: vars.text.primary,
  fontSize: vars.typography.size.base,
});

export const cell = style({
  padding: `${vars.spacing['3']} ${vars.spacing['4']}`,
  textAlign: 'left',
  borderBottom: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
});

export const planHeading = style([
  cell,
  {
    fontSize: vars.typography.size.lg,
    fontWeight: vars.typography.weight.semibold,
    verticalAlign: 'bottom',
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
