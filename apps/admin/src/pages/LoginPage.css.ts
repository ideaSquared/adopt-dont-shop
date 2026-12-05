import { globalStyle, style } from '@vanilla-extract/css';

import { vars } from '@adopt-dont-shop/lib.components/theme';

export const registerPrompt = style({
  textAlign: 'center',
  marginTop: vars.spacing['4'],
  paddingTop: vars.spacing['4'],
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.default}`,
});

globalStyle(`${registerPrompt} p`, {
  color: vars.text.tertiary,
  marginBottom: vars.spacing['2'],
});

globalStyle(`${registerPrompt} a`, {
  color: vars.colors.primary,
  textDecoration: 'none',
  fontWeight: vars.typography.weight.medium,
});

globalStyle(`${registerPrompt} a:hover`, {
  textDecoration: 'underline',
});

export const manageCookies = style({
  textAlign: 'center',
  marginTop: vars.spacing['3'],
});

export const helperText = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
  lineHeight: vars.typography.lineHeight.snug,
  marginTop: vars.spacing['2'],
});

globalStyle(`${helperText} strong`, {
  color: vars.text.secondary,
});

// The app names are links when their URLs are configured. Underlined, so they
// read as links even inside bold text.
globalStyle(`${helperText} a`, {
  color: vars.text.link,
  textDecoration: 'underline',
});

globalStyle(`${helperText} a strong`, {
  color: 'inherit',
});
