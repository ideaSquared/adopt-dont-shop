import { globalStyle, style } from '@vanilla-extract/css';

import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const actionGroup = style({
  display: 'flex',
  gap: vars.spacing['2'],
  alignItems: 'center',
});

export const actionLabel = style({ marginInlineStart: vars.spacing['1'] });

// Row action buttons are 32px by default; give them a full touch target on phones.
globalStyle(`${actionGroup} button`, {
  '@media': {
    [media.down('sm')]: {
      minWidth: vars.size.touchTarget,
      minHeight: vars.size.touchTarget,
    },
  },
});

export const slugCell = style({
  fontFamily: vars.typography.family.mono,
  fontSize: vars.typography.size.xs,
  color: vars.text.tertiary,
});

export const capitalize = style({
  textTransform: 'capitalize',
});

export const slugInputRow = style({
  display: 'flex',
  gap: vars.spacing['2'],
  alignItems: 'center',
});
