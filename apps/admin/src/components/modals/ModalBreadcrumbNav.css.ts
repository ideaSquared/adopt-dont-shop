import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const wrapper = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: vars.spacing['3'],
  padding: `${vars.spacing['2']} 0 ${vars.spacing['3']} 0`,
  borderBottom: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  marginBottom: vars.spacing['3'],
});

export const breadcrumb = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['1'],
  flexWrap: 'wrap',
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
  minWidth: 0,
});

export const segmentLink = style({
  color: vars.text.secondary,
  textDecoration: 'none',
  borderRadius: vars.border.radius.sm,
  padding: `${vars.spacing['1']} ${vars.spacing['1']}`,
  '@media': {
    '(hover: hover)': {
      selectors: {
        '&:hover': {
          color: vars.text.primary,
          textDecoration: 'underline',
        },
      },
    },
  },
  ':focus-visible': {
    outline: `${vars.border.width.base} solid ${vars.border.color.focus}`,
    outlineOffset: vars.border.focusOffset,
  },
});

export const segmentCurrent = style({
  color: vars.text.primary,
  fontWeight: vars.typography.weight.semibold,
});

export const separator = style({
  color: vars.text.tertiary,
  userSelect: 'none',
});

export const navButtons = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['1'],
  flexShrink: 0,
});
