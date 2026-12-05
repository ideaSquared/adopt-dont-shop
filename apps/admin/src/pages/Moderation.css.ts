import { style } from '@vanilla-extract/css';

import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const statsBar = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
  gap: vars.spacing['3'],
  '@media': {
    // Two compact columns on a phone instead of one tall card per row.
    [media.down('sm')]: {
      gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
    },
  },
});

export const priorityIndicatorCritical = style({
  width: '8px',
  height: '8px',
  borderRadius: vars.border.radius.pill,
  background: vars.colors.dangerHover,
  flexShrink: 0,
});

export const priorityIndicatorHigh = style({
  width: '8px',
  height: '8px',
  borderRadius: vars.border.radius.pill,
  background: vars.colors.warningHover,
  flexShrink: 0,
});

export const priorityIndicatorMedium = style({
  width: '8px',
  height: '8px',
  borderRadius: vars.border.radius.pill,
  background: vars.colors.warning,
  flexShrink: 0,
});

export const priorityIndicatorLow = style({
  width: '8px',
  height: '8px',
  borderRadius: vars.border.radius.pill,
  background: vars.colors.infoHover,
  flexShrink: 0,
});

export const priorityIndicatorDefault = style({
  width: '8px',
  height: '8px',
  borderRadius: vars.border.radius.pill,
  background: vars.text.muted,
  flexShrink: 0,
});

export const priorityLabel = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
});

export const actionButtons = style({
  display: 'flex',
  gap: vars.spacing['2'],
});

export const reportTitle = style({
  fontWeight: vars.typography.weight.semibold,
  marginBottom: vars.spacing['1'],
});

export const reportSummary = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
  marginBottom: vars.spacing['1'],
});

export const reportTagRow = style({
  marginTop: vars.spacing['2'],
});

export const reportedAt = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
});

export const entityFilterBanner = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: vars.spacing['4'],
  padding: `${vars.spacing['3']} ${vars.spacing['4']}`,
  borderRadius: vars.border.radius.lg,
  fontSize: vars.typography.size.sm,
  background: vars.colors.infoBgSubtle,
  color: vars.colors.infoTextEmphasis,
});

export const actionLabel = style({
  marginInlineStart: vars.spacing['1'],
});
