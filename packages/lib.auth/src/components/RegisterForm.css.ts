import { globalStyle, style } from '@vanilla-extract/css';

import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const form = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['4'],
});

export const formRow = style({
  display: 'grid',
  gridTemplateColumns: '1fr 1fr',
  gap: vars.spacing['3'],
  '@media': {
    [media.down('md')]: {
      gridTemplateColumns: '1fr',
    },
  },
});

export const formGroup = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

export const styledAlert = style({
  marginBottom: vars.spacing['3'],
});

export const passwordRequirements = style({
  fontSize: '0.8rem',
  color: vars.text.secondary,
  marginTop: vars.spacing['2'],
});

export const passwordRequirementsList = style({
  margin: `${vars.spacing['2']} 0 0 ${vars.spacing['3']}`,
  padding: '0',
  listStyle: 'none',
});

export const requirementItem = style({
  marginBottom: vars.spacing['1'],
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
  transition: 'color 0.2s ease',
});

// Text colours meet 4.5:1 on the white card (the old #10b981 / #ef4444 were ~2.5:1 / 3.8:1),
// which matters now that the list is visible before anything is typed.
export const requirementItemValid = style({
  color: vars.colors.successTextEmphasis,
});

export const requirementItemInvalid = style({
  color: vars.colors.dangerTextEmphasis,
});

export const checkIcon = style({
  width: '14px',
  height: '14px',
  borderRadius: vars.border.radius.pill,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  fontSize: '10px',
  transition: 'all 0.2s ease',
});

export const checkIconValid = style({
  backgroundColor: vars.colors.successActive,
  color: 'white',
});

export const checkIconInvalid = style({
  backgroundColor: vars.border.color.default,
  color: vars.text.disabled,
});

export const termsCheckbox = style({
  display: 'flex',
  alignItems: 'flex-start',
  gap: vars.spacing['2'],
  margin: `${vars.spacing['3']} 0`,
});

export const termsCheckboxLabel = style({
  fontSize: '0.9rem',
  color: vars.text.secondary,
  lineHeight: vars.typography.lineHeight.snug,
});

globalStyle(`${termsCheckboxLabel} a`, {
  // Same fix as LoginForm's forgotPasswordLink: #667eea is ~3.7:1 on white.
  color: vars.colors.primaryActive,
  textDecoration: 'none',
});

globalStyle(`${termsCheckboxLabel} a:hover`, {
  textDecoration: 'underline',
});
