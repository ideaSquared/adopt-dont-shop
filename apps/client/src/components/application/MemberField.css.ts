import { style, styleVariants } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const container = style({
  borderRadius: vars.border.radius.base,
  padding: vars.spacing['3'],
  background: vars.background.body,
});

export const containerVariants = styleVariants({
  normal: { border: `${vars.border.width.thin} solid ${vars.border.color.default}` },
  error: { border: `${vars.border.width.thin} solid ${vars.colors.danger}` },
});

export const addSection = style({
  display: 'flex',
  gap: vars.spacing['2'],
  flexWrap: 'wrap',
});

export const addButton = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: vars.spacing['1'],
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  minWidth: '4.5rem',
  border: `${vars.border.width.base} dashed ${vars.border.color.default}`,
  borderRadius: vars.border.radius.base,
  background: vars.background.surface,
  cursor: 'pointer',
  position: 'relative',
  transition: `border-color ${vars.transitions.fast}, background ${vars.transitions.fast}`,
  '@media': {
    '(hover: hover)': {
      ':hover': {
        borderColor: vars.colors.primary,
        background: vars.colors.primaryBgSubtle,
      },
    },
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
});

export const addIcon = style({
  fontSize: vars.typography.size['2xl'],
  lineHeight: vars.typography.lineHeight.none,
});

export const addLabel = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.secondary,
  fontWeight: vars.typography.weight.medium,
  whiteSpace: 'nowrap',
});

export const countBadge = style({
  position: 'absolute',
  top: '-0.4rem',
  right: '-0.4rem',
  background: vars.colors.primary,
  color: vars.text.inverse,
  borderRadius: vars.border.radius.pill,
  minWidth: '1.25rem',
  height: '1.25rem',
  padding: `0 ${vars.spacing['1']}`,
  fontSize: vars.typography.size.xs,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  fontWeight: vars.typography.weight.bold,
});

export const plusIcon = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.secondary,
  fontWeight: vars.typography.weight.bold,
});

export const itemsSection = style({
  marginTop: vars.spacing['3'],
  paddingTop: vars.spacing['3'],
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.spacing['2'],
});

export const itemCard = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
  padding: `${vars.spacing['1']} ${vars.spacing['2']} ${vars.spacing['1']} ${vars.spacing['3']}`,
  background: vars.background.surface,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.pill,
});

export const itemIcon = style({
  fontSize: vars.typography.size.xl,
  lineHeight: vars.typography.lineHeight.none,
});

export const itemInfo = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
});

export const itemInfoColumn = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
});

export const itemLabel = style({
  fontSize: vars.typography.size.xs,
  fontWeight: vars.typography.weight.medium,
  color: vars.text.primary,
  lineHeight: vars.typography.lineHeight.none,
});

export const itemSubLabel = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.secondary,
  lineHeight: vars.typography.lineHeight.none,
});

export const detailRow = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['1'],
});

export const detailLabel = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.secondary,
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.spacing['1'],
  cursor: 'pointer',
});

export const ageRow = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['1'],
});

export const ageLabel = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.secondary,
});

export const ageInput = style({
  width: '3rem',
  padding: vars.spacing['1'],
  fontSize: vars.typography.size.xs,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.sm,
  color: vars.text.primary,
  background: vars.background.body,
  textAlign: 'center',
  ':focus': {
    borderColor: vars.colors.primary,
  },
  ':focus-visible': {
    outline: `${vars.border.width.base} solid ${vars.colors.primary}`,
    outlineOffset: vars.border.focusOffset,
  },
});

export const ageInputNarrow = style({
  width: '2.75rem',
  padding: vars.spacing['1'],
  fontSize: vars.typography.size.xs,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.sm,
  color: vars.text.primary,
  background: vars.background.body,
  textAlign: 'center',
  ':focus': {
    borderColor: vars.colors.primary,
  },
  ':focus-visible': {
    outline: `${vars.border.width.base} solid ${vars.colors.primary}`,
    outlineOffset: vars.border.focusOffset,
  },
});

export const neuteredToggle = style({
  margin: '0',
  cursor: 'pointer',
});

export const removeButton = style({
  background: 'none',
  border: 'none',
  cursor: 'pointer',
  color: vars.text.secondary,
  fontSize: vars.typography.size.lg,
  lineHeight: vars.typography.lineHeight.none,
  padding: vars.spacing['1'],
  borderRadius: vars.border.radius.pill,
  display: 'flex',
  alignItems: 'center',
  transition: `color ${vars.transitions.fast}, background ${vars.transitions.fast}`,
  '@media': {
    '(hover: hover)': {
      ':hover': {
        color: vars.colors.dangerHover,
        background: vars.colors.dangerBgSubtle,
      },
    },
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
});

export const emptyHint = style({
  margin: `${vars.spacing['3']} 0 0`,
  paddingTop: vars.spacing['3'],
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  fontSize: vars.typography.size.xs,
  color: vars.text.secondary,
  textAlign: 'center',
});
