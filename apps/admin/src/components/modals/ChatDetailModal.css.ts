import { globalStyle, style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const modalContent = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['4'],
  // The dialog body is the only scroller; a fixed min/max height squeezed the
  // inspector's tab list to a few pixels on phones.
  minHeight: 'min(600px, 70dvh)',
});

globalStyle(`${modalContent} [role='tablist']`, {
  flexShrink: 0,
});

export const chatTitle = style({
  margin: '0',
  fontSize: vars.typography.size.xl,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  display: 'flex',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: vars.spacing['2'],
});

export const chatId = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
  fontFamily: vars.typography.family.mono,
});

export const messageTimeline = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const messageBubble = recipe({
  base: {
    display: 'flex',
    gap: vars.spacing['2'],
    maxWidth: '70%',
    '@media': {
      [media.down('sm')]: {
        maxWidth: '90%',
      },
    },
  },
  variants: {
    isOwn: {
      true: { alignSelf: 'flex-end' },
      false: { alignSelf: 'flex-start' },
    },
  },
  defaultVariants: {
    isOwn: false,
  },
});

export const messageContent = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

export const messageHeader = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
  fontSize: vars.typography.size.xs,
});

export const messageSender = style({
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
});

export const messageTime = style({
  color: vars.text.tertiary,
});

export const messageBody = recipe({
  base: {
    padding: `${vars.spacing['3']} ${vars.spacing['3']}`,
    borderRadius: vars.border.radius.lg,
    fontSize: vars.typography.size.sm,
    lineHeight: vars.typography.lineHeight.normal,
    whiteSpace: 'pre-wrap',
    wordWrap: 'break-word',
    position: 'relative',
  },
  variants: {
    deleted: {
      true: {
        background: vars.background.danger,
        color: vars.text.danger,
      },
      false: {
        background: vars.background.muted,
        color: vars.text.primary,
      },
    },
  },
  defaultVariants: {
    deleted: false,
  },
});

export const messageActions = style({
  display: 'flex',
  gap: vars.spacing['2'],
  alignItems: 'center',
});

export const messageActionLabel = style({ marginInlineStart: vars.spacing['1'] });

export const actionButton = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '28px',
  height: '28px',
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  borderRadius: vars.border.radius.base,
  background: vars.background.surface,
  color: vars.text.tertiary,
  cursor: 'pointer',
  transition: `background-color ${vars.transitions.fast}, color ${vars.transitions.fast}, border-color ${vars.transitions.fast}`,
  '@media': {
    '(prefers-reduced-motion: reduce)': {
      transition: 'none',
    },
    '(hover: hover)': {
      selectors: {
        '&:hover': {
          background: vars.background.muted,
          color: vars.colors.danger,
          borderColor: vars.border.color.danger,
        },
      },
    },
  },
});

globalStyle(`${actionButton} svg`, {
  fontSize: vars.typography.size.sm,
});

export const participantList = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

export const participantCard = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['3'],
  padding: vars.spacing['3'],
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  borderRadius: vars.border.radius.base,
  background: vars.background.surface,
});

export const participantAvatar = style({
  width: '40px',
  height: '40px',
  borderRadius: vars.border.radius.pill,
  background: vars.background.muted,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  fontSize: vars.typography.size.base,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.tertiary,
  flexShrink: '0',
});

export const participantInfo = style({
  flex: '1',
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
});

export const participantName = style({
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  fontSize: vars.typography.size.sm,
});

export const participantRole = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.tertiary,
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

globalStyle(`${detailLabel} svg`, {
  fontSize: vars.typography.size.base,
});

export const detailValue = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.primary,
  fontWeight: vars.typography.weight.medium,
});

// Lives in the Modal footer, which supplies the border and padding.
export const actionBar = style({
  display: 'flex',
  gap: vars.spacing['2'],
  flexWrap: 'wrap',
  width: '100%',
});

export const emptyState = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: vars.spacing['3'],
  padding: vars.spacing['6'],
  color: vars.text.tertiary,
  textAlign: 'center',
});

globalStyle(`${emptyState} svg`, {
  fontSize: vars.typography.size['6xl'],
});

export const loadingState = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: vars.spacing['6'],
  color: vars.text.tertiary,
});

export const headerBadgeRow = style({
  display: 'flex',
  gap: vars.spacing['2'],
  flexWrap: 'wrap',
});

export const closeButtonWrapper = style({
  marginLeft: 'auto',
});

export const messagesContainer = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const loadMoreWrapper = style({
  textAlign: 'center',
  padding: vars.spacing['3'],
});

export const moderationHelpText = style({
  marginTop: vars.spacing['2'],
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
});

export const reportList = style({
  maxHeight: '300px',
  overflowY: 'auto',
});

export const reportCard = style({
  padding: vars.spacing['3'],
  marginBottom: vars.spacing['2'],
  backgroundColor: vars.background.muted,
  borderRadius: vars.border.radius.base,
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
});

export const reportCardHeader = style({
  display: 'flex',
  justifyContent: 'space-between',
  marginBottom: vars.spacing['1'],
});

export const reportCategoryLabel = style({
  textTransform: 'capitalize',
});

export const reportDescription = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
});

export const reportMeta = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.tertiary,
  marginTop: vars.spacing['1'],
});

export const noReportsMessage = style({
  padding: vars.spacing['3'],
  textAlign: 'center',
  color: vars.text.tertiary,
});

export const moderationLink = style({
  color: vars.text.link,
  textDecoration: 'none',
  fontWeight: vars.typography.weight.medium,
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

export const participantHelpText = style({
  marginBottom: vars.spacing['2'],
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
});

export const moderationParticipantList = style({
  listStyle: 'none',
  padding: 0,
});

export const participantRow = style({
  padding: vars.spacing['2'],
  marginBottom: vars.spacing['1'],
  backgroundColor: vars.background.muted,
  borderRadius: vars.border.radius.sm,
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
});

export const participantViewLink = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.link,
});

export const entityLink = style({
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
