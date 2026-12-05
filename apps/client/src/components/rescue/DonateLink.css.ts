import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

// A link styled like the outline Button (a real <a>, so it can open a new tab
// and be announced as a link rather than a button inside a link).
export const donateLink = style({
  '@media': {
    '(hover: hover)': {
      ':hover': {
        background: vars.colors.primaryBgSubtle,
        borderColor: vars.colors.primaryBorderSubtle,
      },
    },
  },
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: vars.spacing['2'],
  minHeight: vars.spacing['5'],
  paddingTop: vars.spacing['2'],
  paddingBottom: vars.spacing['2'],
  paddingLeft: vars.spacing['3'],
  paddingRight: vars.spacing['3'],
  fontFamily: vars.typography.family.sans,
  fontSize: vars.typography.size.base,
  fontWeight: vars.typography.weight.medium,
  color: vars.colors.primaryActive,
  textDecoration: 'none',
  background: 'transparent',
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.lg,
  ':focus-visible': {
    outline: `${vars.border.width.base} solid ${vars.border.color.focus}`,
    outlineOffset: vars.border.focusOffset,
    boxShadow: vars.shadows.focus,
  },
});
