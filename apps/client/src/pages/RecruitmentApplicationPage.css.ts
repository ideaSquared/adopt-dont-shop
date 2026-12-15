import { style } from '@vanilla-extract/css';

import { media, vars } from '@adopt-dont-shop/lib.components/theme';

// Vertical padding per side, so the Container keeps its horizontal gutters.
export const pageContainer = style({
  paddingTop: vars.spacing['6'],
  paddingBottom: vars.spacing['7'],
});

export const header = style({
  marginBottom: vars.spacing['4'],
});

export const spinnerWrapper = style({
  display: 'flex',
  justifyContent: 'center',
  padding: vars.spacing['6'],
});

export const panel = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['5'],
  marginTop: vars.spacing['4'],
});

export const fieldset = style({
  border: 'none',
  margin: 0,
  padding: 0,
  minWidth: 0,
});

export const legend = style({
  padding: 0,
  marginBottom: vars.spacing['2'],
  fontSize: vars.typography.size.base,
  fontWeight: vars.typography.weight.medium,
  color: vars.text.primary,
});

export const speciesGrid = style({
  display: 'grid',
  gridTemplateColumns: '1fr',
  gap: vars.spacing['2'],
  '@media': {
    [media.up('sm')]: {
      gridTemplateColumns: 'repeat(2, 1fr)',
    },
  },
});

export const errorText = style({
  marginTop: vars.spacing['2'],
  marginBottom: 0,
  fontSize: vars.typography.size.sm,
  color: vars.text.danger,
});

export const submit = style({
  alignSelf: 'stretch',
});

export const sectionTitle = style({
  margin: 0,
  fontSize: vars.typography.size.xl,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  ':focus-visible': {
    outline: `${vars.border.width.base} solid ${vars.border.color.focus}`,
    outlineOffset: vars.border.focusOffset,
  },
});

export const bodyText = style({
  margin: 0,
  color: vars.text.secondary,
});

export const backLink = style({
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: vars.size.touchTarget,
  color: vars.text.link,
  textDecoration: 'underline',
  ':focus-visible': {
    outline: `${vars.border.width.base} solid ${vars.border.color.focus}`,
    outlineOffset: vars.border.focusOffset,
  },
  '@media': {
    '(hover: hover)': {
      ':hover': { color: vars.text.linkHover },
    },
  },
});
