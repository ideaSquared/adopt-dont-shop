import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const modalContent = style({
  padding: vars.spacing['4'],
  maxWidth: '500px',
});

export const title = style({
  color: vars.text.primary,
  marginBottom: vars.spacing['3'],
  fontSize: vars.typography.size['2xl'],
});

export const description = style({
  color: vars.text.secondary,
  marginBottom: vars.spacing['4'],
  lineHeight: vars.typography.lineHeight.relaxed,
});

export const reasonSection = style({
  marginBottom: vars.spacing['4'],
});

export const label = style({
  display: 'block',
  fontWeight: vars.typography.weight.medium,
  color: vars.text.primary,
  marginBottom: vars.spacing['2'],
});

export const textArea = style({
  width: '100%',
  minHeight: '100px',
  padding: vars.spacing['3'],
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.base,
  fontFamily: 'inherit',
  fontSize: vars.typography.size.sm,
  resize: 'vertical',
  ':focus-visible': {
    outline: `${vars.border.width.base} solid ${vars.border.color.focus}`,
    outlineOffset: vars.border.focusOffset,
    borderColor: vars.colors.primary,
  },
});

export const actionButtons = style({
  display: 'flex',
  gap: vars.spacing['3'],
  justifyContent: 'flex-end',
});

export const warningText = style({
  marginBottom: vars.spacing['4'],
});

export const charCounter = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.secondary,
  textAlign: 'right',
  marginTop: vars.spacing['1'],
});

export const errorAlert = style({
  marginBottom: vars.spacing['3'],
});

export const dangerButton = style({
  backgroundColor: vars.colors.danger,
  borderColor: vars.colors.danger,
  color: vars.text.inverse,
});

export const buttonSpinner = style({
  marginRight: vars.spacing['2'],
});
