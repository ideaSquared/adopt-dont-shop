import { style } from '@vanilla-extract/css';

import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const statsBar = style({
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

export const ticketInfo = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
});

export const ticketSubject = style({
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
});

export const ticketMeta = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
});

export const replyCount = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
  color: vars.text.tertiary,
});
