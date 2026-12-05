import { globalStyle, style } from '@vanilla-extract/css';

import { vars } from '@adopt-dont-shop/lib.components/theme';

export const helperText = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
  lineHeight: vars.typography.lineHeight.normal,
  marginTop: vars.spacing['2'],
});

globalStyle(`${helperText} strong`, {
  color: vars.text.secondary,
});

export const manageCookies = style({
  textAlign: 'center',
  marginTop: vars.spacing['3'],
  paddingTop: vars.spacing['3'],
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.default}`,
});

// The sign-in form's links (Forgot your password?, Register your rescue) are 17-22px tall by
// default; give them a full touch target.
export const authLinks = style({});

globalStyle(`${authLinks} a`, {
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: vars.size.touchTarget,
});
