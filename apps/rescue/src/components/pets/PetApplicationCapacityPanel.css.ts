import { style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const panel = style({
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.base,
  background: vars.background.muted,
  padding: vars.spacing['3'],
  marginBottom: vars.spacing['4'],
});

export const heading = style({
  margin: 0,
  marginBottom: vars.spacing['2'],
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
});

export const stats = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(3, 1fr)',
  gap: vars.spacing['3'],
  margin: 0,
  '@media': {
    [media.down('md')]: {
      gridTemplateColumns: '1fr',
    },
  },
});

export const statLabel = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.secondary,
});

export const statValue = style({
  margin: 0,
  fontSize: vars.typography.size.base,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
});
