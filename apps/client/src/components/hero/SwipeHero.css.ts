import { globalStyle, keyframes, style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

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
  padding: '4rem 0 5rem',
  color: 'white',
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
    animationTimingFunction: 'ease-in-out',
    animationIterationCount: 'infinite',
  },
  '@media': {
    '(max-width: 768px)': {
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
  zIndex: 1,
  '@media': {
    '(max-width: 768px)': {
      padding: `0 ${vars.spacing['3']}`,
    },
  },
});

export const mainHeading = style({
  fontSize: '3.5rem',
  fontWeight: 800,
  marginBottom: vars.spacing['4'],
  lineHeight: 1.2,
  background: 'linear-gradient(45deg, #ffffff, #f8f9fa)',
  WebkitBackgroundClip: 'text',
  WebkitTextFillColor: 'transparent',
  backgroundClip: 'text',
  '@media': {
    '(max-width: 768px)': {
      fontSize: '2.5rem',
      marginBottom: vars.spacing['3'],
    },
    '(max-width: 480px)': {
      fontSize: '2rem',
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
  lineHeight: 1.6,
  '@media': {
    '(max-width: 768px)': {
      fontSize: '1.1rem',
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
    '(max-width: 768px)': {
      flexDirection: 'column',
      gap: '0.75rem',
    },
  },
});

export const primaryButton = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: '0.75rem',
  // ADS-1326: the original #ff4081 -> #ff6ec7 gradient measured ~2.5-3.3:1
  // against white text at either stop — axe-core's smoke gate caught it
  // failing 4.5:1 AA. This darker pink pair clears ~5.8-9.4:1 at both ends.
  background: 'linear-gradient(45deg, #c2185b, #880e4f)',
  color: 'white',
  padding: `${vars.spacing['3']} ${vars.spacing['5']}`,
  borderRadius: '50px',
  textDecoration: 'none',
  fontWeight: vars.typography.weight.semibold,
  fontSize: '1.1rem',
  boxShadow: '0 8px 30px rgba(255, 64, 129, 0.3)',
  transition: 'all 0.3s ease',
  position: 'relative',
  overflow: 'hidden',
  animationName: pulse,
  animationDuration: '3s',
  animationTimingFunction: 'ease-in-out',
  animationIterationCount: 'infinite',
  '::before': {
    content: '""',
    position: 'absolute',
    top: 0,
    left: '-200px',
    width: '200px',
    height: '100%',
    background: 'linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.2), transparent)',
    animationName: shimmer,
    animationDuration: '3s',
    animationIterationCount: 'infinite',
  },
  ':hover': {
    transform: 'translateY(-3px)',
    boxShadow: '0 12px 40px rgba(255, 64, 129, 0.4)',
    animationName: 'none',
  },
  '@media': {
    '(max-width: 768px)': {
      padding: '0.875rem 1.75rem',
      fontSize: vars.typography.size.base,
      width: '100%',
      maxWidth: '280px',
      justifyContent: 'center',
    },
    '(prefers-reduced-motion: reduce)': { animation: 'none' },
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
  animationDuration: '2s',
  animationTimingFunction: 'ease-in-out',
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
  background: 'rgba(0, 0, 0, 0.35)',
  backdropFilter: 'blur(10px)',
  color: 'white',
  padding: `${vars.spacing['3']} ${vars.spacing['5']}`,
  borderRadius: '50px',
  textDecoration: 'none',
  fontWeight: vars.typography.weight.medium,
  fontSize: vars.typography.size.base,
  border: '1px solid rgba(255, 255, 255, 0.2)',
  transition: 'all 0.3s ease',
  ':hover': {
    background: 'rgba(0, 0, 0, 0.45)',
    transform: 'translateY(-2px)',
  },
  '@media': {
    '(max-width: 768px)': {
      padding: '0.875rem 1.75rem',
      width: '100%',
      maxWidth: '280px',
      justifyContent: 'center',
    },
  },
});

export const featureCards = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
  gap: vars.spacing['5'],
  marginTop: vars.spacing['5'],
  '@media': {
    '(max-width: 768px)': {
      gridTemplateColumns: '1fr',
      gap: vars.spacing['4'],
    },
  },
});

export const featureCard = style({
  background: 'rgba(255, 255, 255, 0.1)',
  backdropFilter: 'blur(10px)',
  border: '1px solid rgba(255, 255, 255, 0.2)',
  borderRadius: '20px',
  padding: vars.spacing['5'],
  textAlign: 'center',
  transition: 'transform 0.3s ease, box-shadow 0.3s ease',
  ':hover': {
    transform: 'translateY(-5px)',
    boxShadow: '0 20px 40px rgba(0, 0, 0, 0.1)',
  },
});

globalStyle(`${featureCard} .icon`, {
  fontSize: vars.typography.size['5xl'],
  marginBottom: vars.spacing['3'],
  color: '#ff4081',
  display: 'block',
});

globalStyle(`${featureCard} h3`, {
  color: 'white',
  fontSize: vars.typography.size.xl,
  fontWeight: vars.typography.weight.semibold,
  marginBottom: '0.75rem',
});

globalStyle(`${featureCard} p`, {
  color: 'white',
  lineHeight: 1.5,
});

export const swipeBadge = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
  // ADS-1326: a rgba(255,255,255,0.2) overlay on the purple heroContainer
  // gradient measured ~1.9-2.9:1 against the gold (#ffd700) text — axe-core's
  // smoke gate caught it failing 4.5:1 AA badly. A dark overlay darkens
  // either gradient stop enough for gold text to clear 4.5:1 (~5.2-7.7:1).
  background: 'rgba(0, 0, 0, 0.35)',
  backdropFilter: 'blur(10px)',
  border: '1px solid rgba(255, 255, 255, 0.3)',
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  borderRadius: '50px',
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.medium,
  marginBottom: vars.spacing['3'],
  color: '#ffd700',
});

export const sparkle = style({
  animationName: floatIcon,
  animationDuration: '1.5s',
  animationTimingFunction: 'ease-in-out',
  animationIterationCount: 'infinite',
  '@media': {
    '(prefers-reduced-motion: reduce)': { animation: 'none' },
  },
});
