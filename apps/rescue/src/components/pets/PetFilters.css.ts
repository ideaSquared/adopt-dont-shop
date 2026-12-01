import { globalStyle, style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const filtersContainer = style({
  padding: vars.spacing['3'],
  marginBottom: 0,
  background: vars.background.surface,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.base,
});

export const filtersHeader = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  marginBottom: vars.spacing['3'],
});

globalStyle(`${filtersHeader} h3`, {
  margin: 0,
  color: vars.text.primary,
  fontSize: vars.typography.size.xl,
  fontWeight: vars.typography.weight.semibold,
});

export const filtersGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
  gap: vars.spacing['3'],
  '@media': {
    [media.down('md')]: {
      gridTemplateColumns: '1fr',
      gap: vars.spacing['2'],
    },
  },
});

export const filterGroup = style({});

globalStyle(`${filterGroup} .label`, {
  display: 'block',
  marginBottom: vars.spacing['2'],
  fontWeight: vars.typography.weight.medium,
  fontSize: vars.typography.size.sm,
  color: vars.text.primary,
});

globalStyle(`${filterGroup} select`, {
  width: '100%',
  padding: vars.spacing['2'],
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.sm,
  fontSize: vars.typography.size.sm,
  fontFamily: 'inherit',
  background: vars.background.surface,
});

export const filterActions = style({
  display: 'flex',
  gap: vars.spacing['3'],
  marginTop: vars.spacing['3'],
  paddingTop: vars.spacing['3'],
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  '@media': {
    [media.down('md')]: {
      flexDirection: 'column',
      gap: vars.spacing['2'],
    },
  },
});
