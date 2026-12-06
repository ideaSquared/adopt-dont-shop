import { style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const formGroup = style({
  marginBottom: vars.spacing['4'],
  selectors: {
    '&:last-child': {
      marginBottom: 0,
    },
  },
});

export const infoBox = style({
  background: vars.background.muted,
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  borderRadius: vars.border.radius.base,
  padding: vars.spacing['3'],
  marginBottom: vars.spacing['4'],
});

export const infoLabel = style({
  fontSize: vars.typography.size.xs,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.tertiary,
  textTransform: 'uppercase',
  letterSpacing: vars.typography.letterSpacing.wider,
  marginBottom: vars.spacing['1'],
});

export const infoValue = style({
  fontSize: vars.typography.size.base,
  color: vars.text.primary,
  fontWeight: vars.typography.weight.medium,
  // A long recipient email wraps instead of being cut off.
  overflowWrap: 'anywhere',
});

export const helpText = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
  marginTop: vars.spacing['1'],
});

export const templateGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
  gap: vars.spacing['2'],
  marginBottom: vars.spacing['4'],
  '@media': {
    [media.down('sm')]: {
      gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
    },
  },
});

export const templateCard = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  padding: vars.spacing['3'],
  border: `${vars.border.width.base} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.base,
  background: vars.background.surface,
  cursor: 'pointer',
  transition: `background-color ${vars.transitions.fast}, border-color ${vars.transitions.fast}`,
  '@media': {
    '(prefers-reduced-motion: reduce)': {
      transition: 'none',
    },
    '(hover: hover)': {
      selectors: {
        '&:hover:not(:disabled)': {
          borderColor: vars.colors.primary,
          background: vars.colors.primaryBgSubtle,
        },
      },
    },
  },
  textAlign: 'left',
  ':disabled': {
    cursor: 'not-allowed',
    opacity: 0.6,
  },
});

export const templateCardSelected = style({
  borderColor: vars.colors.primary,
  background: vars.colors.primaryBgSubtle,
});

export const templateIcon = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '40px',
  height: '40px',
  borderRadius: vars.border.radius.base,
  background: vars.background.muted,
  color: vars.text.tertiary,
  marginBottom: vars.spacing['3'],
});

export const templateIconSelected = style({
  background: vars.colors.primaryBgSubtle,
  color: vars.colors.primary,
});

export const templateName = style({
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  marginBottom: vars.spacing['1'],
});

export const templateDescription = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.tertiary,
  lineHeight: vars.typography.lineHeight.snug,
});

export const templatePreview = style({
  background: vars.background.muted,
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  borderRadius: vars.border.radius.base,
  padding: vars.spacing['3'],
  marginBottom: vars.spacing['4'],
});

export const previewLabel = style({
  fontSize: vars.typography.size.xs,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.tertiary,
  textTransform: 'uppercase',
  letterSpacing: vars.typography.letterSpacing.wider,
  marginBottom: vars.spacing['2'],
});

export const previewSubject = style({
  fontSize: vars.typography.size.base,
  color: vars.text.primary,
  fontWeight: vars.typography.weight.semibold,
  marginBottom: vars.spacing['2'],
});

export const previewDescription = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
  lineHeight: vars.typography.lineHeight.normal,
});

export const footerButtons = style({
  display: 'flex',
  justifyContent: 'flex-end',
  gap: vars.spacing['2'],
});

export const modalHeader = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
});

export const modalHeaderTitle = style({
  fontWeight: vars.typography.weight.semibold,
  fontSize: vars.typography.size.lg,
});

export const modalHeaderSubtitle = style({
  fontSize: vars.typography.size.sm,
  opacity: 0.8,
  marginTop: vars.spacing['1'],
});

export const label = style({
  display: 'block',
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.secondary,
  marginBottom: vars.spacing['2'],
});
