import { style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const stack = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['5'],
});

export const card = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
  padding: vars.spacing['5'],
  '@media': {
    [media.down('sm')]: {
      padding: vars.spacing['3'],
    },
  },
});

export const sectionTitle = style({
  fontSize: vars.typography.size.lg,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  margin: 0,
});

export const hint = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  margin: 0,
});

export const error = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.danger,
  margin: 0,
});

export const form = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const actions = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'flex-end',
  gap: vars.spacing['3'],
});

export const preview = style({
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.base,
  overflow: 'hidden',
});

export const code = style({
  fontFamily: vars.typography.family.mono,
});
