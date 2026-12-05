import { style, styleVariants } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const group = style({
  display: 'grid',
  gridTemplateColumns: '1fr 1fr',
  gap: vars.spacing['3'],
  '@media': {
    [media.down('xs')]: {
      gridTemplateColumns: '1fr',
    },
  },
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

export const tileVariants = styleVariants({
  yesSelected: {
    '@media': { '(hover: hover)': { ':hover': { background: vars.colors.successBgSubtle } } },
    background: vars.colors.successBgSubtle,
    borderColor: vars.colors.success,
  },
  noSelected: {
    '@media': { '(hover: hover)': { ':hover': { background: vars.background.muted } } },
    background: vars.background.muted,
    borderColor: vars.text.muted,
  },
  yesUnselected: {
    '@media': { '(hover: hover)': { ':hover': { background: vars.colors.successBgSubtle } } },
    background: vars.background.body,
    borderColor: vars.border.color.default,
  },
  noUnselected: {
    '@media': { '(hover: hover)': { ':hover': { background: vars.background.muted } } },
    background: vars.background.body,
    borderColor: vars.border.color.default,
  },
  yesError: {
    '@media': { '(hover: hover)': { ':hover': { background: vars.colors.successBgSubtle } } },
    background: vars.background.body,
    borderColor: vars.colors.danger,
  },
  noError: {
    '@media': { '(hover: hover)': { ':hover': { background: vars.background.muted } } },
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
  fontSize: vars.typography.size.base,
});

export const labelVariants = styleVariants({
  yesSelected: { fontWeight: vars.typography.weight.semibold, color: vars.colors.successActive },
  noSelected: { fontWeight: vars.typography.weight.semibold, color: vars.text.secondary },
  unselected: { fontWeight: vars.typography.weight.medium, color: vars.text.primary },
});
