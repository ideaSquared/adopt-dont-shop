import { globalStyle, style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const styledCard = style({
  height: '100%',
  display: 'flex',
  flexDirection: 'column',
  transition: `transform ${vars.transitions.fast}, box-shadow ${vars.transitions.fast}`,
  cursor: 'pointer',
  textDecoration: 'none',
  color: 'inherit',
  '@media': {
    '(hover: hover)': {
      ':hover': {
        transform: 'translateY(-4px)',
        boxShadow: vars.shadows.lg,
      },
    },
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
});

export const imageContainer = style({
  position: 'relative',
  height: '200px',
  overflow: 'hidden',
  borderRadius: `${vars.border.radius.base} ${vars.border.radius.base} 0 0`,
});

globalStyle(`${imageContainer} img`, {
  width: '100%',
  height: '100%',
  objectFit: 'cover',
  transition: `transform ${vars.transitions.base}`,
});

globalStyle(`${imageContainer} img`, {
  '@media': {
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
});

globalStyle(`${imageContainer}:hover img`, {
  '@media': {
    '(hover: hover)': {
      transform: 'scale(1.05)',
    },
  },
});

export const favoriteButton = style({
  position: 'absolute',
  top: vars.spacing['2'],
  right: vars.spacing['2'],
  background: vars.background.surface,
  border: 'none',
  borderRadius: vars.border.radius.pill,
  width: vars.size.touchTarget,
  height: vars.size.touchTarget,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  cursor: 'pointer',
  transition: `background-color ${vars.transitions.fast}, transform ${vars.transitions.fast}`,
  '@media': {
    '(hover: hover)': {
      ':hover': {
        background: vars.background.surface,
        transform: 'scale(1.1)',
      },
    },
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
});

export const favoriteActive = style({
  color: vars.colors.primary,
});

export const favoriteInactive = style({
  color: vars.text.muted,
});

globalStyle(`${favoriteButton} svg`, {
  width: '20px',
  height: '20px',
});

export const statusBadge = style({
  position: 'absolute',
  top: vars.spacing['2'],
  left: vars.spacing['2'],
});

export const cardContent = style({
  padding: vars.spacing['4'],
  flexGrow: 1,
  display: 'flex',
  flexDirection: 'column',
});

export const petName = style({
  fontSize: vars.typography.size['2xl'],
  fontWeight: vars.typography.weight.semibold,
  marginBottom: vars.spacing['2'],
  color: vars.text.primary,
});

export const petDetails = style({
  marginBottom: vars.spacing['3'],
  flexGrow: 1,
});

export const detailRow = style({
  display: 'flex',
  justifyContent: 'space-between',
  marginBottom: vars.spacing['1'],
  fontSize: vars.typography.size.sm,
});

export const detailLabel = style({
  color: vars.text.secondary,
});

export const detailValue = style({
  fontWeight: vars.typography.weight.medium,
  color: vars.text.primary,
});

export const description = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  lineHeight: vars.typography.lineHeight.normal,
  marginBottom: vars.spacing['3'],
  display: '-webkit-box',
  WebkitLineClamp: 2,
  WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
});

export const cardActions = style({
  display: 'flex',
  gap: vars.spacing['2'],
  marginTop: 'auto',
});

export const rescueInfo = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.secondary,
  marginBottom: vars.spacing['3'],
  paddingTop: vars.spacing['2'],
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.default}`,
});

export const distanceBadge = style({
  position: 'absolute',
  bottom: vars.spacing['2'],
  right: vars.spacing['2'],
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.spacing['1'],
  fontSize: vars.typography.size.xs,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.inverse,
  background: vars.background.overlay,
  backdropFilter: 'blur(4px)',
  WebkitBackdropFilter: 'blur(4px)',
  borderRadius: vars.border.radius.pill,
  padding: `${vars.spacing['1']} ${vars.spacing['2']}`,
  letterSpacing: vars.typography.letterSpacing.normal,
  pointerEvents: 'none',
});

globalStyle(`${distanceBadge} svg`, {
  flexShrink: 0,
  color: vars.colors.success,
});

export const actionButton = style({
  flex: 1,
  // 44px tap target (the small Button is 32px tall).
  minHeight: vars.size.touchTarget,
});
