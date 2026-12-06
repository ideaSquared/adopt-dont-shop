import { globalStyle, keyframes, style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

/**
 * Layers inside a swipe card. The card root is its own stacking context
 * (`isolation: isolate`), so these values only order siblings within one card
 * and never compete with the app-wide `vars.zIndex` scale. Low to high:
 * scrim under the text, text over the scrim, tap zones over the text, chrome
 * (dots, badges, info button) over the tap zones, drag stamps on top.
 */
const CARD_LAYER = {
  scrim: 1,
  content: 2,
  tapZone: 4,
  chrome: 5,
  stamp: 6,
} as const;

export const spinAnimation = keyframes({
  from: { transform: 'rotate(0deg)' },
  to: { transform: 'rotate(360deg)' },
});

export const cardContainer = recipe({
  base: {
    position: 'absolute',
    width: '100%',
    maxWidth: '380px',
    height: '620px',
    background: vars.background.surface,
    borderRadius: vars.border.radius['2xl'],
    boxShadow: vars.shadows.xl,
    userSelect: 'none',
    overflow: 'hidden',
    isolation: 'isolate',
    willChange: 'transform',
    touchAction: 'none',
    '@media': {
      [media.down('md')]: {
        maxWidth: 'min(92vw, 420px)',
        // Fill the stack, which is sized to the space above the action buttons.
        height: '100%',
      },
    },
  },
  variants: {
    isTop: {
      true: { cursor: 'grab' },
      false: { cursor: 'default', pointerEvents: 'none' },
    },
    disabled: {
      true: { cursor: 'default' },
      false: {},
    },
  },
  defaultVariants: { isTop: false, disabled: false },
});

export const imageContainer = style({
  position: 'relative',
  width: '100%',
  height: '100%',
  overflow: 'hidden',
  background: vars.gray['900'], // fixed dark backdrop behind the photo, not theme-flipped
});

globalStyle(`${imageContainer} img`, {
  width: '100%',
  height: '100%',
  objectFit: 'cover',
  display: 'block',
});

export const placeholderImage = style({
  width: '100%',
  height: '100%',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  position: 'relative',
  color: vars.onMedia.text,
  textAlign: 'center',
});

globalStyle(`${placeholderImage} .placeholder-icon`, {
  fontSize: vars.typography.size['7xl'],
  marginBottom: vars.spacing['3'],
  opacity: 0.9,
});

export const placeholderIconSpin = style({
  fontSize: vars.typography.size['7xl'],
  marginBottom: vars.spacing['3'],
  animationName: spinAnimation,
  animationDuration: vars.animations.duration.loop,
  animationTimingFunction: vars.animations.easing.linear,
  animationIterationCount: 'infinite',
  '@media': {
    '(prefers-reduced-motion: reduce)': { animation: 'none' },
  },
});

export const placeholderText = style({
  fontSize: vars.typography.size['2xl'],
  fontWeight: vars.typography.weight.bold,
  marginBottom: vars.spacing['2'],
  textShadow: `0 2px 4px ${vars.background.overlay}`,
});

export const placeholderSubtext = style({
  fontSize: vars.typography.size.base,
  opacity: 0.9,
  textShadow: `0 1px 2px ${vars.background.overlay}`,
});

/* Tap-zones for cycling images (left/right halves of upper card) */
export const tapZone = recipe({
  base: {
    position: 'absolute',
    top: 0,
    bottom: '35%',
    width: '40%',
    zIndex: CARD_LAYER.tapZone,
    background: 'transparent',
    border: 'none',
    cursor: 'pointer',
    outline: 'none',
  },
  variants: {
    side: {
      left: { left: 0 },
      right: { right: 0 },
    },
  },
});

/* Image dots indicator */
export const imageDots = style({
  position: 'absolute',
  top: vars.spacing['2'],
  left: vars.spacing['2'],
  right: vars.spacing['2'],
  display: 'flex',
  gap: vars.spacing['1'],
  zIndex: CARD_LAYER.chrome,
  pointerEvents: 'none',
});

export const imageDot = recipe({
  base: {
    flex: 1,
    height: '3px',
    borderRadius: vars.border.radius.sm,
    background: vars.onMedia.surface,
    transition: `background-color ${vars.transitions.fast}`,
    '@media': {
      '(prefers-reduced-motion: reduce)': { transition: 'none' },
    },
  },
  variants: {
    active: {
      true: { background: vars.onMedia.textMuted },
      false: {},
    },
  },
});

/* Gradient overlay that fades image to dark at the bottom so text is readable */
export const gradientScrim = style({
  position: 'absolute',
  inset: 0,
  background: `linear-gradient(180deg, transparent 0%, transparent 45%, ${vars.onMedia.scrimSubtle} 65%, ${vars.onMedia.scrimStrong} 100%)`,
  pointerEvents: 'none',
  zIndex: CARD_LAYER.scrim,
});

/* Corner stamps shown while dragging */
export const stamp = recipe({
  base: {
    position: 'absolute',
    top: vars.spacing['5'],
    padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
    border: `${vars.border.width.thick} solid`,
    borderRadius: vars.border.radius.base,
    fontSize: vars.typography.size['3xl'],
    fontWeight: vars.typography.weight.bold,
    letterSpacing: vars.typography.letterSpacing.widest,
    textTransform: 'uppercase',
    pointerEvents: 'none',
    zIndex: CARD_LAYER.stamp,
    fontFamily: vars.typography.family.sans,
  },
  variants: {
    variant: {
      like: {
        right: vars.spacing['4'],
        color: vars.colors.success,
        borderColor: vars.colors.success,
        transform: 'rotate(15deg)',
      },
      pass: {
        left: vars.spacing['4'],
        color: vars.colors.danger,
        borderColor: vars.colors.danger,
        transform: 'rotate(-15deg)',
      },
      super_like: {
        top: '40%',
        left: '50%',
        color: vars.colors.accentSky,
        borderColor: vars.colors.accentSky,
        transform: 'translateX(-50%) rotate(-8deg)',
      },
      info: {
        bottom: '40%',
        left: '50%',
        transform: 'translateX(-50%)',
        color: vars.colors.warning,
        borderColor: vars.colors.warning,
      },
    },
  },
});

/* Top badges (sponsored, compatibility) */
export const topBadges = style({
  position: 'absolute',
  top: vars.spacing['4'],
  right: vars.spacing['2'],
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
  alignItems: 'flex-end',
  maxWidth: `calc(100% - ${vars.spacing['4']})`,
  zIndex: CARD_LAYER.chrome,
  pointerEvents: 'none',
});

export const topBadge = recipe({
  base: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: vars.spacing['1'],
    padding: `${vars.spacing['1']} ${vars.spacing['2']}`,
    borderRadius: vars.border.radius.pill,
    fontSize: vars.typography.size.xs,
    fontWeight: vars.typography.weight.bold,
    backdropFilter: 'blur(8px)',
    boxShadow: vars.shadows.sm,
  },
  variants: {
    variant: {
      sponsored: {
        background: vars.background.surface,
        color: vars.text.primary,
      },
      match: {
        background: vars.colors.successActive,
        color: vars.onMedia.text,
      },
      pawfect: {
        background: `linear-gradient(135deg, ${vars.colors.warningActive} 0%, ${vars.colors.warningHover} 100%)`,
        color: vars.onMedia.text,
        boxShadow: vars.shadows.lg,
        textShadow: `0 1px 2px ${vars.background.overlay}`,
      },
      locked: {
        background: vars.colors.gradientPrimary,
        color: vars.onMedia.text,
        border: 'none',
        cursor: 'pointer',
        pointerEvents: 'auto',
        boxShadow: vars.shadows.lg,
        textShadow: `0 1px 2px ${vars.background.overlay}`,
        font: 'inherit',
        fontWeight: vars.typography.weight.bold,
        fontSize: vars.typography.size.xs,
        transition: `transform ${vars.transitions.fast}, box-shadow ${vars.transitions.fast}`,
        ':focus-visible': {
          outline: `${vars.border.width.base} solid ${vars.onMedia.text}`,
          outlineOffset: vars.border.focusOffset,
        },
        '@media': {
          '(hover: hover)': {
            ':hover': {
              transform: 'translateY(-1px)',
              boxShadow: vars.shadows.xl,
            },
          },
          '(prefers-reduced-motion: reduce)': { transition: 'none' },
        },
      },
    },
  },
});

/* Bottom info layered over image */
export const cardContent = style({
  position: 'absolute',
  left: 0,
  right: 0,
  bottom: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
  padding: vars.spacing['4'],
  color: vars.onMedia.text,
  zIndex: CARD_LAYER.content,
  pointerEvents: 'none',
});

export const nameRow = style({
  display: 'flex',
  alignItems: 'baseline',
  gap: vars.spacing['2'],
  flexWrap: 'wrap',
});

export const petName = style({
  fontSize: vars.typography.size['3xl'],
  fontWeight: vars.typography.weight.bold,
  margin: 0,
  color: vars.onMedia.text,
  letterSpacing: vars.typography.letterSpacing.tight,
  textShadow: `0 2px 8px ${vars.background.overlay}`,
  lineHeight: vars.typography.lineHeight.tight,
});

export const petAge = style({
  fontSize: vars.typography.size.xl,
  fontWeight: vars.typography.weight.medium,
  color: vars.onMedia.textMuted,
  textShadow: `0 2px 8px ${vars.background.overlay}`,
});

export const metaRow = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: `${vars.spacing['2']} ${vars.spacing['3']}`,
  fontSize: vars.typography.size.sm,
  color: vars.onMedia.textMuted,
  textShadow: `0 1px 4px ${vars.background.overlay}`,
});

export const metaItem = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.spacing['1'],
});

export const metaDot = style({
  width: '3px',
  height: '3px',
  borderRadius: vars.border.radius.pill,
  background: vars.onMedia.textMuted,
});

export const description = style({
  fontSize: vars.typography.size.sm,
  lineHeight: vars.typography.lineHeight.snug,
  color: vars.onMedia.textMuted,
  textShadow: `0 1px 4px ${vars.background.overlay}`,
  display: '-webkit-box',
  WebkitLineClamp: 2,
  WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
});

/* Info button (chevron) to expand details */
export const infoButton = style({
  position: 'absolute',
  right: vars.spacing['3'],
  bottom: vars.spacing['4'],
  width: vars.size.touchTarget,
  height: vars.size.touchTarget,
  borderRadius: vars.border.radius.pill,
  background: vars.onMedia.surface,
  border: `${vars.border.width.thin} solid ${vars.onMedia.surface}`,
  color: vars.onMedia.text,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  cursor: 'pointer',
  backdropFilter: 'blur(8px)',
  fontSize: vars.typography.size.xl,
  pointerEvents: 'auto',
  zIndex: CARD_LAYER.chrome,
  transition: `background-color ${vars.transitions.fast}, transform ${vars.transitions.fast}`,
  '@media': {
    '(hover: hover)': {
      ':hover': {
        background: vars.onMedia.surface,
        transform: 'translateY(-2px)',
      },
    },
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
});

/* Login prompt overlay */
export const loginPromptOverlay = recipe({
  base: {
    position: 'absolute',
    inset: 0,
    background: vars.background.overlay,
    backdropFilter: 'blur(10px)',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: vars.zIndex.docked,
    borderRadius: vars.border.radius['2xl'],
    textAlign: 'center',
    padding: vars.spacing['5'],
  },
  variants: {
    show: {
      true: { display: 'flex' },
      false: { display: 'none' },
    },
  },
  defaultVariants: { show: false },
});

export const promptIcon = style({
  fontSize: vars.typography.size['5xl'],
  marginBottom: vars.spacing['3'],
});

export const promptTitle = style({
  color: vars.onMedia.text,
  fontSize: vars.typography.size.xl,
  marginBottom: vars.spacing['2'],
  fontWeight: vars.typography.weight.bold,
});

export const promptText = style({
  color: vars.onMedia.textMuted,
  fontSize: vars.typography.size.sm,
  lineHeight: vars.typography.lineHeight.normal,
  marginBottom: vars.spacing['4'],
  maxWidth: '280px',
});

export const promptButton = style({
  background: `linear-gradient(135deg, ${vars.colors.secondaryHover}, ${vars.colors.secondaryActive})`,
  color: vars.onMedia.text,
  border: 'none',
  padding: `${vars.spacing['3']} ${vars.spacing['5']}`,
  borderRadius: vars.border.radius.pill,
  fontWeight: vars.typography.weight.bold,
  fontSize: vars.typography.size.base,
  cursor: 'pointer',
  transition: `transform ${vars.transitions.fast}, box-shadow ${vars.transitions.fast}`,
  boxShadow: vars.shadows.lg,
  '@media': {
    '(hover: hover)': {
      ':hover': {
        transform: 'translateY(-2px)',
        boxShadow: vars.shadows.xl,
      },
    },
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
});

// ADS-632: activity label (views/waiting/social-proof) sits in the
// top-badges stack so it never competes with the match badge for
// screen position — the existing flex column there lays them out.
export const activityLabel = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.spacing['1'],
  padding: `${vars.spacing['1']} ${vars.spacing['2']}`,
  background: vars.background.overlay,
  color: vars.onMedia.text,
  borderRadius: vars.border.radius.pill,
  fontSize: vars.typography.size.xs,
  fontWeight: vars.typography.weight.semibold,
  backdropFilter: 'blur(8px)',
  maxWidth: '100%',
  minWidth: 0,
  overflowWrap: 'anywhere',
});

export const capitalize = style({
  textTransform: 'capitalize',
});
