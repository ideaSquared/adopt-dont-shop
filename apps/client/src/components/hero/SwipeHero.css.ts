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
  // The original #667eea start stop measured 3.7:1 against white text, below
  // AA (4.5:1) for the subtitle and feature cards. #4a5acf keeps the hue and
  // measures 5.8:1 (4.7:1 under the featureCard overlay).
  background: 'linear-gradient(135deg, #4a5acf 0%, #764ba2 100%)',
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
    background:
      'url(\'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="20" cy="20" r="2" fill="rgba(255,255,255,0.1)"/><circle cx="80" cy="40" r="1.5" fill="rgba(255,255,255,0.1)"/><circle cx="40" cy="80" r="1" fill="rgba(255,255,255,0.1)"/><circle cx="90" cy="10" r="1" fill="rgba(255,255,255,0.1)"/><circle cx="10" cy="90" r="2.5" fill="rgba(255,255,255,0.1)"/><circle cx="60" cy="30" r="1.2" fill="rgba(255,255,255,0.1)"/></svg>\')',
    opacity: 0.6,
    animationName: float,
    animationDuration: '20s',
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
  background: 'linear-gradient(45deg, #ffffff, #f8f9fa)',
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
  color: 'white',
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
  // ADS-1326: the original #ff4081 -> #ff6ec7 gradient measured ~2.5-3.3:1
  // against white text at either stop — axe-core's smoke gate caught it
  // failing 4.5:1 AA. This darker pink pair clears ~5.8-9.4:1 at both ends.
  background: 'linear-gradient(45deg, #c2185b, #880e4f)',
  color: vars.onMedia.text,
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
  ':hover': {
    transform: 'translateY(-3px)',
    boxShadow: vars.shadows.xl,
    animationName: 'none',
  },
  '@media': {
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
  // ADS-1326: a rgba(255,255,255,0.15) overlay on the purple heroContainer
  // gradient measured ~2.9-4.5:1 against white text depending on gradient
  // position — axe-core's smoke gate caught it failing 4.5:1 AA. A dark
  // overlay instead reliably darkens either gradient stop enough for white
  // text to clear 4.5:1 (~7.3-10.7:1 measured).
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
  ':hover': {
    background: vars.onMedia.scrim,
    transform: 'translateY(-2px)',
  },
  '@media': {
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
  ':hover': {
    transform: 'translateY(-5px)',
    boxShadow: vars.shadows.xl,
  },
  '@media': {
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
});

globalStyle(`${featureCard} .icon`, {
  fontSize: vars.typography.size['5xl'],
  marginBottom: vars.spacing['3'],
  color: vars.colors.accentPaw,
  display: 'block',
});

globalStyle(`${featureCard} h3`, {
  color: 'white',
  fontSize: vars.typography.size.xl,
  fontWeight: vars.typography.weight.semibold,
  marginBottom: vars.spacing['2'],
});

globalStyle(`${featureCard} p`, {
  color: 'white',
  lineHeight: vars.typography.lineHeight.normal,
});

export const swipeBadge = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
  // ADS-1326: a rgba(255,255,255,0.2) overlay on the purple heroContainer
  // gradient measured ~1.9-2.9:1 against the gold (#ffd700) text — axe-core's
  // smoke gate caught it failing 4.5:1 AA badly. A dark overlay darkens
  // either gradient stop enough for gold text to clear 4.5:1 (~5.2-7.7:1).
  background: vars.onMedia.scrimSubtle,
  backdropFilter: 'blur(10px)',
  border: `${vars.border.width.thin} solid ${vars.onMedia.surface}`,
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  borderRadius: vars.border.radius.pill,
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.medium,
  marginBottom: vars.spacing['3'],
  color: '#ffd700',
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
