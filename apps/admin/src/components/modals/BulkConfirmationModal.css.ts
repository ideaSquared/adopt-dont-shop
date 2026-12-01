import { globalStyle, style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const iconWrap = recipe({
  base: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '40px',
    height: '40px',
    borderRadius: vars.border.radius.base,
    background: vars.background.surface,
    flexShrink: 0,
  },
  variants: {
    variant: {
      danger: { color: vars.colors.danger },
      warning: { color: vars.colors.warning },
      info: { color: vars.colors.info },
    },
  },
});

globalStyle(`${iconWrap.classNames.base} svg`, {
  fontSize: vars.typography.size.xl,
});

export const descriptionRow = style({
  display: 'flex',
  alignItems: 'flex-start',
  gap: vars.spacing['3'],
  marginBottom: vars.spacing['4'],
});

export const description = style({
  margin: '0',
  fontSize: vars.typography.size.base,
  color: vars.text.secondary,
  lineHeight: vars.typography.lineHeight.normal,
});

export const countBadge = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.spacing['1'],
  background: vars.background.muted,
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  borderRadius: vars.border.radius.base,
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.secondary,
  marginBottom: vars.spacing['4'],
});

export const formGroup = style({
  marginTop: vars.spacing['4'],
});

export const resultBanner = recipe({
  base: {
    borderRadius: vars.border.radius.base,
    padding: `${vars.spacing['3']} ${vars.spacing['3']}`,
    fontSize: vars.typography.size.sm,
    marginBottom: vars.spacing['3'],
  },
  variants: {
    hasFailures: {
      true: {
        background: vars.background.warning,
        border: `${vars.border.width.thin} solid ${vars.border.color.warning}`,
        color: vars.text.primary,
      },
      false: {
        background: vars.background.success,
        border: `${vars.border.width.thin} solid ${vars.border.color.success}`,
        color: vars.text.primary,
      },
    },
  },
});

export const resultIcon = style({
  marginRight: vars.spacing['1'],
  verticalAlign: 'middle',
});

export const failureGuidance = style({
  margin: '0',
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
  lineHeight: vars.typography.lineHeight.normal,
});

export const failedIdsSection = style({
  marginTop: vars.spacing['3'],
});

export const failedIdsList = style({
  listStyle: 'none',
  margin: `${vars.spacing['2']} 0 0`,
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  background: vars.background.muted,
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  borderRadius: vars.border.radius.base,
  maxHeight: '120px',
  overflowY: 'auto',
  fontSize: vars.typography.size.sm,
  fontFamily: vars.typography.family.mono,
  color: vars.text.secondary,
});

export const failedIdItem = style({
  padding: `${vars.spacing['1']} 0`,
});
