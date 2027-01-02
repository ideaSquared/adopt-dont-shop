import { globalStyle, style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';
import { recipe } from '@vanilla-extract/recipes';

export const loadingContainer = style({
  padding: vars.spacing['4'],
  textAlign: 'center',
});

export const errorMessage = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.primary,
  marginBottom: vars.spacing['4'],
});

export const header = style({
  background: vars.background.muted,
  padding: vars.spacing['4'],
  borderBottom: `${vars.border.width.thin} solid ${vars.border.color.default}`,
});

export const headerContent = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: vars.spacing['3'],
  '@media': {
    // On narrow screens the title block and the action cluster no longer fit
    // side by side, so stack them to avoid horizontal overflow inside the modal.
    [media.down('md')]: {
      flexDirection: 'column',
      alignItems: 'stretch',
    },
  },
});

export const headerLeft = style({
  display: 'flex',
  flexDirection: 'column',
});

export const headerSubtitle = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  margin: `${vars.spacing['1']} 0 0 0`,
});

// Links under the title were 17px tall; give each a full touch target.
export const headerLinks = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: vars.spacing['2'],
});

export const headerLink = style({
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: vars.size.touchTarget,
});

export const headerRight = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
  // Allow the badges and action buttons to wrap onto multiple lines rather
  // than overflowing the modal width on small screens.
  flexWrap: 'wrap',
});

// The pinned action bar of the full-screen dialog on phones.
export const phoneActions = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.spacing['2'],
  width: '100%',
});

globalStyle(`${phoneActions} > button`, {
  flex: 1,
});

export const stageBadge = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.spacing['1'],
  padding: `${vars.spacing['1']} ${vars.spacing['3']}`,
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
  borderRadius: vars.border.radius.pill,
  color: vars.text.inverse,
  boxShadow: vars.shadows.sm,
});

// Root of the shared Tabs component: the tablist stays pinned while the panels scroll.
export const content = style({});

globalStyle(`${content} [role="tablist"]`, {
  position: 'sticky',
  top: 0,
  zIndex: vars.zIndex.docked,
  background: vars.background.surface,
  padding: `0 ${vars.spacing['4']}`,
  marginBottom: 0,
  // The four tabs don't fit across a phone-width modal; allow horizontal
  // scrolling so every tab stays reachable instead of overflowing/clipping.
  overflowX: 'auto',
});

globalStyle(`${content} [role="tablist"] > button`, {
  whiteSpace: 'nowrap',
});

globalStyle(`${content} [role="tabpanel"]`, {
  padding: vars.spacing['4'],
  '@media': {
    [media.down('md')]: {
      padding: `${vars.spacing['3']} ${vars.spacing['1']}`,
    },
  },
});

// Tighter tabs on phones so more of the four fit before the strip has to scroll.
globalStyle(`${content} [role="tablist"] > button`, {
  '@media': {
    [media.down('md')]: {
      paddingLeft: vars.spacing['3'],
      paddingRight: vars.spacing['3'],
    },
  },
});

export const timelineContainer = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['4'],
  padding: `${vars.spacing['3']} 0`,
});

export const timelineItem = style({
  display: 'flex',
  gap: vars.spacing['3'],
  position: 'relative',
  padding: vars.spacing['3'],
  background: vars.background.surface,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.base,
  transition: `background-color ${vars.transitions.fast}, border-color ${vars.transitions.fast}`,
  ':hover': {
    background: vars.background.muted,
    borderColor: vars.border.color.strong,
  },
  '@media': {
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
  selectors: {
    '&:not(:last-child)::after': {
      content: "''",
      position: 'absolute',
      left: '2rem',
      bottom: '-0.75rem',
      width: vars.border.width.base,
      height: '0.5rem',
      background: vars.border.color.strong,
    },
  },
});

export const timelineIcon = recipe({
  base: {
    flexShrink: 0,
    width: '2.5rem',
    height: '2.5rem',
    borderRadius: vars.border.radius.pill,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    zIndex: vars.zIndex.docked,
    fontSize: vars.typography.size.base,
    border: `${vars.border.width.base} solid ${vars.background.surface}`,
    boxShadow: vars.shadows.sm,
    color: vars.text.inverse,
  },
  variants: {
    type: {
      status_change: {
        background: `linear-gradient(135deg, ${vars.colors.info}, ${vars.colors.infoActive})`,
      },
      reference_check: {
        background: `linear-gradient(135deg, ${vars.colors.success}, ${vars.colors.successActive})`,
      },
      home_visit: {
        background: `linear-gradient(135deg, ${vars.colors.warning}, ${vars.colors.warningActive})`,
      },
      note: {
        background: `linear-gradient(135deg, ${vars.colors.secondary}, ${vars.colors.secondaryActive})`,
      },
      system: {
        background: `linear-gradient(135deg, ${vars.colors.primary}, ${vars.colors.primaryActive})`,
      },
      default: {
        background: `linear-gradient(135deg, ${vars.border.color.default}, ${vars.border.color.strong})`,
        color: vars.text.secondary,
      },
    },
  },
  defaultVariants: {
    type: 'default',
  },
});

export const timelineContent = style({
  flex: 1,
  minWidth: 0,
});

export const timelineHeader = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'flex-start',
  gap: vars.spacing['3'],
  marginBottom: vars.spacing['3'],
});

export const timelineTitle = style({
  fontSize: vars.typography.size.base,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  margin: 0,
  flex: 1,
});

export const timelineTimestamp = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.secondary,
  whiteSpace: 'nowrap',
  background: vars.background.muted,
  padding: `${vars.spacing['1']} ${vars.spacing['2']}`,
  borderRadius: vars.border.radius.sm,
  fontWeight: vars.typography.weight.medium,
});

export const timelineDescription = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  margin: `0 0 ${vars.spacing['3']} 0`,
  lineHeight: vars.typography.lineHeight.normal,
});

export const timelineUser = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.secondary,
  fontStyle: 'italic',
  padding: `${vars.spacing['1']} ${vars.spacing['2']}`,
  background: vars.background.muted,
  borderRadius: vars.border.radius.sm,
  display: 'inline-block',
});

export const timelineData = style({
  background: vars.background.muted,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.base,
  padding: vars.spacing['3'],
  margin: `${vars.spacing['3']} 0`,
  fontSize: vars.typography.size.xs,
});

globalStyle(`${timelineData} strong`, {
  color: vars.text.primary,
  display: 'block',
  marginBottom: vars.spacing['2'],
});

globalStyle(`${timelineData} dl`, {
  margin: 0,
  display: 'grid',
  gap: vars.spacing['1'],
});

globalStyle(`${timelineData} dl > div`, {
  display: 'flex',
  flexWrap: 'wrap',
  columnGap: vars.spacing['2'],
});

globalStyle(`${timelineData} dt`, {
  color: vars.text.primary,
  fontWeight: vars.typography.weight.medium,
});

globalStyle(`${timelineData} dd`, {
  margin: 0,
  color: vars.text.secondary,
  overflowWrap: 'anywhere',
});

export const addEventForm = style({
  background: vars.background.muted,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.lg,
  padding: vars.spacing['4'],
  marginBottom: vars.spacing['4'],
  boxShadow: vars.shadows.sm,
});

export const addEventTitle = style({
  fontSize: vars.typography.size.base,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  margin: `0 0 ${vars.spacing['3']} 0`,
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
  selectors: {
    '&::before': {
      content: "'✏️'",
      fontSize: vars.typography.size.lg,
    },
  },
});

export const formRow = style({
  display: 'flex',
  gap: vars.spacing['3'],
  marginBottom: vars.spacing['3'],
  '@media': {
    [media.down('sm')]: {
      flexDirection: 'column',
      gap: vars.spacing['2'],
    },
  },
});

export const formGroup = style({
  flex: 1,
});

export const formActions = style({
  display: 'flex',
  gap: vars.spacing['2'],
  justifyContent: 'flex-end',
  marginTop: vars.spacing['3'],
});

export const section = style({
  marginBottom: vars.spacing['5'],
});

export const sectionHeader = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  marginBottom: vars.spacing['3'],
});

export const sectionTitle = style({
  fontSize: vars.typography.size.base,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  margin: `0 0 ${vars.spacing['3']} 0`,
});

export const grid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))',
  gap: vars.spacing['4'],
});

export const card = style({
  background: vars.background.muted,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.base,
  padding: vars.spacing['4'],
});

export const cardTitle = style({
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  margin: `0 0 ${vars.spacing['3']} 0`,
});

export const field = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'start',
  marginBottom: vars.spacing['2'],
});

export const fieldLabel = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  fontWeight: vars.typography.weight.medium,
});

export const fieldValue = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.primary,
  textAlign: 'right',
  maxWidth: '60%',
});

export const fieldValueFullWidth = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.primary,
  marginTop: vars.spacing['2'],
  lineHeight: vars.typography.lineHeight.normal,
  whiteSpace: 'pre-wrap',
  wordWrap: 'break-word',
});

export const fieldVertical = style({
  marginBottom: vars.spacing['3'],
});

export const statusUpdateContainer = style({
  background: vars.background.muted,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.base,
  padding: vars.spacing['4'],
  margin: `${vars.spacing['3']} 0`,
});

export const formField = style({
  marginBottom: vars.spacing['3'],
});

export const referenceCard = style({
  background: vars.background.surface,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.base,
  padding: vars.spacing['4'],
  marginBottom: vars.spacing['3'],
});

export const referenceHeader = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'start',
  gap: vars.spacing['2'],
  marginBottom: vars.spacing['3'],
});

export const referenceInfo = style({
  minWidth: 0,
  overflowWrap: 'anywhere',
});

export const referenceStatus = style({
  flexShrink: 0,
});

export const referenceName = style({
  fontSize: vars.typography.size.base,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  margin: 0,
});

export const referenceContact = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  margin: `${vars.spacing['1']} 0`,
});

export const referenceRelation = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  margin: 0,
});

export const referenceNotes = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.primary,
  background: vars.background.muted,
  borderRadius: vars.border.radius.sm,
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  marginTop: vars.spacing['3'],
});

export const referenceActions = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.spacing['2'],
  marginTop: vars.spacing['3'],
});

export const requestEmailStatus = style({
  marginTop: vars.spacing['3'],
  borderRadius: vars.border.radius.sm,
  selectors: {
    '&:focus-visible': {
      outline: 'none',
      boxShadow: vars.shadows.focus,
    },
  },
});

export const requestEmailNote = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  margin: `${vars.spacing['1']} 0 0`,
});

export const referenceForm = style({
  background: vars.background.muted,
  borderRadius: vars.border.radius.sm,
  padding: vars.spacing['3'],
  marginTop: vars.spacing['3'],
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
});

export const buttonGroup = style({
  display: 'flex',
  gap: vars.spacing['2'],
  justifyContent: 'flex-end',
});

export const scheduleVisitForm = style({
  background: vars.background.muted,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.lg,
  padding: vars.spacing['4'],
  marginBottom: vars.spacing['4'],
  boxShadow: vars.shadows.sm,
});

export const scheduleVisitTitle = style({
  fontSize: vars.typography.size.base,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  margin: `0 0 ${vars.spacing['3']} 0`,
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
  selectors: {
    '&::before': {
      content: "'🏠'",
      fontSize: vars.typography.size.lg,
    },
  },
});

export const visitCard = style({
  background: vars.background.surface,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.base,
  padding: vars.spacing['4'],
  marginBottom: vars.spacing['3'],
  boxShadow: vars.shadows.sm,
});

export const visitHeader = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'start',
  marginBottom: vars.spacing['3'],
});

export const visitInfo = style({});

export const visitDate = style({
  fontSize: vars.typography.size.base,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  margin: 0,
});

export const visitTime = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  margin: `${vars.spacing['1']} 0`,
});

export const visitStaff = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  margin: 0,
});

export const visitNotes = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.primary,
  background: vars.background.muted,
  borderRadius: vars.border.radius.sm,
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  margin: `${vars.spacing['3']} 0`,
});

globalStyle(`${visitNotes} strong`, {
  display: 'block',
  marginBottom: vars.spacing['2'],
  color: vars.text.primary,
});

globalStyle(`${visitNotes} div`, {
  whiteSpace: 'pre-wrap',
});

export const visitCompletedInfo = style({
  margin: `${vars.spacing['3']} 0`,
});

export const visitActions = style({
  display: 'flex',
  gap: vars.spacing['2'],
  marginTop: vars.spacing['3'],
  flexWrap: 'wrap',
});

export const rescheduleForm = style({
  background: vars.colors.warningBgSubtle,
  border: `${vars.border.width.thin} solid ${vars.colors.warningBorderSubtle}`,
  borderRadius: vars.border.radius.base,
  padding: vars.spacing['3'],
  marginTop: vars.spacing['3'],
});

export const rescheduleTitle = style({
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
  color: vars.colors.warningTextEmphasis,
  margin: `0 0 ${vars.spacing['3']} 0`,
});

export const completeVisitForm = style({
  background: vars.colors.successBgSubtle,
  border: `${vars.border.width.thin} solid ${vars.colors.successBorderSubtle}`,
  borderRadius: vars.border.radius.base,
  padding: vars.spacing['3'],
  marginTop: vars.spacing['3'],
});

export const completeVisitTitle = style({
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
  color: vars.colors.successTextEmphasis,
  margin: `0 0 ${vars.spacing['3']} 0`,
});

export const noStatusOptionsText = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.secondary,
  marginTop: vars.spacing['1'],
});

export const statusChangeBlock = style({
  marginTop: vars.spacing['2'],
});

export const oldStatusText = style({
  color: vars.colors.danger,
});

export const newStatusText = style({
  color: vars.colors.success,
});

export const notesText = style({
  color: vars.text.secondary,
});
