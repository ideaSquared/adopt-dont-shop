import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const usageList = style({
  display: 'grid',
  gap: vars.spacing['4'],
  margin: 0,
  padding: 0,
  listStyle: 'none',
});

export const usageRow = style({
  display: 'grid',
  gap: vars.spacing['2'],
});

export const usageLabel = style({
  display: 'flex',
  justifyContent: 'space-between',
  gap: vars.spacing['3'],
  color: vars.text.primary,
  fontWeight: vars.typography.weight.medium,
});

export const usageCount = style({
  color: vars.text.secondary,
  fontWeight: vars.typography.weight.normal,
});

export const meter = style({
  width: '100%',
  height: vars.spacing['2'],
  accentColor: vars.colors.primary,
});

export const planSummary = style({
  display: 'grid',
  gap: vars.spacing['1'],
  marginBottom: vars.spacing['4'],
  color: vars.text.primary,
});

export const planName = style({
  fontSize: vars.typography.size.xl,
  fontWeight: vars.typography.weight.semibold,
});

export const planExpiry = style({
  color: vars.text.secondary,
});

export const upgradeActions = style({
  display: 'grid',
  justifyItems: 'start',
  gap: vars.spacing['3'],
  marginTop: vars.spacing['4'],
});

export const planChangeText = style({
  margin: `${vars.spacing['4']} 0 0`,
  color: vars.text.secondary,
});

// A link that reads as a button, with a full touch target on phones.
export const contactLink = style({
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: vars.size.touchTarget,
  padding: `0 ${vars.spacing['4']}`,
  borderRadius: vars.border.radius.base,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  color: vars.text.link,
  fontWeight: vars.typography.weight.medium,
  textDecoration: 'none',
  ':hover': {
    textDecoration: 'underline',
  },
});
