import { globalStyle, style } from '@vanilla-extract/css';

import { vars } from '@adopt-dont-shop/lib.components/theme';

export const container = style({
  minHeight: ['calc(100vh - 200px)', 'calc(100dvh - 200px)'],
  display: 'flex',
  alignItems: 'flex-start',
  justifyContent: 'center',
  padding: `${vars.spacing['5']} ${vars.spacing['3']} ${vars.spacing['8']}`,
  background: `linear-gradient(135deg, ${vars.background.surface} 0%, ${vars.background.body} 100%)`,
});

export const card = style({
  width: '100%',
  maxWidth: '720px',
  padding: vars.spacing['5'],
});

export const header = style({
  marginBottom: vars.spacing['5'],
  textAlign: 'center',
});

export const heroIcon = style({
  fontSize: vars.typography.size['5xl'],
  lineHeight: vars.typography.lineHeight.none,
  marginBottom: vars.spacing['3'],
  display: 'inline-block',
});

globalStyle(`${header} h1`, {
  fontSize: vars.typography.size['3xl'],
  marginBottom: vars.spacing['2'],
  color: vars.text.primary,
});

globalStyle(`${header} p`, {
  color: vars.text.tertiary,
  lineHeight: vars.typography.lineHeight.relaxed,
  fontSize: vars.typography.size.base,
  margin: 0,
});

export const stepper = style({
  marginBottom: vars.spacing['5'],
});

export const section = style({
  marginBottom: vars.spacing['5'],
});

globalStyle(`${section} h3`, {
  fontSize: vars.typography.size.base,
  fontWeight: vars.typography.weight.semibold,
  marginBottom: vars.spacing['3'],
  color: vars.text.primary,
});

globalStyle(`${section} p.hint`, {
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
  margin: `0 0 ${vars.spacing['3']}`,
});

export const chipGroup = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.spacing['2'],
});

export const chip = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.pill,
  cursor: 'pointer',
  fontSize: vars.typography.size.sm,
  background: vars.background.surface,
  color: vars.text.primary,
  userSelect: 'none',
  transition: `background ${vars.transitions.fast}, border-color ${vars.transitions.fast}, color ${vars.transitions.fast}, transform ${vars.transitions.fast}`,
  selectors: {
    '&:focus-within': {
      outline: `${vars.border.width.base} solid ${vars.colors.primary}`,
      outlineOffset: vars.border.focusOffset,
    },
  },
  '@media': {
    '(hover: hover)': {
      selectors: {
        '&:hover': {
          borderColor: vars.colors.primary,
          transform: 'translateY(-1px)',
        },
      },
    },
    '(prefers-reduced-motion: reduce)': { transition: 'none', transform: 'none' },
  },
});

export const chipIcon = style({
  fontSize: vars.typography.size.lg,
  lineHeight: vars.typography.lineHeight.none,
});

export const chipSelected = style({
  background: vars.colors.primaryBgSubtle,
  borderColor: vars.colors.primary,
  color: vars.colors.primaryTextEmphasis,
  fontWeight: vars.typography.weight.semibold,
});

export const srInput = style({
  position: 'absolute',
  width: '1px',
  height: '1px',
  padding: 0,
  margin: 0,
  overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
  border: 0,
});

export const tileGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))',
  gap: vars.spacing['2'],
});

export const tile = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: vars.spacing['1'],
  padding: vars.spacing['3'],
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.lg,
  cursor: 'pointer',
  fontSize: vars.typography.size.sm,
  background: vars.background.surface,
  color: vars.text.primary,
  userSelect: 'none',
  textAlign: 'center',
  transition: `background ${vars.transitions.fast}, border-color ${vars.transitions.fast}, transform ${vars.transitions.fast}`,
  selectors: {
    '&:focus-within': {
      outline: `${vars.border.width.base} solid ${vars.colors.primary}`,
      outlineOffset: vars.border.focusOffset,
    },
  },
  '@media': {
    '(hover: hover)': {
      selectors: {
        '&:hover': {
          borderColor: vars.colors.primary,
          transform: 'translateY(-1px)',
        },
      },
    },
    '(prefers-reduced-motion: reduce)': { transition: 'none', transform: 'none' },
  },
});

export const tileSelected = style({
  background: vars.colors.primaryBgSubtle,
  borderColor: vars.colors.primary,
  color: vars.colors.primaryTextEmphasis,
  fontWeight: vars.typography.weight.semibold,
});

export const tileIcon = style({
  fontSize: vars.typography.size['3xl'],
  lineHeight: vars.typography.lineHeight.none,
});

export const sliderField = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
  marginTop: vars.spacing['1'],
});

export const sliderHeader = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'baseline',
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
});

export const sliderValue = style({
  fontSize: vars.typography.size.base,
  fontWeight: vars.typography.weight.semibold,
  color: vars.colors.primaryTextEmphasis,
});

export const slider = style({
  width: '100%',
  minHeight: vars.size.touchTarget,
  accentColor: vars.colors.primary,
  cursor: 'pointer',
});

export const actions = style({
  display: 'flex',
  justifyContent: 'space-between',
  gap: vars.spacing['3'],
  marginTop: vars.spacing['5'],
  paddingTop: vars.spacing['4'],
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.default}`,
});

export const alertWrap = style({
  marginBottom: vars.spacing['3'],
});

export const reviewSection = style({
  marginBottom: vars.spacing['4'],
  padding: vars.spacing['3'],
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.lg,
  background: vars.background.surface,
});

globalStyle(`${reviewSection} h4`, {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'baseline',
  gap: vars.spacing['3'],
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
  marginBottom: vars.spacing['2'],
  color: vars.text.primary,
});

export const reviewItem = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  padding: `${vars.spacing['1']} 0`,
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
});
