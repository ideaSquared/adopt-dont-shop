import { style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const banner = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: vars.spacing['3'],
  padding: `${vars.spacing['3']} ${vars.spacing['4']}`,
  marginBottom: vars.spacing['4'],
  background: vars.background.surface,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.base,
  '@media': {
    [media.down('sm')]: {
      flexDirection: 'column',
      alignItems: 'stretch',
    },
  },
});

export const message = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
});

export const title = style({
  fontSize: vars.typography.size.base,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
});

export const timestamp = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.secondary,
});

export const actions = style({
  display: 'flex',
  gap: vars.spacing['2'],
});
