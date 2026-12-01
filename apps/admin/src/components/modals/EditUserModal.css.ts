import { style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const form = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['4'],
});

export const formRow = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(2, 1fr)',
  gap: vars.spacing['3'],
  '@media': {
    [media.down('sm')]: {
      gridTemplateColumns: '1fr',
    },
  },
});

export const buttonGroup = style({
  display: 'flex',
  gap: vars.spacing['2'],
  justifyContent: 'flex-end',
  paddingTop: vars.spacing['3'],
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
});
