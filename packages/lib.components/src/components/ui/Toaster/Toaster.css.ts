import { keyframes, style, styleVariants } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';

import { media } from '../../../styles/breakpoints';
import { vars } from '../../../styles/theme.css';

// Compiled to a static .css file at build time, so the toasts are styled under a
// CSP without 'unsafe-inline' in style-src: no inline style attributes, no
// runtime <style> injection.

const enter = keyframes({
  from: { opacity: 0, transform: `translateY(calc(-1 * ${vars.spacing['2']}))` },
  to: { opacity: 1, transform: 'none' },
});

const enterUp = keyframes({
  from: { opacity: 0, transform: `translateY(${vars.spacing['2']})` },
  to: { opacity: 1, transform: 'none' },
});

// Offsets add the device safe-area inset so toasts clear a notch or the home indicator.
const inset = (side: 'top' | 'right' | 'bottom' | 'left'): string =>
  `calc(${vars.spacing['3']} + env(safe-area-inset-${side}, 0px))`;

const viewportBase = style({
  position: 'fixed',
  zIndex: vars.zIndex.toast,
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
  width: `min(24rem, calc(100vw - 2 * ${vars.spacing['3']}))`,
  // Let clicks through the empty parts of the stack; toasts opt back in.
  pointerEvents: 'none',
  '@media': {
    // On phones (narrow, or a landscape phone) every position becomes a full-width stack at the bottom, above
    // the safe area plus --toaster-bottom-offset (the `mobileBottomOffset` prop,
    // for a bottom tab bar). Emitted after the position variants, so it wins.
    // While a full-screen Modal with a pinned footer is open, Modal publishes the
    // footer's height as --modal-pinned-footer-height so toasts clear it; that
    // height already includes the footer's own safe-area padding, hence max().
    [media.phone]: {
      top: 'auto',
      left: inset('left'),
      right: inset('right'),
      bottom: `calc(${vars.spacing['3']} + max(env(safe-area-inset-bottom, 0px), var(--modal-pinned-footer-height, 0px)) + var(--toaster-bottom-offset, 0px))`,
      width: 'auto',
      transform: 'none',
    },
  },
});

export const viewport = styleVariants({
  'top-left': [viewportBase, { top: inset('top'), left: inset('left') }],
  'top-center': [viewportBase, { top: inset('top'), left: '50%', transform: 'translateX(-50%)' }],
  'top-right': [viewportBase, { top: inset('top'), right: inset('right') }],
  'bottom-left': [viewportBase, { bottom: inset('bottom'), left: inset('left') }],
  'bottom-center': [
    viewportBase,
    { bottom: inset('bottom'), left: '50%', transform: 'translateX(-50%)' },
  ],
  'bottom-right': [viewportBase, { bottom: inset('bottom'), right: inset('right') }],
});

export const region = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

// Each tone pairs <tone>TextEmphasis on <tone>BgSubtle (AA on every theme, see
// Toaster.styles.test.ts); the action button flips the pair.
const tones = {
  success: {
    text: vars.colors.successTextEmphasis,
    surface: vars.colors.successBgSubtle,
    border: vars.colors.success,
  },
  error: {
    text: vars.colors.dangerTextEmphasis,
    surface: vars.colors.dangerBgSubtle,
    border: vars.colors.danger,
  },
  warning: {
    text: vars.colors.warningTextEmphasis,
    surface: vars.colors.warningBgSubtle,
    border: vars.colors.warning,
  },
  info: {
    text: vars.colors.infoTextEmphasis,
    surface: vars.colors.infoBgSubtle,
    border: vars.colors.info,
  },
};

export const toast = recipe({
  base: {
    pointerEvents: 'auto',
    display: 'flex',
    alignItems: 'center',
    gap: vars.spacing['2'],
    padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
    borderRadius: vars.border.radius.lg,
    borderWidth: vars.border.width.thin,
    borderStyle: 'solid',
    borderLeftWidth: vars.border.width.thick,
    boxShadow: vars.shadows.lg,
    fontFamily: vars.typography.family.sans,
    fontSize: vars.typography.size.sm,
    lineHeight: vars.typography.lineHeight.normal,
    animation: `${enter} ${vars.animations.duration.normal} ${vars.animations.easing.easeOut}`,
    '@media': {
      [media.phone]: {
        animation: `${enterUp} ${vars.animations.duration.normal} ${vars.animations.easing.easeOut}`,
      },
      '(prefers-reduced-motion: reduce)': { animation: 'none' },
    },
  },
  variants: {
    type: {
      success: {
        color: tones.success.text,
        backgroundColor: tones.success.surface,
        borderColor: tones.success.border,
      },
      error: {
        color: tones.error.text,
        backgroundColor: tones.error.surface,
        borderColor: tones.error.border,
      },
      warning: {
        color: tones.warning.text,
        backgroundColor: tones.warning.surface,
        borderColor: tones.warning.border,
      },
      info: {
        color: tones.info.text,
        backgroundColor: tones.info.surface,
        borderColor: tones.info.border,
      },
    },
  },
  defaultVariants: { type: 'info' },
});

export const message = style({
  flex: '1',
  margin: 0,
  overflowWrap: 'anywhere',
});

const focusRing = {
  outline: `${vars.border.width.base} solid currentColor`,
  outlineOffset: vars.border.width.base,
};

const buttonBase = style({
  flexShrink: 0,
  cursor: 'pointer',
  fontFamily: 'inherit',
  fontSize: vars.typography.size.sm,
  borderRadius: vars.border.radius.base,
  transition: `opacity ${vars.transitions.fast}`,
  selectors: {
    '&:focus-visible': focusRing,
  },
  '@media': {
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
});

export const actionButton = styleVariants(tones, tone => [
  buttonBase,
  {
    padding: `${vars.spacing['1']} ${vars.spacing['3']}`,
    fontWeight: vars.typography.weight.semibold,
    border: 'none',
    color: tone.surface,
    backgroundColor: tone.text,
    selectors: { '&:hover': { opacity: 0.9 } },
  },
]);

export const closeButton = style([
  buttonBase,
  {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: vars.spacing['5'],
    height: vars.spacing['5'],
    padding: 0,
    border: 'none',
    background: 'none',
    color: 'inherit',
    fontSize: vars.typography.size.lg,
    lineHeight: vars.typography.lineHeight.none,
    selectors: { '&:hover': { opacity: 0.75 } },
    '@media': {
      [media.down('md')]: {
        width: vars.size.touchTarget,
        height: vars.size.touchTarget,
      },
    },
  },
]);
