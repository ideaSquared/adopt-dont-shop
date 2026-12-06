import { style, styleVariants } from '@vanilla-extract/css';

import { media } from '../../../styles/breakpoints';
import { vars } from '../../../styles/theme.css';

export const region = style({
  position: 'sticky',
  top: 0,
  zIndex: vars.zIndex.sticky,
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
  padding: vars.spacing['2'],
  // Stuck to the top of the screen, so clear the status bar and notch in a standalone app.
  paddingTop: `max(${vars.spacing['2']}, env(safe-area-inset-top, 0px))`,
  paddingLeft: `max(${vars.spacing['2']}, env(safe-area-inset-left, 0px))`,
  paddingRight: `max(${vars.spacing['2']}, env(safe-area-inset-right, 0px))`,
});

const bannerBase = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
  padding: vars.spacing['3'],
  borderRadius: vars.border.radius.base,
  border: `1px solid transparent`,
  '@media': {
    [media.up('sm')]: {
      flexDirection: 'row',
      alignItems: 'center',
    },
  },
});

export const banner = styleVariants({
  // Warnings — yellow palette.
  warning: [
    bannerBase,
    {
      backgroundColor: vars.colors.warningBgSubtle,
      borderColor: vars.colors.warningBorderSubtle,
      color: vars.colors.warningTextEmphasis,
    },
  ],
  // Suspensions / bans / restrictions — red palette.
  danger: [
    bannerBase,
    {
      backgroundColor: vars.colors.dangerBgSubtle,
      borderColor: vars.colors.dangerBorderSubtle,
      color: vars.colors.dangerTextEmphasis,
    },
  ],
});

export const content = style({
  flex: 1,
  minWidth: 0,
});

export const title = style({
  margin: 0,
  fontSize: vars.typography.size.base,
  fontWeight: vars.typography.weight.semibold,
});

export const description = style({
  margin: 0,
  marginTop: vars.spacing['1'],
  fontSize: vars.typography.size.sm,
  lineHeight: vars.typography.lineHeight.snug,
});

export const expiry = style({
  margin: 0,
  marginTop: vars.spacing['1'],
  fontSize: vars.typography.size.xs,
});

export const dismissButton = style({
  alignSelf: 'flex-end',
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  borderRadius: vars.border.radius.base,
  border: `1px solid currentColor`,
  background: 'transparent',
  color: 'inherit',
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.medium,
  cursor: 'pointer',
  '@media': {
    [media.up('sm')]: {
      alignSelf: 'center',
    },
  },
  selectors: {
    '&:disabled': {
      opacity: 0.6,
      cursor: 'not-allowed',
    },
    '&:focus-visible': {
      outline: `2px solid currentColor`,
      outlineOffset: '2px',
    },
  },
});
