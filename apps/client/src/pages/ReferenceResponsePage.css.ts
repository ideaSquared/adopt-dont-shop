import { style } from '@vanilla-extract/css';

import { vars } from '@adopt-dont-shop/lib.components/theme';

export const screen = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['4'],
  paddingTop: vars.spacing['2'],
  paddingBottom: vars.spacing['6'],
});

export const title = style({
  margin: 0,
  fontSize: vars.typography.size['2xl'],
  fontWeight: vars.typography.weight.bold,
  lineHeight: vars.typography.lineHeight.tight,
  color: vars.text.primary,
  ':focus-visible': {
    outline: `${vars.border.width.base} solid ${vars.border.color.focus}`,
    outlineOffset: vars.border.focusOffset,
  },
});

export const text = style({
  margin: 0,
  maxWidth: '65ch',
  color: vars.text.primary,
});

export const notice = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
  padding: vars.spacing['3'],
  borderRadius: vars.border.radius.lg,
  background: vars.background.muted,
});

export const noticeTitle = style({
  margin: 0,
  fontSize: vars.typography.size.lg,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
});

export const link = style({
  color: vars.text.link,
  textDecoration: 'underline',
  ':focus-visible': {
    outline: `${vars.border.width.base} solid ${vars.border.color.focus}`,
    outlineOffset: vars.border.focusOffset,
  },
});

export const form = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['5'],
});

export const hint = style({
  marginTop: 0,
  marginBottom: vars.spacing['2'],
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
});

export const duration = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(2, minmax(0, 8rem))',
  gap: vars.spacing['3'],
});

export const retry = style({
  alignSelf: 'flex-start',
});
