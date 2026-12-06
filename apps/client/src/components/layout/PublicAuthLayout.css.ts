import { style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const shell = style({
  minHeight: ['100vh', '100dvh'],
  display: 'flex',
  flexDirection: 'column',
  background: vars.background.body,
});

export const header = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  height: '64px',
  padding: `0 ${vars.spacing['3']}`,
  borderBottom: `${vars.border.width.thin} solid ${vars.border.color.default}`,
});

export const logo = style({
  display: 'inline-flex',
  alignItems: 'center',
  textDecoration: 'none',
  ':focus-visible': {
    outline: `${vars.border.width.base} solid ${vars.border.color.focus}`,
    outlineOffset: vars.border.focusOffset,
    borderRadius: vars.border.radius.sm,
  },
});

export const switchLink = style({
  '@media': {
    '(hover: hover)': {
      ':hover': {
        textDecoration: 'underline',
      },
    },
  },
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: vars.size.touchTarget,
  // ADS-1326: primaryHover (#E11D48) measures ~4.7:1 on white but only
  // ~4.43:1 on the `normal` theme's warm-cream body — axe-core's smoke gate
  // caught it failing AA there. primaryActive (#BE123C) clears 4.5:1 with a
  // real margin (~5.9:1) on both.
  color: vars.colors.primaryActive,
  textDecoration: 'none',
  fontWeight: vars.typography.weight.medium,
  fontSize: vars.typography.size.sm,
  ':focus-visible': {
    outline: `${vars.border.width.base} solid ${vars.border.color.focus}`,
    outlineOffset: vars.border.focusOffset,
    borderRadius: vars.border.radius.sm,
  },
});

export const main = style({
  flex: 1,
  display: 'flex',
  alignItems: 'flex-start',
  justifyContent: 'center',
  padding: `${vars.spacing['5']} ${vars.spacing['3']}`,
  '@media': {
    // The auth card adds its own padding; trim this layer on phones so the form is wider.
    [media.down('sm')]: {
      padding: `${vars.spacing['4']} ${vars.spacing['2']}`,
    },
  },
});

export const footer = style({
  display: 'flex',
  justifyContent: 'center',
  padding: vars.spacing['3'],
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.default}`,
});
