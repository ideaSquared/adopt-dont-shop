import { vars } from '@adopt-dont-shop/lib.components/theme';
import { globalStyle, style } from '@vanilla-extract/css';

export const styledCard = style({
  padding: 0,
  overflow: 'hidden',
  transition: `transform ${vars.transitions.fast}, box-shadow ${vars.transitions.fast}`,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  ':hover': {
    transform: 'translateY(-2px)',
    boxShadow: vars.shadows.lg,
  },
  '@media': {
    '(prefers-reduced-motion: reduce)': {
      transition: 'none',
    },
  },
});

export const petImageContainer = style({
  position: 'relative',
  width: '100%',
  height: '200px',
  background: vars.background.muted,
  overflow: 'hidden',
});

export const placeholderImage = style({
  width: '100%',
  height: '100%',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  fontSize: vars.typography.size['5xl'],
  color: vars.text.muted,
  background: vars.background.muted,
});

export const statusBadgeContainer = style({
  position: 'absolute',
  top: vars.spacing['2'],
  right: vars.spacing['2'],
});

// ADS-646: bulk-select checkbox overlay in the top-left of the card image.
export const selectCheckboxLabel = style({
  position: 'absolute',
  top: vars.spacing['2'],
  left: vars.spacing['2'],
  zIndex: vars.zIndex.docked,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '1.75rem',
  height: '1.75rem',
  background: vars.background.surface,
  borderRadius: vars.border.radius.sm,
  border: `${vars.border.width.thin} solid ${vars.border.color.strong}`,
  cursor: 'pointer',
});

globalStyle(`${selectCheckboxLabel} input[type="checkbox"]`, {
  width: '1rem',
  height: '1rem',
  cursor: 'pointer',
  margin: 0,
});

// ADS-646: inline status dropdown styled to match the outline-sm buttons it
// sits next to in the action row, so the card actions read as a single
// cohesive control strip.
export const inlineStatusLabel = style({
  flex: 1,
  display: 'flex',
});

export const inlineStatusSrOnly = style({
  position: 'absolute',
  width: '1px',
  height: '1px',
  padding: 0,
  margin: '-1px', // visually-hidden clip pattern
  overflow: 'hidden',
  clip: 'rect(0,0,0,0)',
  whiteSpace: 'nowrap',
  border: 0,
});

export const inlineStatusSelect = style({
  width: '100%',
  height: '32px',
  padding: `0 ${vars.spacing['2']}`,
  borderRadius: vars.border.radius.base,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  background: vars.background.surface,
  fontSize: vars.typography.size.sm,
  color: vars.text.primary,
  cursor: 'pointer',
});

export const petContent = style({
  padding: vars.spacing['4'],
});

export const petHeader = style({
  marginBottom: vars.spacing['3'],
});

globalStyle(`${petHeader} .pet-info`, {
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  margin: 0,
});

globalStyle(`${petHeader} h3`, {
  fontSize: vars.typography.size.xl,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  margin: `0 0 ${vars.spacing['1']} 0`,
  lineHeight: vars.typography.lineHeight.tight,
});

export const petDetails = style({
  display: 'grid',
  gridTemplateColumns: '1fr 1fr',
  gap: vars.spacing['2'],
  marginBottom: vars.spacing['3'],
  fontSize: vars.typography.size.sm,
});

globalStyle(`${petDetails} .detail-item`, {
  display: 'flex',
  justifyContent: 'space-between',
  padding: `${vars.spacing['1']} 0`,
  borderBottom: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
});

globalStyle(`${petDetails} .detail-item .label`, {
  color: vars.text.secondary,
  fontWeight: vars.typography.weight.medium,
});

globalStyle(`${petDetails} .detail-item .value`, {
  color: vars.text.primary,
});

export const petDescription = style({
  marginBottom: vars.spacing['3'],
});

globalStyle(`${petDescription} p`, {
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  lineHeight: vars.typography.lineHeight.normal,
  margin: 0,
  overflow: 'hidden',
  display: '-webkit-box',
  WebkitLineClamp: 2,
  WebkitBoxOrient: 'vertical',
});

export const petActions = style({
  display: 'flex',
  gap: vars.spacing['2'],
  marginTop: vars.spacing['3'],
});

globalStyle(`${petActions} button`, {
  flex: 1,
  fontSize: vars.typography.size.sm,
});

export const statusLink = style({
  display: 'inline-flex',
  textDecoration: 'none',
});

export const modalActions = style({
  display: 'flex',
  gap: vars.spacing['2'],
  justifyContent: 'flex-end',
  marginTop: vars.spacing['5'],
});

export const dangerText = style({
  // text.danger, not #ef4444: that measured ~3.8:1 on the white card.
  color: vars.text.danger,
});

// The outline Button tints its hover/pressed background with
// colors.primaryBgSubtle, where text.danger is only ~4.0:1. Keep the card's
// own surface behind the label instead; the border, shadow and lift still show
// the state. The doubled class outranks the Button recipe's selector.
globalStyle(
  `${dangerText}${dangerText}:hover:not(:disabled), ${dangerText}${dangerText}:active:not(:disabled)`,
  {
    background: vars.background.surface,
    color: vars.text.danger,
  }
);

export const deleteWarning = style({
  marginBottom: vars.spacing['3'],
  color: vars.text.secondary,
});
