import { globalStyle, style } from '@vanilla-extract/css';

import { vars } from '@adopt-dont-shop/lib.components/theme';

export const form = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['4'],
});

export const formGroup = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

export const passwordRequirements = style({
  background: vars.background.body,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.base,
  padding: vars.spacing['3'],
  marginTop: vars.spacing['2'],
});

globalStyle(`${passwordRequirements} h4`, {
  fontSize: vars.typography.size.sm,
  color: vars.text.primary,
  margin: `0 0 ${vars.spacing['2']} 0`,
});

globalStyle(`${passwordRequirements} ul`, {
  margin: '0',
  paddingLeft: vars.spacing['4'],
  listStyle: 'disc',
});

globalStyle(`${passwordRequirements} li`, {
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
  lineHeight: vars.typography.lineHeight.normal,
});

export const backToLoginLink = style({
  '@media': {
    '(hover: hover)': {
      ':hover': {
        textDecoration: 'underline',
      },
    },
  },
  fontSize: vars.typography.size.sm,
  color: vars.colors.primary,
  textDecoration: 'none',
  textAlign: 'center',
  marginTop: vars.spacing['3'],
  display: 'block',
});

export const styledAlert = style({
  marginBottom: vars.spacing['4'],
});

export const successContainer = style({
  textAlign: 'center',
});

globalStyle(`${successContainer} p`, {
  color: vars.text.tertiary,
  lineHeight: vars.typography.lineHeight.relaxed,
  marginBottom: vars.spacing['4'],
});

globalStyle(`${successContainer} .redirect-message`, {
  fontSize: vars.typography.size.sm,
  color: vars.text.muted,
  fontStyle: 'italic',
});

export const fullWidthTopGap = style({
  marginTop: vars.spacing['3'],
});
