import { style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const detailSection = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['4'],
  maxHeight: ['70vh', '70dvh'],
  overflowY: 'auto',
});

export const ticketTitle = style({
  margin: 0,
  fontSize: vars.typography.size.xl,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
});

export const ticketId = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
  fontFamily: vars.typography.family.mono,
});

export const badgeRow = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.spacing['2'],
  alignItems: 'center',
});

export const detailGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(2, 1fr)',
  gap: vars.spacing['4'],
  '@media': {
    [media.down('sm')]: {
      gridTemplateColumns: '1fr',
    },
  },
});

export const detailItem = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

export const detailLabel = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
  fontSize: vars.typography.size.xs,
  fontWeight: vars.typography.weight.semibold,
  textTransform: 'uppercase',
  letterSpacing: vars.typography.letterSpacing.wider,
  color: vars.text.tertiary,
});

export const detailValue = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.primary,
  fontWeight: vars.typography.weight.medium,
});

export const emptyValue = style({
  color: vars.text.tertiary,
  fontStyle: 'italic',
});

export const descriptionSection = style({
  padding: vars.spacing['3'],
  background: vars.background.muted,
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  borderRadius: vars.border.radius.base,
});

export const descriptionLabel = style({
  fontSize: vars.typography.size.xs,
  fontWeight: vars.typography.weight.semibold,
  textTransform: 'uppercase',
  letterSpacing: vars.typography.letterSpacing.wider,
  color: vars.text.tertiary,
  marginBottom: vars.spacing['3'],
});

export const descriptionText = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.primary,
  lineHeight: vars.typography.lineHeight.relaxed,
  whiteSpace: 'pre-wrap',
});

export const responsesSection = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const responsesHeader = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
});

export const responseCard = style({
  padding: vars.spacing['3'],
  background: vars.background.surface,
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  borderRadius: vars.border.radius.base,
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

export const responseCardInternal = style({
  background: vars.background.warning,
  borderColor: vars.border.color.warning,
});

export const responseHeader = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
});

export const responseMeta = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
});

export const responderInfo = style({
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
});

export const responseTime = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.tertiary,
});

export const responseContent = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  lineHeight: vars.typography.lineHeight.relaxed,
  whiteSpace: 'pre-wrap',
});

// Lives in the Modal footer, which supplies the border and padding.
export const replyForm = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
  width: '100%',
});

export const buttonGroup = style({
  display: 'flex',
  gap: vars.spacing['2'],
  justifyContent: 'flex-end',
});

export const emptyState = style({
  padding: vars.spacing['5'],
  textAlign: 'center',
  color: vars.text.tertiary,
  fontStyle: 'italic',
});

export const detailValueSecondary = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
});

export const detailValueMeta = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.tertiary,
  marginTop: vars.spacing['1'],
});

export const internalNotesSection = style({
  background: vars.background.warning,
  borderColor: vars.border.color.warning,
});

export const internalNotesLabel = style({
  color: vars.text.primary,
});

export const internalBadgeSpacing = style({
  marginLeft: vars.spacing['2'],
});

export const userLink = style({
  color: vars.text.link,
  textDecoration: 'none',
  fontWeight: 'inherit',
  '@media': {
    '(hover: hover)': {
      selectors: {
        '&:hover': {
          textDecoration: 'underline',
        },
      },
    },
  },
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

// ── EntityInspector embed ─────────────────────────────────────────

export const inspectorEmbed = style({
  // The inspector renders its own card; strip the outer surface
  // shadow/border when nested inside the modal body so we don't
  // double-up borders.
  background: 'transparent',
  boxShadow: 'none',
  border: 'none',
});

export const inspectorHeader = style({
  flex: 1,
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
  minWidth: 0,
});
