import { style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const container = style({
  display: 'flex',
  gap: vars.spacing['2'],
  alignItems: 'center',
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  background: vars.background.muted,
  borderRadius: vars.border.radius.sm,
  flexWrap: 'wrap',
  '@media': {
    [media.down('md')]: {
      // Pinned to the bottom of the screen while rows are selected, so ticking a row
      // visibly does something where the user tapped. Fixed rather than sticky: the
      // app shell's main area has overflow: auto, which stops sticky from pinning.
      position: 'fixed',
      left: `calc(${vars.spacing['3']} + env(safe-area-inset-left, 0px))`,
      right: `calc(${vars.spacing['3']} + env(safe-area-inset-right, 0px))`,
      bottom: `calc(${vars.spacing['3']} + env(safe-area-inset-bottom, 0px))`,
      zIndex: vars.zIndex.sticky,
      maxHeight: '60vh',
      overflowY: 'auto',
      boxShadow: vars.shadows.base,
    },
  },
});

export const spacer = style({
  flex: 1,
});

export const fullWidthRow = style({
  width: '100%',
});

export const confirmRow = style({
  width: '100%',
  display: 'flex',
  gap: vars.spacing['2'],
  alignItems: 'center',
  paddingTop: vars.spacing['2'],
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  marginTop: vars.spacing['2'],
  flexWrap: 'wrap',
});

export const reasonInput = style({
  flex: 1,
  minWidth: 'min(12rem, 100%)',
  padding: `${vars.spacing['1']} ${vars.spacing['2']}`,
});

export const templateSelect = style({
  minWidth: 'min(14rem, 100%)',
});
