import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';
import { SIDEBAR_MOBILE_MAX_WIDTH } from '@adopt-dont-shop/lib.components';

// Must match NavSidebar's drawer breakpoint. If this is narrower, there is a
// band where the sidebar is off-canvas but the hamburger is still hidden —
// leaving no way to reach the navigation at all.
const MOBILE = `(max-width: ${SIDEBAR_MOBILE_MAX_WIDTH})`;

// Slim top bar with the hamburger trigger. Only visible on mobile; the
// NavSidebar drawer itself carries the branding/footer on desktop.
export const mobileBar = style({
  display: 'none',
  '@media': {
    [MOBILE]: {
      display: 'flex',
      alignItems: 'center',
      gap: vars.spacing['2'],
      // Clear the notch / status bar in the installed (standalone) app.
      padding: `calc(${vars.spacing['2']} + env(safe-area-inset-top, 0px)) calc(${vars.spacing['3']} + env(safe-area-inset-right, 0px)) ${vars.spacing['2']} calc(${vars.spacing['3']} + env(safe-area-inset-left, 0px))`,
      position: 'sticky',
      top: 0,
      zIndex: vars.zIndex.sticky,
      background: vars.gray['900'],
      color: vars.gray['100'],
    },
  },
});

export const mobileMenuButton = style({
  // The Button's own padding left ~10px for the icon inside the 44px box.
  padding: 0,
  width: vars.size.touchTarget,
  height: vars.size.touchTarget,
  color: vars.gray['100'],
  ':hover': {
    background: vars.gray['800'],
  },
});

// Footer content supplied to NavSidebar's `footer` slot: the signed-in user's
// avatar/name/role and the Sign Out button. NavSidebar styles the footer
// container; these style the app-specific content inside it.
export const userInfo = style({
  display: 'flex',
  alignItems: 'center',
  marginBottom: vars.spacing['3'],
});

export const userAvatar = style({
  marginRight: vars.spacing['3'],
});

export const userDetails = style({
  display: 'flex',
  flexDirection: 'column',
  flex: 1,
});

export const userName = style({
  fontWeight: vars.typography.weight.semibold,
  fontSize: vars.typography.size.sm,
});

export const userRole = style({
  fontSize: vars.typography.size.xs,
  opacity: 0.8,
});

export const logoutButton = style({
  color: vars.gray['100'],
  borderColor: vars.gray['600'],
  ':hover': {
    background: vars.gray['700'],
  },
});
