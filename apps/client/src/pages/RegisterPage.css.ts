import { globalStyle, style } from '@vanilla-extract/css';

import { vars } from '@adopt-dont-shop/lib.components/theme';

export const loginPrompt = style({
  textAlign: 'center',
  marginTop: vars.spacing['4'],
  paddingTop: vars.spacing['4'],
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
});

globalStyle(`${loginPrompt} p`, {
  color: vars.text.tertiary,
  marginBottom: vars.spacing['2'],
});

globalStyle(`${loginPrompt} a`, {
  color: vars.colors.primaryHover,
  textDecoration: 'none',
  fontWeight: vars.typography.weight.medium,
});

globalStyle(`${loginPrompt} a:hover`, {
  '@media': {
    '(hover: hover)': {
      textDecoration: 'underline',
    },
  },
});
