import { globalStyle, keyframes, style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

const float = keyframes({
  '0%, 100%': { transform: 'translateY(0px)' },
  '50%': { transform: 'translateY(-20px)' },
});

const pulse = keyframes({
  '0%, 100%': { transform: 'scale(1)' },
  '50%': { transform: 'scale(1.05)' },
});

const shimmer = keyframes({
  '0%': { backgroundPosition: '-200px 0' },
  '100%': { backgroundPosition: 'calc(200px + 100%) 0' },
});

const floatIcon = keyframes({
  '0%, 100%': { transform: 'translateY(0px)' },
  '50%': { transform: 'translateY(-20px)' },
});

export const heroContainer = style({
  // Rose hero: brandFixed.primaryHover (rose-700) to brandFixed.primaryDeep
  // (rose-900). White text passes AA (4.5:1) on both stops, and still does
  // under the 12% white featureCard overlay (5.36:1 at the lighter stop).
  background: `linear-gradient(135deg, ${vars.brandFixed.primaryHover} 0%, ${vars.brandFixed.primaryDeep} 100%)`,
  position: 'relative',
  overflow: 'hidden',
  padding: `${vars.spacing['7']} 0`,
  color: vars.onMedia.text,
  '::before': {
    content: '""',
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    // Dot pattern drawn with a radial-gradient so it can use the onMedia token
    // (an SVG data-URI cannot hold var()).
    background: `radial-gradient(circle, ${vars.onMedia.surfaceSubtle} 2px, transparent 2px)`,
    backgroundSize: '50px 50px',
    opacity: 0.6,
    animationName: float,
    animationDuration: vars.animations.duration.drift,
    animationTimingFunction: vars.animations.easing.easeInOut,
    animationIterationCount: 'infinite',
  },
  '@media': {
    [media.down('md')]: {
      padding: `${vars.spacing['6']} 0 ${vars.spacing['7']}`,
    },
  },
});

globalStyle(`${heroContainer}::before`, {
  '@media': {
    '(prefers-reduced-motion: reduce)': { animation: 'none' },
  },
});

export const heroContent = style({
  maxWidth: '1200px',
  margin: '0 auto',
  padding: `0 ${vars.spacing['5']}`,
  textAlign: 'center',
  position: 'relative',
  zIndex: vars.zIndex.docked,
  '@media': {
    [media.down('md')]: {
      padding: `0 ${vars.spacing['3']}`,
    },
  },
});

export const mainHeading = style({
  fontSize: vars.typography.size['6xl'],
  fontWeight: vars.typography.weight.bold,
  marginBottom: vars.spacing['4'],
  lineHeight: vars.typography.lineHeight.tight,
  background: `linear-gradient(45deg, ${vars.onMedia.text}, ${vars.onMedia.textMuted})`,
  WebkitBackgroundClip: 'text',
  WebkitTextFillColor: 'transparent',
  backgroundClip: 'text',
  '@media': {
    [media.down('md')]: {
      fontSize: vars.typography.size['4xl'],
      marginBottom: vars.spacing['3'],
    },
    [media.down('sm')]: {
      fontSize: vars.typography.size['3xl'],
    },
  },
});

export const subtitle = style({
  // Set here, not inherited: GlobalStyles colours every `p` slate.
  color: vars.onMedia.text,
  fontSize: vars.typography.size.xl,
  marginBottom: vars.spacing['6'],
  maxWidth: '600px',
  marginLeft: 'auto',
  marginRight: 'auto',
  lineHeight: vars.typography.lineHeight.relaxed,
  '@media': {
    [media.down('md')]: {
      fontSize: vars.typography.size.lg,
      marginBottom: vars.spacing['5'],
    },
  },
});

export const ctaContainer = style({
  display: 'flex',
  gap: vars.spacing['3'],
  justifyContent: 'center',
  alignItems: 'center',
  marginBottom: vars.spacing['6'],
  '@media': {
    [media.down('md')]: {
      flexDirection: 'column',
      gap: vars.spacing['2'],
    },
  },
});

export const primaryButton = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
  // ADS-1326: white button on the rose hero, so it stands out from the band.
  // brandFixed.primaryActive text on white measures ~8:1, clearing AA (4.5:1).
  background: vars.onMedia.text,
  color: vars.brandFixed.primaryActive,
  padding: `${vars.spacing['3']} ${vars.spacing['5']}`,
  borderRadius: vars.border.radius.pill,
  textDecoration: 'none',
  fontWeight: vars.typography.weight.semibold,
  fontSize: vars.typography.size.lg,
  boxShadow: vars.shadows.lg,
  transition: `transform ${vars.transitions.base}, box-shadow ${vars.transitions.base}`,
  position: 'relative',
  overflow: 'hidden',
  animationName: pulse,
  animationDuration: vars.animations.duration.loopSlow,
  animationTimingFunction: vars.animations.easing.easeInOut,
  animationIterationCount: 'infinite',
  '::before': {
    content: '""',
    position: 'absolute',
    top: 0,
    left: '-200px',
    width: '200px',
    height: '100%',
    background: `linear-gradient(90deg, transparent, ${vars.onMedia.surface}, transparent)`,
    animationName: shimmer,
    animationDuration: vars.animations.duration.loopSlow,
    animationIterationCount: 'infinite',
  },
  '@media': {
    '(hover: hover)': {
      ':hover': {
        transform: 'translateY(-3px)',
        background: vars.onMedia.textMuted,
        boxShadow: vars.shadows.xl,
        animationName: 'none',
      },
    },
    [media.down('md')]: {
      padding: `${vars.spacing['3']} ${vars.spacing['5']}`,
      fontSize: vars.typography.size.base,
      width: '100%',
      maxWidth: '280px',
      justifyContent: 'center',
    },
    '(prefers-reduced-motion: reduce)': { animation: 'none', transition: 'none' },
  },
});

globalStyle(`${primaryButton}::before`, {
  '@media': {
    '(prefers-reduced-motion: reduce)': { animation: 'none' },
  },
});

export const primaryButtonIcon = style({
  fontSize: vars.typography.size['2xl'],
  animationName: floatIcon,
  animationDuration: vars.animations.duration.loop,
  animationTimingFunction: vars.animations.easing.easeInOut,
  animationIterationCount: 'infinite',
  '@media': {
    '(prefers-reduced-motion: reduce)': { animation: 'none' },
  },
});

export const secondaryButton = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
  // ADS-1326: a translucent white overlay on the rose heroContainer gradient
  // lightens the stop under white text and risks failing 4.5:1 AA (axe-core's
  // smoke gate caught the equivalent on the old purple hero). The dark
  // scrimSubtle overlay darkens either gradient stop, so white text clears AA.
  background: vars.onMedia.scrimSubtle,
  backdropFilter: 'blur(10px)',
  color: vars.onMedia.text,
  padding: `${vars.spacing['3']} ${vars.spacing['5']}`,
  borderRadius: vars.border.radius.pill,
  textDecoration: 'none',
  fontWeight: vars.typography.weight.medium,
  fontSize: vars.typography.size.base,
  border: `${vars.border.width.thin} solid ${vars.onMedia.surface}`,
  transition: `background-color ${vars.transitions.base}, transform ${vars.transitions.base}`,
  '@media': {
    '(hover: hover)': {
      ':hover': {
        background: vars.onMedia.scrim,
        transform: 'translateY(-2px)',
      },
    },
    [media.down('md')]: {
      padding: `${vars.spacing['3']} ${vars.spacing['5']}`,
      width: '100%',
      maxWidth: '280px',
      justifyContent: 'center',
    },
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
});

export const featureCards = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
  gap: vars.spacing['5'],
  marginTop: vars.spacing['5'],
  '@media': {
    [media.down('md')]: {
      gridTemplateColumns: '1fr',
      gap: vars.spacing['4'],
    },
  },
});

export const featureCard = style({
  background: vars.onMedia.surfaceSubtle,
  backdropFilter: 'blur(10px)',
  border: `${vars.border.width.thin} solid ${vars.onMedia.surface}`,
  borderRadius: vars.border.radius.xl,
  padding: vars.spacing['5'],
  textAlign: 'center',
  transition: `transform ${vars.transitions.base}, box-shadow ${vars.transitions.base}`,
  '@media': {
    '(hover: hover)': {
      ':hover': {
        transform: 'translateY(-5px)',
        boxShadow: vars.shadows.xl,
      },
    },
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
});

globalStyle(`${featureCard} .icon`, {
  fontSize: vars.typography.size['5xl'],
  marginBottom: vars.spacing['3'],
  color: vars.colors.accentPaw,
  display: 'block',
});

globalStyle(`${featureCard} h2`, {
  color: vars.onMedia.text,
  fontSize: vars.typography.size.xl,
  fontWeight: vars.typography.weight.semibold,
  marginBottom: vars.spacing['2'],
});

globalStyle(`${featureCard} p`, {
  color: vars.onMedia.text,
  lineHeight: vars.typography.lineHeight.normal,
});

export const swipeBadge = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
  // ADS-1326: a translucent white overlay on the heroContainer gradient
  // measured ~1.9-2.9:1 against the gold text on the old purple hero —
  // axe-core's smoke gate caught it failing 4.5:1 AA badly. The dark
  // scrimSubtle overlay darkens either rose gradient stop enough for
  // brandFixed.accentGold text to clear 4.5:1 (7.7:1 or better).
  background: vars.onMedia.scrimSubtle,
  backdropFilter: 'blur(10px)',
  border: `${vars.border.width.thin} solid ${vars.onMedia.surface}`,
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  borderRadius: vars.border.radius.pill,
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.medium,
  marginBottom: vars.spacing['3'],
  color: vars.brandFixed.accentGold,
});

export const sparkle = style({
  animationName: floatIcon,
  animationDuration: vars.animations.duration.loop,
  animationTimingFunction: vars.animations.easing.easeInOut,
  animationIterationCount: 'infinite',
  '@media': {
    '(prefers-reduced-motion: reduce)': { animation: 'none' },
  },
});
