import { globalStyle, style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';
import { SIDEBAR_MOBILE_MAX_WIDTH } from '@adopt-dont-shop/lib.components';

// Must match NavSidebar's drawer breakpoint — see Navigation.css.ts.
const MOBILE = `(max-width: ${SIDEBAR_MOBILE_MAX_WIDTH})`;

export const appLayout = style({
  display: 'flex',
  // 100vh is taller than the visible area on phones (browser bars); dvh tracks it.
  minHeight: ['100vh', '100dvh'],
  background: vars.background.body,
  '@media': {
    // On mobile the sidebar is an off-canvas drawer, so the shell stacks
    // vertically: the mobile bar sits on top of the main column.
    [MOBILE]: {
      flexDirection: 'column',
    },
  },
});

export const mainColumn = style({
  flex: 1,
  display: 'flex',
  flexDirection: 'column',
  minHeight: ['100vh', '100dvh'],
});

export const mainContent = style({
  flex: 1,
  overflow: 'auto',
  padding: vars.spacing['5'],
  '@media': {
    [MOBILE]: {
      padding: vars.spacing['3'],
    },
  },
});

// ADS-497 (slice 5b): minimal footer strip carrying the "Manage cookies"
// link. Rescue has no public legal-link footer today; this is the
// smallest surface that keeps the cookies-policy promise of an on-page
// withdrawal control.
export const layoutFooter = style({
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  padding: `${vars.spacing['2']} ${vars.spacing['5']}`,
  paddingBottom: `calc(${vars.spacing['2']} + env(safe-area-inset-bottom, 0px))`,
  display: 'flex',
  justifyContent: 'flex-end',
  gap: vars.spacing['3'],
  background: vars.background.surface,
});

// Footer links are about 21px tall by default; give them a full touch target.
globalStyle(`${layoutFooter} a, ${layoutFooter} button`, {
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: vars.size.touchTarget,
});
