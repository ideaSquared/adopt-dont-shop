import { style } from '@vanilla-extract/css';

import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const headerInfo = style({
  flex: 1,
  minWidth: 0,
});

export const headerName = style({
  margin: 0,
  fontSize: vars.typography.size.lg,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  '@media': {
    // Names and emails wrap to extra lines on phones instead of truncating.
    [media.down('sm')]: {
      whiteSpace: 'normal',
      overflowWrap: 'anywhere',
    },
  },
});

export const headerEmail = style({
  margin: 0,
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  '@media': {
    // Names and emails wrap to extra lines on phones instead of truncating.
    [media.down('sm')]: {
      whiteSpace: 'normal',
      overflowWrap: 'anywhere',
    },
  },
});

export const headerBadges = style({
  display: 'flex',
  gap: vars.spacing['1'],
  flexShrink: 0,
  '@media': {
    // Side by side, the two badges leave the name a sliver of the header.
    [media.down('sm')]: {
      flexDirection: 'column',
      alignItems: 'flex-start',
    },
  },
});

// ── Overview tab ──────────────────────────────────────────────────

export const detailGrid = style({
  display: 'grid',
  gridTemplateColumns: '1fr',
  gap: vars.spacing['3'],
});

export const detailItem = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
  // Let a grid item shrink below its content so long values wrap.
  minWidth: 0,
});

export const detailLabel = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['1'],
  fontSize: vars.typography.size.xs,
  fontWeight: vars.typography.weight.semibold,
  textTransform: 'uppercase',
  letterSpacing: vars.typography.letterSpacing.wider,
  color: vars.text.muted,
});

export const detailValue = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.primary,
  fontWeight: vars.typography.weight.medium,
  overflowWrap: 'anywhere',
});

export const emptyValue = style({
  color: vars.text.muted,
  fontStyle: 'italic',
});

// ── Edit tab ──────────────────────────────────────────────────────

export const form = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const formRow = style({
  display: 'grid',
  gridTemplateColumns: '1fr 1fr',
  gap: vars.spacing['2'],
});

export const formActions = style({
  display: 'flex',
  gap: vars.spacing['2'],
  justifyContent: 'flex-end',
  paddingTop: vars.spacing['3'],
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.default}`,
});

// ── Actions tab ──────────────────────────────────────────────────

export const actionsSection = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const actionGroup = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

export const actionGroupLabel = style({
  fontSize: vars.typography.size.xs,
  fontWeight: vars.typography.weight.semibold,
  textTransform: 'uppercase',
  letterSpacing: vars.typography.letterSpacing.wider,
  color: vars.text.muted,
});

// ── Activity tab ──────────────────────────────────────────────────

export const activityList = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

export const activityItem = style({
  display: 'flex',
  gap: vars.spacing['2'],
  padding: `${vars.spacing['2']} 0`,
  borderBottom: `${vars.border.width.thin} solid ${vars.border.color.default}`,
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
  color: vars.text.muted,
  margin: `${vars.spacing['1']} 0 0 0`,
});

export const activityEmpty = style({
  padding: `${vars.spacing['5']} ${vars.spacing['3']}`,
  textAlign: 'center',
  color: vars.text.muted,
  fontSize: vars.typography.size.sm,
});

// ── Badge styles (shared) ──────────────────────────────────────
