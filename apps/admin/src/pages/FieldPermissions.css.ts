import { style } from '@vanilla-extract/css';

import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const roleSelector = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.spacing['2'],
});

export const fieldName = style({
  fontFamily: vars.typography.family.mono,
  fontSize: vars.typography.size.sm,
  padding: `${vars.spacing['1']} ${vars.spacing['1']}`,
  background: vars.background.muted,
  borderRadius: vars.border.radius.sm,
});

const accessSelect = style({
  padding: `${vars.spacing['1']} ${vars.spacing['3']}`,
  borderRadius: vars.border.radius.base,
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.medium,
  cursor: 'pointer',
  '@media': {
    [media.down('sm')]: {
      minHeight: vars.size.touchTarget,
    },
  },
});

export const accessSelectWrite = style([
  accessSelect,
  {
    background: vars.colors.successBgSubtle,
    color: vars.colors.successTextEmphasis,
  },
]);

export const accessSelectRead = style([
  accessSelect,
  {
    background: vars.colors.infoBgSubtle,
    color: vars.colors.infoTextEmphasis,
  },
]);

export const accessSelectNone = style([
  accessSelect,
  {
    background: vars.colors.dangerBgSubtle,
    color: vars.colors.dangerTextEmphasis,
  },
]);

export const accessSelectDefault = style([
  accessSelect,
  {
    background: vars.background.surface,
    color: vars.text.secondary,
  },
]);
