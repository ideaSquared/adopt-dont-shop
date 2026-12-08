import { style } from '@vanilla-extract/css';

import { media, vars } from '@adopt-dont-shop/lib.components/theme';

// Vertical padding per side, so the Container keeps its horizontal gutters.
export const pageContainer = style({
  paddingTop: vars.spacing['6'],
  paddingBottom: vars.spacing['7'],
});

export const header = style({
  marginBottom: vars.spacing['5'],
});

export const spinnerWrapper = style({
  display: 'flex',
  justifyContent: 'center',
  padding: vars.spacing['6'],
});

export const panel = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['4'],
});

export const fieldset = style({
  border: 'none',
  margin: 0,
  padding: 0,
  minWidth: 0,
});

export const legend = style({
  padding: 0,
  marginBottom: vars.spacing['3'],
  fontSize: vars.typography.size.lg,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
});

export const moodGrid = style({
  display: 'grid',
  gridTemplateColumns: '1fr',
  gap: vars.spacing['3'],
  '@media': {
    [media.up('sm')]: {
      gridTemplateColumns: 'repeat(3, 1fr)',
    },
  },
});

export const moodTile = style({
  position: 'relative',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: vars.spacing['1'],
  minHeight: vars.size.touchTarget,
  padding: vars.spacing['5'],
  borderRadius: vars.border.radius.lg,
  border: `${vars.border.width.base} solid ${vars.border.color.default}`,
  background: vars.background.body,
  cursor: 'pointer',
  font: 'inherit',
  textAlign: 'center',
  transition: `background ${vars.transitions.fast}, border-color ${vars.transitions.fast}`,
  ':focus-visible': {
    outline: `${vars.border.width.base} solid ${vars.border.color.focus}`,
    outlineOffset: vars.border.focusOffset,
  },
  '@media': {
    '(hover: hover)': {
      selectors: {
        '&:hover': { background: vars.colors.primaryBgSubtle },
      },
    },
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
});

export const moodTileSelected = style({
  background: vars.colors.primaryBgSubtle,
  borderColor: vars.colors.primary,
});

export const moodLabel = style({
  fontSize: vars.typography.size.lg,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
});

export const moodHint = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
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

export const helpSection = style({
  marginTop: vars.spacing['7'],
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const helpList = style({
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

export const helpLink = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: vars.spacing['3'],
  minHeight: vars.size.touchTarget,
  padding: vars.spacing['3'],
  background: vars.background.surface,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.lg,
  color: vars.text.link,
  textDecoration: 'underline',
  selectors: {
    '&:focus-visible': {
      outline: `${vars.border.width.base} solid ${vars.border.color.focus}`,
      outlineOffset: vars.border.focusOffset,
    },
  },
  '@media': {
    '(hover: hover)': {
      selectors: {
        '&:hover': { color: vars.text.linkHover },
      },
    },
  },
});
