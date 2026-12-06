import { globalStyle, style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { vars } from '@adopt-dont-shop/lib.components/theme';
import { phoneLayout } from './phone-layout';

export const bar = style({
  display: 'none',
  position: 'fixed',
  left: 0,
  right: 0,
  bottom: 0,
  zIndex: vars.zIndex.sticky,
  background: vars.background.body,
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  // Exactly the space AppShell reserves (size.bottomNav + safe area), so no page content hides behind it.
  boxSizing: 'border-box',
  height: `calc(${vars.size.bottomNav} + env(safe-area-inset-bottom, 0px))`,
  paddingBottom: 'env(safe-area-inset-bottom, 0)',
  // Landscape: keep the tabs clear of the notch and rounded corners at the screen edges.
  paddingLeft: 'env(safe-area-inset-left, 0px)',
  paddingRight: 'env(safe-area-inset-right, 0px)',
  '@media': {
    [phoneLayout]: {
      display: 'flex',
    },
  },
});

export const tabs = style({
  display: 'flex',
  justifyContent: 'space-around',
  alignItems: 'stretch',
  listStyle: 'none',
  margin: 0,
  padding: 0,
  width: '100%',
});

export const tabItem = style({
  flex: 1,
  display: 'flex',
});

export const tabLinkBase = style({
  flex: 1,
  display: 'inline-flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: vars.spacing['1'],
  padding: `${vars.spacing['1']} ${vars.spacing['1']}`,
  fontSize: vars.typography.size.xs,
  textDecoration: 'none',
  position: 'relative',
  minWidth: 0,
  whiteSpace: 'nowrap',
  ':focus-visible': {
    outline: `${vars.border.width.base} solid ${vars.border.color.focus}`,
    outlineOffset: `calc(-1 * ${vars.border.focusOffset})`,
  },
});

globalStyle(`${tabLinkBase} svg`, {
  fontSize: vars.typography.size['2xl'],
});

export const tabLink = recipe({
  base: [tabLinkBase],
  variants: {
    active: {
      true: {
        color: vars.colors.primaryHover,
      },
      false: {
        color: vars.text.secondary,
      },
    },
  },
  defaultVariants: { active: false },
});

export const badgeOverlay = style({
  position: 'absolute',
  top: '6px',
  right: 'calc(50% - 20px)',
  pointerEvents: 'none',
});

export const meTab = style({
  flex: 1,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
});
