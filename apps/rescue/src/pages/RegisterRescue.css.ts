import { globalStyle, style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const pageContainer = style({
  maxWidth: '720px',
  margin: `${vars.spacing['5']} auto`,
  padding: `0 ${vars.spacing['3']}`,
});

export const card = style({
  backgroundColor: vars.background.surface,
  borderRadius: vars.border.radius.lg,
  padding: vars.spacing['6'],
  boxShadow: vars.shadows.base,
  '@media': {
    [media.down('md')]: {
      padding: vars.spacing['4'],
      // Room for the pinned Back / Next bar so it never covers the last field.
      paddingBottom: `calc(${vars.size.touchTarget} + ${vars.spacing['8']})`,
    },
  },
});

// The success page has no pinned button bar, so it does not need the room for one.
export const cardWithoutBar = style({
  '@media': {
    [media.down('md')]: {
      paddingBottom: vars.spacing['4'],
    },
  },
});

export const stepper = style({
  marginBottom: vars.spacing['6'],
});

// The full five-step stepper fills a phone screen, so below md it is replaced
// by a one-line "Step N of 5" with a thin progress bar.
export const fullStepper = style({
  '@media': {
    [media.down('md')]: {
      display: 'none',
    },
  },
});

export const compactProgress = style({
  display: 'none',
  '@media': {
    [media.down('md')]: {
      display: 'block',
      marginBottom: vars.spacing['4'],
    },
  },
});

export const compactProgressLabel = style({
  margin: `0 0 ${vars.spacing['2']}`,
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.medium,
  color: vars.text.secondary,
});

export const compactProgressTrack = style({
  height: vars.spacing['1'],
  borderRadius: vars.border.radius.pill,
  backgroundColor: vars.border.color.default,
  overflow: 'hidden',
});

export const compactProgressBar = style({
  height: '100%',
  backgroundColor: vars.colors.primary,
});

export const requiredNote = style({
  margin: `0 0 ${vars.spacing['3']}`,
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
});

export const stepTitle = style({
  fontSize: vars.typography.size['2xl'],
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  marginBottom: vars.spacing['4'],
});

export const stepDescription = style({
  color: vars.text.secondary,
  marginBottom: vars.spacing['4'],
});

export const fieldGroup = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
  marginBottom: vars.spacing['4'],
});

export const fieldRow = style({
  display: 'grid',
  gridTemplateColumns: '1fr 1fr',
  gap: vars.spacing['3'],
  '@media': {
    [media.down('sm')]: {
      gridTemplateColumns: '1fr',
    },
  },
});

export const field = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
});

// On phones Back / Next stay pinned to the bottom of the screen so Next is never
// below the fold (safe-area aware, for the home indicator).
export const buttonRow = style({
  display: 'flex',
  justifyContent: 'space-between',
  gap: vars.spacing['3'],
  marginTop: vars.spacing['4'],
  '@media': {
    [media.down('md')]: {
      position: 'fixed',
      left: 0,
      right: 0,
      bottom: 0,
      marginTop: 0,
      padding: `${vars.spacing['3']} calc(${vars.spacing['3']} + env(safe-area-inset-right, 0px)) calc(${vars.spacing['3']} + env(safe-area-inset-bottom, 0px)) calc(${vars.spacing['3']} + env(safe-area-inset-left, 0px))`,
      backgroundColor: vars.background.surface,
      borderTop: `${vars.border.width.thin} solid ${vars.border.color.default}`,
      boxShadow: vars.shadows.base,
      zIndex: vars.zIndex.sticky,
    },
  },
});

globalStyle(`${buttonRow} > button`, {
  '@media': {
    [media.down('md')]: {
      flex: 1,
    },
  },
});

export const buttonRowCentered = style({
  display: 'flex',
  justifyContent: 'center',
  gap: vars.spacing['3'],
  marginTop: vars.spacing['5'],
});

export const reviewSection = style({
  marginBottom: vars.spacing['3'],
});

export const reviewLabel = style({
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  fontSize: vars.typography.size.sm,
});

export const reviewValue = style({
  color: vars.text.secondary,
  fontSize: vars.typography.size.base,
});

export const successContainer = style({
  textAlign: 'center',
  padding: vars.spacing['6'],
  '@media': {
    [media.down('md')]: {
      padding: vars.spacing['2'],
    },
  },
});

export const successTitle = style({
  fontSize: vars.typography.size['2xl'],
  fontWeight: vars.typography.weight.semibold,
  color: vars.colors.success,
  marginBottom: vars.spacing['3'],
});

export const successMessage = style({
  color: vars.text.secondary,
  lineHeight: vars.typography.lineHeight.relaxed,
});

export const nextStepsTitle = style({
  margin: `${vars.spacing['4']} 0 ${vars.spacing['2']}`,
  fontSize: vars.typography.size.lg,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  textAlign: 'left',
});

export const nextSteps = style({
  margin: 0,
  paddingLeft: vars.spacing['5'],
  display: 'grid',
  gap: vars.spacing['3'],
  color: vars.text.secondary,
  lineHeight: vars.typography.lineHeight.relaxed,
  textAlign: 'left',
});

export const successNote = style({
  marginTop: vars.spacing['4'],
  color: vars.text.tertiary,
  fontSize: vars.typography.size.sm,
});

export const optionalHint = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.tertiary,
  marginTop: vars.spacing['1'],
});
