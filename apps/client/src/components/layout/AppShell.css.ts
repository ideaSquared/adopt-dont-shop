import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';
import { phoneLayout } from '../navigation/phone-layout';

export const shell = style({
  minHeight: ['100vh', '100dvh'],
  display: 'flex',
  flexDirection: 'column',
});

// Sticky lives on the header, not on AppNavbar inside it: a sticky element only
// sticks within its parent, and the header is exactly the navbar's height.
export const header = style({
  position: 'sticky',
  top: 0,
  zIndex: vars.zIndex.sticky,
});

export const main = style({
  flex: '1',
});

// The BottomTabBar is position:fixed and renders on mobile for both anonymous
// (Discover/Search) and authenticated visitors. Reserve space at the bottom of
// the shell so the fixed bar never covers the footer or the end of page content.
export const shellWithBottomNav = style({
  '@media': {
    [phoneLayout]: {
      paddingBottom: `calc(${vars.size.bottomNav} + env(safe-area-inset-bottom, 0px))`,
    },
  },
});
