import { style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const step = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['4'],
  background: vars.background.surface,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.lg,
  padding: vars.spacing['5'],
  marginBottom: vars.spacing['5'],
  '@media': {
    [media.down('md')]: {
      padding: vars.spacing['3'],
    },
  },
});

export const title = style({
  fontSize: vars.typography.size.xl,
  color: vars.text.primary,
  margin: 0,
});

export const text = style({
  color: vars.text.primary,
  margin: 0,
});

export const hint = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  margin: 0,
});

export const agreement = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
  maxHeight: '60vh',
  overflowY: 'auto',
  padding: vars.spacing['3'],
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.base,
  color: vars.text.primary,
  overflowWrap: 'anywhere',
  ':focus-visible': {
    outline: `${vars.border.width.thick} solid ${vars.border.color.focus}`,
    outlineOffset: vars.border.focusOffset,
  },
});

export const agreementTitle = style({
  fontSize: vars.typography.size.lg,
  fontWeight: vars.typography.weight.semibold,
  margin: 0,
});

export const agreementHeading = style({
  fontSize: vars.typography.size.base,
  fontWeight: vars.typography.weight.semibold,
  margin: 0,
});

export const agreementParagraph = style({
  // The signed PDF keeps single line breaks inside a paragraph.
  whiteSpace: 'pre-wrap',
  margin: 0,
});

export const form = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const actions = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.spacing['2'],
});
