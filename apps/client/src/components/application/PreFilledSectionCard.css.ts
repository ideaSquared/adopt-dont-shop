import { style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const card = style({
  marginBottom: vars.spacing['3'],
  background: vars.background.body,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.lg,
  overflow: 'hidden',
});

export const header = style({
  '@media': {
    '(hover: hover)': {
      ':hover': {
        background: vars.background.surface,
      },
    },
  },
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['3'],
  width: '100%',
  padding: `${vars.spacing['3']} ${vars.spacing['4']}`,
  background: 'transparent',
  border: 'none',
  cursor: 'pointer',
  textAlign: 'left',
  color: vars.text.primary,
});

export const iconWrap = style({
  fontSize: vars.typography.size.xl,
  lineHeight: vars.typography.lineHeight.none,
});

export const titleWrap = style({
  flex: 1,
  minWidth: 0,
});

export const title = style({
  margin: 0,
  fontSize: vars.typography.size.base,
  fontWeight: vars.typography.weight.semibold,
});

export const summary = style({
  margin: `${vars.spacing['1']} 0 0 0`,
  fontSize: vars.typography.size.xs,
  color: vars.text.secondary,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  display: '-webkit-box',
  WebkitLineClamp: 2,
  WebkitBoxOrient: 'vertical',
});

export const notice = style({
  margin: 0,
  padding: `0 ${vars.spacing['4']} ${vars.spacing['3']}`,
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
});

export const chevron = recipe({
  base: {
    fontSize: vars.typography.size.xs,
    color: vars.text.secondary,
    transition: `transform ${vars.transitions.fast}`,
    '@media': {
      '(prefers-reduced-motion: reduce)': { transition: 'none' },
    },
  },
  variants: {
    expanded: {
      true: { transform: 'rotate(180deg)' },
      false: { transform: 'rotate(0deg)' },
    },
  },
  defaultVariants: { expanded: false },
});

export const attentionBadge = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.spacing['1'],
  padding: `${vars.spacing['1']} ${vars.spacing['2']}`,
  marginLeft: vars.spacing['2'],
  fontSize: vars.typography.size.xs,
  fontWeight: vars.typography.weight.semibold,
  color: vars.colors.warningActive,
  background: vars.colors.warningBgSubtle,
  border: `${vars.border.width.thin} solid ${vars.colors.warningBorderSubtle}`,
  borderRadius: vars.border.radius.pill,
  verticalAlign: 'middle',
});

export const body = style({
  padding: `0 ${vars.spacing['4']} ${vars.spacing['4']}`,
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  paddingTop: vars.spacing['3'],
});
