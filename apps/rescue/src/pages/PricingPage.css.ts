import { style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const page = style({
  display: 'grid',
  gap: vars.spacing['5'],
  maxWidth: '960px',
  margin: `${vars.spacing['5']} auto`,
  padding: `0 ${vars.spacing['3']}`,
});

export const card = style({
  display: 'grid',
  gap: vars.spacing['4'],
  backgroundColor: vars.background.surface,
  borderRadius: vars.border.radius.lg,
  padding: vars.spacing['6'],
  boxShadow: vars.shadows.base,
  '@media': {
    // 48px each side left only ~230px of a 360px phone for the content.
    [media.down('md')]: {
      padding: vars.spacing['3'],
    },
  },
});

export const title = style({
  margin: 0,
  fontSize: vars.typography.size['3xl'],
  fontWeight: vars.typography.weight.bold,
  color: vars.text.primary,
});

export const lead = style({
  margin: 0,
  color: vars.text.secondary,
  fontSize: vars.typography.size.lg,
});

export const actions = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.spacing['3'],
});
