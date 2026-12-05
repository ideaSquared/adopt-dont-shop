import { style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const layoutContainer = style({
  display: 'flex',
  // `vh` is the fallback for browsers without `dvh`; `dvh` tracks the mobile toolbar.
  minHeight: ['100vh', '100dvh'],
  background: vars.background.body,
});

// The sidebar is a sticky, in-flow flex item, so it reserves its own width
// and the main column simply takes the remaining space. Do NOT reintroduce a
// margin-left keyed off the collapsed state — that double-counts the sidebar
// and leaves a dead gap beside the content.
export const mainColumn = style({
  flex: 1,
  display: 'flex',
  flexDirection: 'column',
  // `vh` is the fallback for browsers without `dvh`; `dvh` tracks the mobile toolbar.
  minHeight: ['100vh', '100dvh'],
  // Constrain the main column so wide children (tables, charts) scroll
  // within their own containers rather than overflowing the viewport.
  minWidth: 0,
});

export const contentWrapper = style({
  flex: 1,
  width: '100%',
  padding: vars.spacing['5'],
  maxWidth: '1920px',
  margin: '0 auto',
  '@media': {
    [media.down('md')]: {
      padding: vars.spacing['3'],
    },
  },
});

// ADS-497 (slice 5b): minimal footer strip carrying the "Manage cookies"
// link. Admin has no public legal-link footer today; this is the
// smallest surface that keeps the cookies-policy promise of an on-page
// withdrawal control.
export const layoutFooter = style({
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  padding: `${vars.spacing['3']} ${vars.spacing['5']}`,
  display: 'flex',
  justifyContent: 'flex-end',
  gap: vars.spacing['3'],
  background: vars.background.surface,
});
