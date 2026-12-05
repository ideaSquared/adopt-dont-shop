import { style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const subtitle = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
});

export const section = style({
  marginBottom: vars.spacing['4'],
  selectors: {
    '&:last-child': {
      marginBottom: 0,
    },
  },
});

export const sectionTitle = style({
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.secondary,
  textTransform: 'uppercase',
  letterSpacing: vars.typography.letterSpacing.wider,
  margin: `0 0 ${vars.spacing['3']} 0`,
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
});

export const infoGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(2, 1fr)',
  gap: vars.spacing['3'],
  '@media': {
    [media.down('xs')]: {
      gridTemplateColumns: '1fr',
    },
  },
});

export const infoItem = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
});

export const infoLabel = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.tertiary,
  fontWeight: vars.typography.weight.medium,
});

export const infoValue = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.primary,
  fontWeight: vars.typography.weight.medium,
});

export const description = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  lineHeight: vars.typography.lineHeight.relaxed,
  background: vars.background.muted,
  padding: vars.spacing['3'],
  borderRadius: vars.border.radius.base,
  whiteSpace: 'pre-wrap',
});

export const entityCard = style({
  background: vars.background.muted,
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  borderRadius: vars.border.radius.base,
  padding: vars.spacing['3'],
});

export const entityType = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.tertiary,
  fontWeight: vars.typography.weight.medium,
  textTransform: 'uppercase',
  letterSpacing: vars.typography.letterSpacing.wider,
  marginBottom: vars.spacing['2'],
});

export const entityName = style({
  fontSize: vars.typography.size.base,
  color: vars.text.primary,
  fontWeight: vars.typography.weight.semibold,
  marginBottom: vars.spacing['1'],
});

export const entityDetail = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
});

export const divider = style({
  height: '1px',
  background: vars.background.muted,
  margin: `${vars.spacing['4']} 0`,
});

export const entityId = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.tertiary,
  fontFamily: vars.typography.family.mono,
  marginTop: vars.spacing['2'],
  padding: vars.spacing['2'],
  background: vars.background.muted,
  borderRadius: vars.border.radius.sm,
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
});

export const monospaceId = style({
  fontFamily: vars.typography.family.mono,
  fontSize: vars.typography.size.xs,
});

export const historyList = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

export const historyItem = style({
  background: vars.background.muted,
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  borderRadius: vars.border.radius.base,
  padding: `${vars.spacing['3']} ${vars.spacing['3']}`,
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
});

export const historyItemHeader = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: vars.spacing['2'],
});

export const historyItemTitle = style({
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
});

export const historyItemMeta = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.tertiary,
});

export const historyEmpty = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
  fontStyle: 'italic',
});

export const sanctionList = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

export const sanctionItem = style({
  background: vars.background.warning,
  border: `${vars.border.width.thin} solid ${vars.border.color.warning}`,
  borderRadius: vars.border.radius.base,
  padding: `${vars.spacing['3']} ${vars.spacing['3']}`,
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
});

export const sanctionItemHeader = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: vars.spacing['2'],
});

export const sanctionItemType = style({
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
});

export const sanctionItemReason = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.secondary,
});

// Enforcement status of a ban/suspend. The state is written out in text; the
// background only reinforces it (pending uses the warning tone).
export const enforcementStatus = style({
  alignSelf: 'flex-start',
  fontSize: vars.typography.size.xs,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  background: vars.background.muted,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.pill,
  padding: `${vars.spacing['1']} ${vars.spacing['2']}`,
});

export const enforcementStatusPending = style({
  background: vars.colors.warningBgSubtle,
  borderColor: vars.colors.warningBorderSubtle,
  color: vars.colors.warningTextEmphasis,
});

export const refusedGroup = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
  marginTop: vars.spacing['3'],
});

export const refusedTitle = style({
  margin: 0,
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
  color: vars.colors.dangerTextEmphasis,
});

export const refusedList = style({
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

export const refusedItem = style({
  background: vars.colors.dangerBgSubtle,
  border: `${vars.border.width.thin} solid ${vars.colors.dangerBorderSubtle}`,
  borderRadius: vars.border.radius.base,
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
  fontSize: vars.typography.size.sm,
  color: vars.text.primary,
});

export const refusedHeading = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['1'],
  fontWeight: vars.typography.weight.semibold,
  color: vars.colors.dangerTextEmphasis,
});

// ── EntityInspector header slot ─────────────────────────────────

export const headerInfo = style({
  flex: 1,
  minWidth: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
});

export const headerBadges = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
  flexShrink: 0,
});

export const breadcrumbWrap = style({
  padding: `${vars.spacing['3']} ${vars.spacing['4']} 0`,
  '@media': {
    // The modal body already pads the content; don't pad twice on phones.
    [media.down('sm')]: {
      paddingInline: 0,
    },
  },
});

// The inspector draws its own bordered card; inside the modal on a phone that
// is a card within a card, so strip it and let the modal be the only surface.
export const inspectorEmbed = style({
  '@media': {
    [media.down('sm')]: {
      background: 'transparent',
      border: 'none',
      borderRadius: 0,
      boxShadow: 'none',
    },
  },
});

// ── Activity tab ────────────────────────────────────────────────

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
  selectors: {
    '&:last-child': {
      borderBottom: 'none',
    },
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

export const actionRow = style({
  marginTop: vars.spacing['3'],
});
