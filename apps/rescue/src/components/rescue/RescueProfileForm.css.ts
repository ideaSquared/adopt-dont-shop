import { globalStyle, style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const formContainer = style({
  padding: vars.spacing['5'],
  marginBottom: vars.spacing['5'],
  '@media': {
    // The card's backdrop blur makes it the containing block for fixed children,
    // which would stop the save bar pinning to the screen.
    [media.down('md')]: {
      backdropFilter: 'none',
    },
  },
});

export const formSection = style({
  marginBottom: vars.spacing['5'],
  selectors: {
    '&:last-child': {
      marginBottom: '0',
    },
  },
});

export const sectionTitle = style({
  fontSize: vars.typography.size.lg,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  margin: `0 0 ${vars.spacing['3']} 0`,
  paddingBottom: vars.spacing['2'],
  borderBottom: `${vars.border.width.base} solid ${vars.border.color.default}`,
});

export const formRow = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 250px), 1fr))',
  gap: vars.spacing['4'],
  marginBottom: vars.spacing['4'],
});

export const formGroup = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

// On phones the buttons sit at the very bottom of a long page. While there are
// unsaved edits they are pinned to the bottom of the screen instead, and with
// nothing to save the bar is hidden. Fixed rather than sticky: the app shell's
// main area has overflow: auto, which stops sticky from pinning.
export const buttonGroup = style({
  display: 'flex',
  gap: vars.spacing['3'],
  justifyContent: 'flex-end',
  marginTop: vars.spacing['5'],
  paddingTop: vars.spacing['4'],
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  '@media': {
    [media.down('md')]: {
      position: 'fixed',
      left: 0,
      right: 0,
      bottom: 0,
      marginTop: 0,
      padding: `${vars.spacing['3']} calc(${vars.spacing['3']} + env(safe-area-inset-right, 0px)) calc(${vars.spacing['3']} + env(safe-area-inset-bottom, 0px)) calc(${vars.spacing['3']} + env(safe-area-inset-left, 0px))`,
      background: vars.background.surface,
      zIndex: vars.zIndex.sticky,
      boxShadow: vars.shadows.base,
      selectors: {
        '&[data-unsaved="false"]': {
          display: 'none',
        },
      },
    },
  },
});

globalStyle(`${buttonGroup} > button`, {
  '@media': {
    [media.down('md')]: {
      flex: 1,
    },
  },
});

// Room under the form so the pinned bar never covers the last field.
export const formWithSaveBar = style({
  '@media': {
    [media.down('md')]: {
      paddingBottom: `calc(${vars.size.touchTarget} + ${vars.spacing['6']})`,
    },
  },
});

export const formGroupFullWidth = style({
  gridColumn: '1 / -1',
});
