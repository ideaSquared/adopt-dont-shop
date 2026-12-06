import { globalStyle, style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { vars } from '@adopt-dont-shop/lib.components/theme';
import { phoneLayout } from './phone-layout';

export const navbarContainer = style({
  background: vars.colors.gradientPrimary,
  boxShadow: vars.shadows.base,
  // Standalone (installed) app: the page is drawn under the notch, so the bar starts below it.
  paddingTop: 'env(safe-area-inset-top, 0px)',
  // In landscape the notch is at the side: the bar's colour still runs edge to edge, its content does not.
  paddingLeft: 'env(safe-area-inset-left, 0px)',
  paddingRight: 'env(safe-area-inset-right, 0px)',
});

export const navContent = style({
  maxWidth: '1200px',
  margin: '0 auto',
  padding: `0 ${vars.spacing['3']}`,
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['3'],
  height: '64px',
  '@media': {
    [phoneLayout]: {
      height: vars.size.topNav,
      padding: `0 ${vars.spacing['2']}`,
      gap: vars.spacing['2'],
    },
  },
});

export const logo = style({
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: vars.size.touchTarget,
  gap: vars.spacing['2'],
  fontSize: vars.typography.size.lg,
  fontWeight: vars.typography.weight.bold,
  color: vars.onMedia.text,
  textDecoration: 'none',
  whiteSpace: 'nowrap',
  // The logo gives way before the right slot does: when the wordmark renders
  // wider than expected (web font failed or still loading) it truncates
  // instead of pushing the icons and avatar past the viewport edge.
  minWidth: 0,
  flexShrink: 1,
  overflow: 'hidden',
  ':focus-visible': {
    outline: `${vars.border.width.base} solid ${vars.onMedia.textMuted}`,
    outlineOffset: vars.border.focusOffset,
    borderRadius: vars.border.radius.sm,
  },
});

globalStyle(`${logo} > span`, {
  minWidth: 0,
});

globalStyle(`${logo} [data-wordmark]`, {
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  '@media': {
    // Below the narrowest common phone width the wordmark would be cut ("AdoptDontSh…"),
    // so show the logo mark alone; the link keeps its accessible name.
    '(max-width: 380px)': {
      display: 'none',
    },
  },
});

export const primaryLinks = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.spacing['1'],
  '@media': {
    [phoneLayout]: {
      display: 'none',
    },
  },
});

export const rightSlot = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.spacing['1'],
  marginLeft: 'auto',
  flexShrink: 0,
});

export const iconLinkAnchorBase = style({
  position: 'relative',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: vars.size.touchTarget,
  height: vars.size.touchTarget,
  borderRadius: vars.border.radius.base,
  color: vars.onMedia.text,
  textDecoration: 'none',
  transition: `background ${vars.transitions.fast}`,
  ':focus-visible': {
    outline: `${vars.border.width.base} solid ${vars.onMedia.textMuted}`,
    outlineOffset: vars.border.focusOffset,
  },
  '@media': {
    '(hover: hover)': {
      ':hover': {
        background: vars.onMedia.surfaceSubtle,
      },
    },
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
});

globalStyle(`${iconLinkAnchorBase} svg`, {
  fontSize: vars.typography.size.xl,
});

export const iconLinkAnchor = recipe({
  base: [iconLinkAnchorBase],
  variants: {
    active: {
      true: {
        background: vars.onMedia.surface,
      },
      false: {
        background: 'transparent',
      },
    },
  },
  defaultVariants: { active: false },
});

export const badgeOverlay = style({
  position: 'absolute',
  top: '-2px',
  right: '-2px',
  pointerEvents: 'none',
});

globalStyle(`${badgeOverlay} span[role='status']`, {
  minWidth: '18px',
  minHeight: '18px',
  padding: `0 ${vars.spacing['1']}`,
  fontSize: vars.typography.size.xs,
  fontWeight: vars.typography.weight.bold,
  lineHeight: vars.typography.lineHeight.none,
  letterSpacing: vars.typography.letterSpacing.wide,
  // The navbar gradient is the same rose in every theme (its icons are a fixed
  // white), so the badge uses fixed colours too: dark red on white is 7:1+ and
  // stands out from the bar, where the theme-aware inverse text was dark-on-red
  // in dark mode.
  background: vars.onMedia.text,
  color: vars.brandFixed.primaryActive,
  border: `${vars.border.width.base} solid ${vars.brandFixed.primaryHover}`,
  boxShadow: vars.shadows.sm,
});

// On phones the account menu lives in the bottom tab bar, so the navbar copy is hidden there.
export const desktopAccountMenu = style({
  '@media': {
    [phoneLayout]: {
      display: 'none',
    },
  },
});
