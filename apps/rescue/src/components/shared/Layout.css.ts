import { globalStyle, style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

// Must match NavSidebar's drawer breakpoint — see Navigation.css.ts.
const MOBILE = media.down('lg');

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
  // Lets wide content (a long tab strip, a table) scroll in its own box, not widen the page.
  minWidth: 0,
  display: 'flex',
  flexDirection: 'column',
  minHeight: ['100vh', '100dvh'],
});

export const mainContent = style({
  flex: 1,
  overflow: 'auto',
  // In landscape the notch sits at the left or right edge, so the content clears it too.
  padding: `${vars.spacing['5']} calc(${vars.spacing['5']} + env(safe-area-inset-right, 0px)) ${vars.spacing['5']} calc(${vars.spacing['5']} + env(safe-area-inset-left, 0px))`,
  '@media': {
    [MOBILE]: {
      padding: `${vars.spacing['3']} calc(${vars.spacing['3']} + env(safe-area-inset-right, 0px)) ${vars.spacing['3']} calc(${vars.spacing['3']} + env(safe-area-inset-left, 0px))`,
    },
  },
});

// ADS-497 (slice 5b): minimal footer strip carrying the "Manage cookies"
// link. Rescue has no public legal-link footer today; this is the
// smallest surface that keeps the cookies-policy promise of an on-page
// withdrawal control.
export const layoutFooter = style({
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  padding: `${vars.spacing['2']} calc(${vars.spacing['5']} + env(safe-area-inset-right, 0px)) calc(${vars.spacing['2']} + env(safe-area-inset-bottom, 0px)) calc(${vars.spacing['5']} + env(safe-area-inset-left, 0px))`,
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
