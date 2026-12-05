import { media, vars } from '@adopt-dont-shop/lib.components/theme';
import { globalStyle, keyframes, style } from '@vanilla-extract/css';

export const container = style({
  maxWidth: '1200px',
  margin: '0 auto',
  padding: `0 ${vars.spacing['5']}`,
  '@media': {
    [media.down('md')]: {
      padding: `0 ${vars.spacing['3']}`,
    },
  },
});

export const section = style({
  padding: `${vars.spacing['7']} 0`,
  '@media': {
    [media.down('md')]: {
      padding: `${vars.spacing['6']} 0`,
    },
  },
});

// Sections rise into place as they scroll into view, in browsers with
// scroll-driven animations. Elsewhere, and under reduced motion, they are
// simply in place.
const rise = keyframes({
  from: { opacity: 0, transform: `translateY(${vars.spacing['5']})` },
  to: { opacity: 1, transform: 'none' },
});

const reveal = style({
  '@supports': {
    '(animation-timeline: view())': {
      '@media': {
        '(prefers-reduced-motion: no-preference)': {
          animationName: rise,
          animationTimingFunction: vars.animations.easing.linear,
          animationFillMode: 'both',
          animationTimeline: 'view()',
          animationRange: 'entry 0% entry 45%',
        },
      },
    },
  },
});

export const featuredSection = style([
  section,
  {
    backgroundColor: vars.background.muted,
  },
]);

export const sectionHeader = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
  marginBottom: vars.spacing['5'],
});

export const kicker = style({
  margin: 0,
  color: vars.text.secondary,
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
  letterSpacing: vars.typography.letterSpacing.wider,
  textTransform: 'uppercase',
});

export const sectionHeading = style({
  margin: 0,
  fontSize: vars.typography.size['3xl'],
  color: vars.text.primary,
  '@media': {
    [media.up('md')]: {
      fontSize: vars.typography.size['4xl'],
    },
  },
});

const cardGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(16rem, 1fr))',
  gap: vars.spacing['3'],
  margin: 0,
  padding: 0,
  listStyle: 'none',
  '@media': {
    [media.up('md')]: {
      gap: vars.spacing['5'],
    },
  },
});

export const steps = cardGrid;
export const reasons = cardGrid;

const card = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
  padding: vars.spacing['4'],
  borderRadius: vars.border.radius.xl,
});

export const step = style([
  card,
  reveal,
  {
    backgroundColor: vars.background.surface,
    border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
    boxShadow: vars.shadows.sm,
    transition: `transform ${vars.transitions.fast}, box-shadow ${vars.transitions.fast}`,
    '@media': {
      '(hover: hover)': {
        selectors: {
          '&:hover': {
            transform: `translateY(calc(-1 * ${vars.spacing['1']}))`,
            boxShadow: vars.shadows.lg,
          },
        },
      },
      '(prefers-reduced-motion: reduce)': {
        transition: 'none',
        selectors: {
          '&:hover': { transform: 'none' },
        },
      },
    },
  },
]);

export const stepNumber = style({
  fontFamily: vars.typography.family.display,
  fontSize: vars.typography.size['5xl'],
  fontWeight: vars.typography.weight.semibold,
  lineHeight: vars.typography.lineHeight.none,
  color: vars.colors.primary,
});

export const reason = style([
  card,
  reveal,
  {
    backgroundColor: vars.colors.primaryBgSubtle,
  },
]);

export const reasonIcon = style({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: vars.size.touchTarget,
  height: vars.size.touchTarget,
  borderRadius: vars.border.radius.pill,
  backgroundColor: vars.colors.primary,
  color: vars.text.inverse,
  fontSize: vars.typography.size.xl,
});

export const cardTitle = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
  margin: 0,
  fontSize: vars.typography.size.xl,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
});

export const cardIcon = style({
  flexShrink: 0,
  color: vars.colors.primary,
});

export const cardBody = style({
  margin: 0,
  maxWidth: '65ch',
  color: vars.text.secondary,
});

export const petGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
  gap: vars.spacing['5'],
  marginBottom: vars.spacing['6'],
  '@media': {
    [media.down('md')]: {
      gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))',
      gap: vars.spacing['4'],
    },
  },
});

export const statsSection = style({
  backgroundColor: vars.background.muted,
  padding: `${vars.spacing['7']} 0`,
});

globalStyle(`${statsSection} .stats-grid`, {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
  gap: vars.spacing['5'],
  textAlign: 'center',
});

globalStyle(`${statsSection} .stat-item h3`, {
  fontFamily: vars.typography.family.display,
  fontSize: vars.typography.size['5xl'],
  fontWeight: vars.typography.weight.bold,
  color: vars.colors.primaryHover,
  marginBottom: vars.spacing['2'],
});

globalStyle(`${statsSection} .stat-item p`, {
  fontSize: vars.typography.size.xl,
  color: vars.text.secondary,
});

globalStyle(`${statsSection} .stat-item h3`, {
  '@media': {
    [media.down('md')]: {
      fontSize: vars.typography.size['3xl'],
    },
  },
});

globalStyle(`${statsSection} .stat-item p`, {
  '@media': {
    [media.down('md')]: {
      fontSize: vars.typography.size.base,
    },
  },
});

export const ctaSection = style({
  background: vars.colors.gradientPrimary,
  color: vars.background.body,
  padding: `${vars.spacing['7']} 0`,
  textAlign: 'center',
});

export const ctaHeading = style({
  fontSize: vars.typography.size['4xl'],
  color: vars.text.inverse,
  marginBottom: vars.spacing['3'],
});

globalStyle(`${ctaSection} p`, {
  fontSize: vars.typography.size.xl,
  marginBottom: vars.spacing['5'],
  maxWidth: '500px',
  marginLeft: 'auto',
  marginRight: 'auto',
  color: vars.text.inverse,
});

export const ctaSecondaryButton = style({
  color: vars.text.inverse,
  borderColor: vars.text.inverse,
  background: 'transparent',
});

export const centerAlign = style({
  textAlign: 'center',
});
