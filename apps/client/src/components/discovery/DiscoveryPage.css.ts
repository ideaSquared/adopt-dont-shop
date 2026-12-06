import { globalStyle, style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const pageContainer = style({
  minHeight: ['100vh', '100dvh'],
  display: 'flex',
  flexDirection: 'column',
  padding: `${vars.spacing['3']} 0`,
});

export const header = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: vars.spacing['3'],
  marginBottom: vars.spacing['5'],
  padding: `0 ${vars.spacing['3']}`,
  '@media': {
    [media.down('md')]: {
      marginBottom: vars.spacing['3'],
    },
  },
});

export const locationRow = style({
  padding: `0 ${vars.spacing['3']}`,
  marginBottom: vars.spacing['4'],
  '@media': {
    [media.down('md')]: {
      marginBottom: vars.spacing['2'],
    },
  },
});

export const title = style({
  fontSize: vars.typography.size['3xl'],
  '@media': {
    [media.down('md')]: {
      fontSize: vars.typography.size['2xl'],
    },
  },
  fontWeight: vars.typography.weight.bold,
  color: vars.text.primary,
  margin: 0,
});

export const headerActions = style({
  display: 'flex',
  gap: vars.spacing['3'],
  alignItems: 'center',
});

export const filterButton = recipe({
  base: {
    minHeight: vars.size.touchTarget,
    padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
    borderRadius: vars.border.radius.base,
    border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
    background: vars.background.surface,
    color: vars.text.primary,
    fontWeight: vars.typography.weight.medium,
    cursor: 'pointer',
    transition: `background-color ${vars.transitions.fast}, color ${vars.transitions.fast}, border-color ${vars.transitions.fast}`,
    '@media': {
      '(hover: hover)': {
        ':hover': {
          background: vars.background.muted,
        },
      },
      '(prefers-reduced-motion: reduce)': { transition: 'none' },
    },
  },
  variants: {
    active: {
      true: {
        background: vars.colors.primary,
        color: vars.text.inverse,
        borderColor: vars.colors.primary,
      },
      false: {},
    },
  },
  defaultVariants: { active: false },
});

export const actionLinkPrimary = style({
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: vars.size.touchTarget,
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  borderRadius: vars.border.radius.base,
  textDecoration: 'none',
  fontWeight: vars.typography.weight.medium,
  transition: `background-color ${vars.transitions.fast}`,
  background: vars.colors.primary,
  color: vars.text.inverse,
  '@media': {
    '(hover: hover)': {
      ':hover': {
        background: vars.colors.primaryHover,
      },
    },
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
});

export const mainContent = style({
  flex: 1,
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  padding: vars.spacing['3'],
});

export const filtersPanel = recipe({
  base: {
    marginBottom: vars.spacing['3'],
    overflow: 'hidden',
    background: vars.background.muted,
    borderRadius: vars.border.radius.base,
    transition: `max-height ${vars.transitions.base}, padding ${vars.transitions.base}`,
    width: '100%',
    maxWidth: '600px',
    '@media': {
      '(prefers-reduced-motion: reduce)': { transition: 'none' },
    },
  },
  variants: {
    isOpen: {
      true: {
        padding: vars.spacing['3'],
        maxHeight: '200px',
      },
      false: {
        padding: 0,
        maxHeight: 0,
      },
    },
  },
  defaultVariants: { isOpen: false },
});

export const filterGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
  gap: vars.spacing['3'],
});

export const filterGroup = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

globalStyle(`${filterGroup} label`, {
  fontWeight: vars.typography.weight.medium,
  color: vars.text.primary,
  fontSize: vars.typography.size.sm,
});

globalStyle(`${filterGroup} select`, {
  background: vars.background.surface,
  color: vars.text.primary,
  padding: vars.spacing['2'],
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.sm,
  // 16px so iOS Safari does not zoom the page on focus.
  fontSize: vars.typography.size.base,
});

globalStyle(`${filterGroup} input`, {
  background: vars.background.surface,
  color: vars.text.primary,
  padding: vars.spacing['2'],
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.sm,
  // 16px so iOS Safari does not zoom the page on focus.
  fontSize: vars.typography.size.base,
});

globalStyle(`${filterGroup} select:focus-visible`, {
  outline: `${vars.border.width.base} solid ${vars.border.color.focus}`,
  outlineOffset: vars.border.focusOffset,
  borderColor: vars.colors.primary,
});

globalStyle(`${filterGroup} input:focus-visible`, {
  outline: `${vars.border.width.base} solid ${vars.border.color.focus}`,
  outlineOffset: vars.border.focusOffset,
  borderColor: vars.colors.primary,
});

export const sessionStats = style({
  marginTop: vars.spacing['5'],
  padding: vars.spacing['3'],
  background: vars.background.surface,
  borderRadius: vars.border.radius.lg,
  textAlign: 'center',
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  color: vars.text.secondary,
  fontSize: vars.typography.size.sm,
});

export const statsGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(4, 1fr)',
  gap: vars.spacing['3'],
  marginTop: vars.spacing['2'],
});

export const statItem = style({
  textAlign: 'center',
});

export const statNumber = style({
  fontSize: vars.typography.size.xl,
  fontWeight: vars.typography.weight.bold,
  color: vars.text.primary,
});

export const statLabel = style({
  fontSize: vars.typography.size.xs,
  marginTop: vars.spacing['1'],
});

export const loadingState = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  height: '400px',
  color: vars.text.secondary,
});

export const spinner = style({
  width: '40px',
  height: '40px',
  border: `${vars.border.width.base} solid ${vars.border.color.muted}`,
  borderTop: `${vars.border.width.base} solid ${vars.colors.primary}`,
  borderRadius: vars.border.radius.pill,
  animationName: 'spin',
  animationDuration: vars.animations.duration.loopFast,
  animationTimingFunction: 'linear',
  animationIterationCount: 'infinite',
  marginBottom: vars.spacing['3'],
  '@media': {
    '(prefers-reduced-motion: reduce)': { animation: 'none' },
  },
});

export const errorState = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  height: '400px',
  padding: vars.spacing['5'],
  textAlign: 'center',
});

export const errorIcon = style({
  fontSize: vars.typography.size['5xl'],
  marginBottom: vars.spacing['3'],
  opacity: 0.5,
});

export const errorMessageText = style({
  color: vars.text.danger,
  marginBottom: vars.spacing['3'],
  fontWeight: vars.typography.weight.medium,
});

export const retryButton = style({
  '@media': {
    '(hover: hover)': {
      ':hover': {
        background: vars.colors.primaryHover,
      },
    },
  },
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  background: vars.colors.primary,
  color: vars.text.inverse,
  border: 'none',
  borderRadius: vars.border.radius.base,
  cursor: 'pointer',
  fontWeight: vars.typography.weight.medium,
});

// ADS-630: end-of-queue empty state.
export const emptyQueueState = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  padding: `${vars.spacing['6']} ${vars.spacing['5']}`,
  textAlign: 'center',
  background: vars.background.surface,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.lg,
  margin: `0 ${vars.spacing['3']}`,
});

export const emptyQueueIcon = style({
  fontSize: vars.typography.size['5xl'],
  color: vars.colors.primary,
  marginBottom: vars.spacing['3'],
});

export const emptyQueueTitle = style({
  fontSize: vars.typography.size['2xl'],
  fontWeight: vars.typography.weight.bold,
  color: vars.text.primary,
  margin: `0 0 ${vars.spacing['2']} 0`,
});

export const emptyQueueSubtitle = style({
  fontSize: vars.typography.size.base,
  color: vars.text.secondary,
  margin: `0 0 ${vars.spacing['4']} 0`,
});

export const emptyQueueActions = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
  alignItems: 'center',
});

export const emptyQueueNotifyButton = style({
  '@media': {
    '(hover: hover)': {
      ':hover': {
        background: vars.colors.primaryHover,
      },
    },
  },
  padding: `${vars.spacing['2']} ${vars.spacing['4']}`,
  background: vars.colors.primary,
  color: vars.text.inverse,
  border: 'none',
  borderRadius: vars.border.radius.base,
  cursor: 'pointer',
  fontWeight: vars.typography.weight.semibold,
});

export const emptyQueueOptedIn = style({
  padding: `${vars.spacing['2']} ${vars.spacing['4']}`,
  background: vars.colors.primaryBgSubtle,
  color: vars.colors.primaryTextEmphasis,
  borderRadius: vars.border.radius.base,
  fontWeight: vars.typography.weight.semibold,
});

export const emptyQueueBrowseLink = style({
  color: vars.text.link,
  textDecoration: 'underline',
  fontWeight: vars.typography.weight.medium,
});

export const emptyQueueError = style({
  marginTop: vars.spacing['3'],
  color: vars.text.danger,
  fontSize: vars.typography.size.sm,
});
