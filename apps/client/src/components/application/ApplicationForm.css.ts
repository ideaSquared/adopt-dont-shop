import { globalStyle, style, styleVariants } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const formContainer = style({
  minHeight: '400px',
});

export const reviewContainer = style({
  maxWidth: '640px',
});

export const reviewTitle = style({
  fontSize: vars.typography.size['2xl'],
  color: vars.text.primary,
  margin: `0 0 ${vars.spacing['2']} 0`,
});

export const reviewDescription = style({
  color: vars.text.secondary,
  margin: `0 0 ${vars.spacing['5']} 0`,
});

export const reviewCategory = style({
  marginBottom: vars.spacing['4'],
  padding: vars.spacing['4'],
  background: vars.background.surface,
  borderRadius: vars.border.radius.base,
});

export const reviewCategoryHeader = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: vars.spacing['3'],
  margin: `0 0 ${vars.spacing['3']} 0`,
  borderBottom: `${vars.border.width.thin} solid ${vars.border.color.default}`,
});

export const reviewCategoryTitle = style({
  fontSize: vars.typography.size.base,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  margin: 0,
  paddingBottom: vars.spacing['2'],
});

export const reviewItem = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
  padding: `${vars.spacing['2']} 0`,
  selectors: {
    '& + &': {
      borderTop: `${vars.border.width.thin} solid ${vars.border.color.default}`,
    },
  },
});

// Checkbox row: label text wraps beside the box instead of stacking under it.
export const consentRow = style([
  reviewItem,
  {
    alignItems: 'flex-start',
    gap: vars.spacing['2'],
  },
]);

export const consentError = style({
  margin: `${vars.spacing['2']} 0 0 0`,
  fontSize: vars.typography.size.sm,
  color: vars.colors.dangerHover,
});

export const reviewLabel = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
});

export const reviewValue = style({
  fontSize: vars.typography.size.base,
  color: vars.text.primary,
});

export const navigationButtons = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  marginTop: vars.spacing['5'],
  paddingTop: vars.spacing['5'],
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  '@media': {
    [media.down('md')]: {
      flexDirection: 'column',
      gap: vars.spacing['3'],
      // C4: on mobile the question steps run long, so pin the step
      // navigation (Back / Continue / Send) to the bottom of the viewport
      // so the primary CTA is always reachable without scrolling to the end.
      position: 'sticky',
      // Sit above the fixed bottom tab bar the app shell reserves space for.
      bottom: `calc(${vars.size.bottomNav} + env(safe-area-inset-bottom, 0px))`,
      zIndex: vars.zIndex.sticky,
      background: vars.background.body,
      paddingBottom: vars.spacing['3'],
      boxShadow: vars.shadows.lg,
    },
  },
});

export const buttonGroup = style({
  display: 'flex',
  gap: vars.spacing['3'],
  '@media': {
    [media.down('md')]: {
      // Primary action on its own full-width row, "Save for later" beneath it.
      flexDirection: 'column-reverse',
      width: '100%',
    },
  },
});

globalStyle(`${buttonGroup} button`, {
  '@media': {
    [media.down('md')]: {
      width: '100%',
      minHeight: vars.size.touchTarget,
    },
  },
});

export const saveIndicator = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['3'],
  '@media': {
    [media.down('md')]: {
      width: '100%',
      justifyContent: 'space-between',
    },
  },
});

export const saveStatusText = style({
  fontSize: vars.typography.size.xs,
});

export const saveStatusVariants = styleVariants({
  saved: { color: vars.colors.successHover },
  saving: { color: vars.text.muted },
  error: { color: vars.colors.dangerHover },
  idle: { color: vars.border.color.strong },
});
