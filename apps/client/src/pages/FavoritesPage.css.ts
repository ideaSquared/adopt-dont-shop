import { media, vars } from '@adopt-dont-shop/lib.components/theme';
import { globalStyle, style } from '@vanilla-extract/css';

export const pageContainer = style({
  minHeight: ['100vh', '100dvh'],
  padding: `${vars.spacing['5']} 0`,
  '@media': {
    // The shared Container adds no side padding on phones.
    [media.down('md')]: {
      padding: `${vars.spacing['5']} ${vars.spacing['3']}`,
    },
  },
});

export const petGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))',
  gap: vars.spacing['5'],
  marginBottom: vars.spacing['6'],
  '@media': {
    [media.down('md')]: {
      gridTemplateColumns: '1fr',
      gap: vars.spacing['4'],
    },
  },
});

export const ctaButton = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
  background: vars.colors.primary,
  color: vars.text.inverse,
  padding: `${vars.spacing['3']} ${vars.spacing['4']}`,
  borderRadius: vars.border.radius.lg,
  textDecoration: 'none',
  fontWeight: vars.typography.weight.medium,
  boxShadow: vars.shadows.sm,
  transition: `background-color ${vars.transitions.fast}, box-shadow ${vars.transitions.fast}, transform ${vars.transitions.fast}`,
  '@media': {
    '(hover: hover)': {
      ':hover': {
        background: vars.colors.primaryHover,
        boxShadow: vars.shadows.base,
        transform: 'translateY(-1px)',
      },
    },
    '(prefers-reduced-motion: reduce)': { transition: 'none', transform: 'none' },
  },
});

export const loginPrompt = style({
  textAlign: 'center',
  padding: `${vars.spacing['7']} ${vars.spacing['5']}`,
  background: vars.background.muted,
  borderRadius: vars.border.radius['2xl'],
  margin: `${vars.spacing['5']} 0`,
});

globalStyle(`${loginPrompt} h2`, {
  fontFamily: vars.typography.family.display,
  fontSize: vars.typography.size['3xl'],
  color: vars.text.primary,
  marginBottom: vars.spacing['3'],
});

globalStyle(`${loginPrompt} p`, {
  fontSize: vars.typography.size.lg,
  color: vars.text.secondary,
  marginBottom: vars.spacing['5'],
  lineHeight: vars.typography.lineHeight.relaxed,
});

export const statsContainer = style({
  display: 'flex',
  justifyContent: 'center',
  gap: vars.spacing['5'],
  marginBottom: vars.spacing['6'],
  flexWrap: 'wrap',
  '@media': {
    [media.down('md')]: {
      gap: vars.spacing['3'],
    },
  },
});

export const statCard = style({
  background: vars.background.surface,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.lg,
  padding: vars.spacing['4'],
  textAlign: 'center',
  minWidth: '120px',
  boxShadow: vars.shadows.sm,
});

globalStyle(`${statCard} .number`, {
  fontFamily: vars.typography.family.display,
  fontSize: vars.typography.size['3xl'],
  fontWeight: vars.typography.weight.bold,
  color: vars.colors.primaryHover,
  marginBottom: vars.spacing['2'],
});

globalStyle(`${statCard} .label`, {
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
  textTransform: 'uppercase',
  letterSpacing: vars.typography.letterSpacing.wide,
});

export const errorAlert = style({
  margin: `${vars.spacing['5']} 0`,
});
