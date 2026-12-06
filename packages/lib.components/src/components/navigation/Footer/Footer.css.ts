import { style } from '@vanilla-extract/css';

import { media } from '../../../styles/breakpoints';
import { darkThemeClass, vars } from '../../../styles/theme.css';

// Phone-width screens with a finger, not a mouse: only there do the links grow to a 44px target.
const PHONE_TOUCH = `${media.down('md')} and (pointer: coarse)`;

export const footer = style({
  background: vars.background.surface,
  borderTop: `1px solid ${vars.border.color.default}`,
  paddingTop: vars.spacing['5'],
  paddingBottom: vars.spacing['5'],
  marginTop: 'auto',
  selectors: {
    [`:is(html.${darkThemeClass}) &`]: {
      background: vars.background.body,
    },
  },
});

export const footerContainer = style({
  maxWidth: '1200px',
  margin: '0 auto',
  paddingLeft: vars.spacing['3'],
  paddingRight: vars.spacing['3'],
  textAlign: 'center',
});

export const footerText = style({
  margin: '0',
  color: vars.text.secondary,
  fontSize: vars.typography.size.sm,
});

export const footerLinks = style({
  display: 'flex',
  flexWrap: 'wrap',
  justifyContent: 'center',
  columnGap: vars.spacing['4'],
  rowGap: vars.spacing['2'],
  marginBottom: vars.spacing['3'],
  '@media': {
    // The links are 44px tall here, so they already keep each other apart.
    [PHONE_TOUCH]: { rowGap: 0 },
  },
});

export const footerLink = style({
  color: vars.text.secondary,
  textDecoration: 'none',
  fontSize: vars.typography.size.sm,
  selectors: {
    '&:hover': {
      color: vars.text.primary,
    },
    '&:focus-visible': {
      outline: `2px solid ${vars.border.color.focus}`,
      outlineOffset: '2px',
    },
  },
  '@media': {
    [PHONE_TOUCH]: {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: vars.size.touchTarget,
      minWidth: vars.size.touchTarget,
    },
  },
});
