import { style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const stack = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['5'],
});

export const card = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
  padding: vars.spacing['5'],
  '@media': {
    [media.down('sm')]: {
      padding: vars.spacing['3'],
    },
  },
});

export const sectionTitle = style({
  fontSize: vars.typography.size.lg,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  margin: 0,
});

export const hint = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  margin: 0,
});

export const error = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.danger,
  margin: 0,
});

export const form = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const mergeFields = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: `${vars.spacing['1']} ${vars.spacing['4']}`,
  margin: 0,
  padding: 0,
  listStyle: 'none',
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
});

export const mergeFieldCode = style({
  fontFamily: vars.typography.family.mono,
  color: vars.text.primary,
});

export const actions = style({
  display: 'flex',
  justifyContent: 'flex-end',
  gap: vars.spacing['2'],
});

export const preview = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
  padding: vars.spacing['4'],
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.base,
  color: vars.text.primary,
  overflowWrap: 'anywhere',
});

export const previewTitle = style({
  fontSize: vars.typography.size.xl,
  fontWeight: vars.typography.weight.semibold,
  margin: 0,
});

export const previewHeading = style({
  fontSize: vars.typography.size.lg,
  fontWeight: vars.typography.weight.semibold,
  margin: 0,
});

export const previewParagraph = style({
  // The signed PDF keeps single line breaks inside a paragraph.
  whiteSpace: 'pre-wrap',
  margin: 0,
});

export const versions = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
  margin: 0,
  padding: 0,
  listStyle: 'none',
});

export const version = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: `${vars.spacing['1']} ${vars.spacing['3']}`,
  paddingBottom: vars.spacing['2'],
  borderBottom: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  color: vars.text.primary,
  overflowWrap: 'anywhere',
  selectors: {
    '&:last-child': {
      paddingBottom: 0,
      borderBottom: 'none',
    },
  },
});

export const versionNumber = style({
  fontWeight: vars.typography.weight.semibold,
});

export const versionDate = style({
  color: vars.text.secondary,
});
