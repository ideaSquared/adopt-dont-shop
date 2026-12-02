import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const activityList = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

export const activityItem = style({
  display: 'flex',
  gap: vars.spacing['2'],
  padding: `${vars.spacing['2']} 0`,
  borderBottom: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  ':last-child': {
    borderBottom: 'none',
  },
});

export const activityDot = style({
  width: '8px',
  height: '8px',
  borderRadius: vars.border.radius.pill,
  background: vars.colors.primary,
  marginTop: vars.spacing['1'],
  flexShrink: 0,
});

export const activityContent = style({
  flex: 1,
  minWidth: 0,
});

export const activityDescription = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.primary,
  margin: 0,
});

export const activityMeta = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.tertiary,
  margin: `${vars.spacing['1']} 0 0 0`,
});

export const activityEmpty = style({
  padding: `${vars.spacing['5']} ${vars.spacing['3']}`,
  textAlign: 'center',
  color: vars.text.tertiary,
  fontSize: vars.typography.size.sm,
});
