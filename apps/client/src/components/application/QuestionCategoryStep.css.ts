import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const stepContainer = style({
  maxWidth: '640px',
});

export const stepTitle = style({
  fontSize: vars.typography.size['2xl'],
  color: vars.text.primary,
  margin: `0 0 ${vars.spacing['2']} 0`,
});

export const stepDescription = style({
  color: vars.text.secondary,
  margin: `0 0 ${vars.spacing['5']} 0`,
});

export const requiredNote = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.secondary,
  margin: `0 0 ${vars.spacing['4']} 0`,
});

export const errorSummary = style({
  border: `${vars.border.width.thin} solid ${vars.colors.danger}`,
  background: vars.colors.dangerBgSubtle,
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  borderRadius: vars.border.radius.base,
  margin: `0 0 ${vars.spacing['4']} 0`,
  color: vars.colors.dangerActive,
});

export const visuallyHidden = style({
  position: 'absolute',
  width: '1px',
  height: '1px',
  padding: 0,
  margin: 0,
  overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
  border: 0,
});
