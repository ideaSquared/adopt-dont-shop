import { style, styleVariants } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const grid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
  gap: vars.spacing['3'],
});

export const tile = style({
  position: 'relative',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: vars.spacing['2'],
  padding: vars.spacing['3'],
  borderRadius: vars.border.radius.lg,
  border: `${vars.border.width.base} solid`,
  cursor: 'pointer',
  textAlign: 'center',
  transition: `background ${vars.transitions.fast}, border-color ${vars.transitions.fast}, transform ${vars.transitions.fast}`,
  minHeight: '92px',
  ':active': {
    transform: 'scale(0.98)',
  },
  ':focus-within': {
    outline: `${vars.border.width.base} solid ${vars.colors.primary}`,
    outlineOffset: vars.border.focusOffset,
  },
  '@media': {
    '(prefers-reduced-motion: reduce)': { transition: 'none', transform: 'none' },
  },
});

export const compactGrid = style({
  display: 'grid',
  gridTemplateColumns: '1fr',
  gap: vars.spacing['2'],
});

export const compactTile = style({
  flexDirection: 'row',
  justifyContent: 'flex-start',
  textAlign: 'left',
  minHeight: vars.size.touchTarget,
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
});

export const radioMark = style({
  fontSize: vars.typography.size.lg,
  lineHeight: vars.typography.lineHeight.none,
  color: vars.text.primary,
});

export const tileVariants = styleVariants({
  selected: {
    '@media': { '(hover: hover)': { ':hover': { background: vars.colors.primaryBgSubtle } } },
    background: vars.colors.primaryBgSubtle,
    borderColor: vars.colors.primary,
  },
  unselected: {
    '@media': { '(hover: hover)': { ':hover': { background: vars.colors.primaryBgSubtle } } },
    background: vars.background.body,
    borderColor: vars.border.color.default,
  },
  error: {
    '@media': { '(hover: hover)': { ':hover': { background: vars.colors.primaryBgSubtle } } },
    background: vars.background.body,
    borderColor: vars.colors.danger,
  },
});

export const hiddenRadio = style({
  position: 'absolute',
  opacity: '0' as unknown as number,
  pointerEvents: 'none',
  width: '0',
  height: '0',
});

export const emoji = style({
  fontSize: vars.typography.size['2xl'],
  lineHeight: vars.typography.lineHeight.none,
});

export const label = style({
  fontSize: vars.typography.size.xs,
  lineHeight: vars.typography.lineHeight.tight,
});

export const compactLabel = style({
  fontSize: vars.typography.size.base,
});

export const labelVariants = styleVariants({
  selected: { fontWeight: vars.typography.weight.semibold, color: vars.colors.primaryActive },
  unselected: { fontWeight: vars.typography.weight.medium, color: vars.text.primary },
});
