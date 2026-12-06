import { style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const headerContent = style({
  flex: 1,
});

export const section = style({
  marginBottom: vars.spacing['5'],
  selectors: {
    '&:last-child': {
      marginBottom: 0,
    },
  },
});

export const sectionTitle = style({
  fontSize: vars.typography.size.base,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  margin: `0 0 ${vars.spacing['3']} 0`,
});

export const infoGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))',
  gap: vars.spacing['3'],
});

export const infoItem = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
});

export const infoLabel = style({
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.medium,
  color: vars.text.tertiary,
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
});

export const infoValue = style({
  fontSize: vars.typography.size.base,
  color: vars.text.primary,
  wordBreak: 'break-word',
});

export const statsGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
  gap: vars.spacing['3'],
});

export const statCard = style({
  background: vars.background.muted,
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  borderRadius: vars.border.radius.lg,
  padding: vars.spacing['4'],
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

export const statLabel = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
  fontWeight: vars.typography.weight.medium,
});

export const statValue = style({
  fontSize: vars.typography.size['3xl'],
  fontWeight: vars.typography.weight.bold,
  color: vars.text.primary,
});

export const loadingSpinner = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: vars.spacing['6'],
  color: vars.text.tertiary,
});

export const errorMessage = style({
  background: vars.background.danger,
  border: `${vars.border.width.thin} solid ${vars.border.color.danger}`,
  borderRadius: vars.border.radius.base,
  padding: vars.spacing['3'],
  color: vars.text.danger,
  marginBottom: vars.spacing['3'],
});

export const staffList = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

export const staffCard = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  padding: vars.spacing['3'],
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  borderRadius: vars.border.radius.base,
  background: vars.background.surface,
  '@media': {
    '(hover: hover)': {
      selectors: {
        '&:hover': {
          background: vars.background.muted,
        },
      },
    },
  },
});

export const staffInfo = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
  flex: 1,
});

export const staffName = style({
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  fontSize: vars.typography.size.base,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  maxWidth: '100%',
});

export const staffEmail = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
});

export const staffMeta = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
  fontSize: vars.typography.size.xs,
  color: vars.text.tertiary,
});

export const staffActions = style({
  display: 'flex',
  gap: vars.spacing['2'],
});

export const inviteForm = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
  padding: vars.spacing['4'],
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  borderRadius: vars.border.radius.base,
  background: vars.background.muted,
  marginBottom: vars.spacing['4'],
});

export const formRow = style({
  display: 'flex',
  gap: vars.spacing['3'],
  '@media': {
    [media.down('sm')]: {
      flexDirection: 'column',
    },
  },
});

export const formActions = style({
  display: 'flex',
  gap: vars.spacing['2'],
  justifyContent: 'flex-end',
});

export const invitationsList = style({
  marginTop: vars.spacing['5'],
});

export const invitationCard = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  padding: vars.spacing['3'],
  border: `${vars.border.width.thin} solid ${vars.border.color.warning}`,
  borderRadius: vars.border.radius.base,
  background: `${vars.background.surface}beb`,
  marginBottom: vars.spacing['3'],
});

export const skeletonRow = style({
  display: 'flex',
  gap: vars.spacing['2'],
});

export const manageLinkRow = style({
  marginTop: vars.spacing['3'],
});

export const inviteFormSpacing = style({
  marginTop: vars.spacing['4'],
});

export const planSectionTitle = style({
  margin: `0 0 ${vars.spacing['3']}`,
  fontSize: vars.typography.size.base,
  color: vars.text.primary,
});

export const staffSectionHeader = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
});

export const userPlusIcon = style({
  marginRight: vars.spacing['2'],
});

export const staffSectionSubtitle = style({
  margin: 0,
  fontSize: vars.typography.size.base,
  color: vars.text.primary,
});

// Small explanatory text under a value or a form.
export const planHint = style({
  margin: 0,
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
});

export const skeletonStaffList = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
  padding: `${vars.spacing['3']} 0`,
});

export const skeletonStaffRow = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
});

export const skeletonStaffText = style({
  flex: 1,
});

export const skeletonStaffName = style({
  marginBottom: vars.spacing['1'],
});

export const acceptedBadge = style({
  display: 'inline-block',
  marginLeft: vars.spacing['2'],
  color: vars.colors.success,
});

export const staffRowFlex = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
});

export const headerSpacing = style({
  marginTop: vars.spacing['2'],
});

export const skeletonContent = style({
  padding: vars.spacing['5'],
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['4'],
});

export const skeletonAvatarRow = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['3'],
});

export const skeletonAvatarText = style({
  flex: 1,
});

export const skeletonName = style({
  marginBottom: vars.spacing['2'],
});

// ── Actions tab (split-pane detail panel) ─────────────────────────

export const actionsSection = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['4'],
});

export const actionGroup = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
  alignItems: 'flex-start',
});

export const actionGroupLabel = style({
  fontSize: vars.typography.size.xs,
  fontWeight: vars.typography.weight.semibold,
  textTransform: 'uppercase',
  letterSpacing: vars.typography.letterSpacing.wider,
  color: vars.text.tertiary,
});

export const actionButtonIcon = style({
  marginRight: vars.spacing['2'],
});

export const closeButton = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  // WCAG 2.5.5 AA: 44x44 minimum touch target.
  minWidth: vars.size.touchTarget,
  minHeight: vars.size.touchTarget,
  border: 'none',
  borderRadius: vars.border.radius.base,
  background: vars.background.muted,
  color: vars.text.tertiary,
  cursor: 'pointer',
  transition: `background-color ${vars.transitions.fast}, color ${vars.transitions.fast}`,
  '@media': {
    '(prefers-reduced-motion: reduce)': {
      transition: 'none',
    },
    '(hover: hover)': {
      selectors: {
        '&:hover': {
          background: vars.background.muted,
          color: vars.text.primary,
        },
      },
    },
  },
});

// The default h2 is oversized in a phone-width panel header.
export const headerTitle = style({
  '@media': {
    [media.down('sm')]: {
      fontSize: vars.typography.size.xl,
      overflowWrap: 'anywhere',
    },
  },
});

export const headerActions = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.spacing['2'],
  marginTop: vars.spacing['3'],
});
