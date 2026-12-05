import { style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';
import { SIDEBAR_MOBILE_MAX_WIDTH } from '@adopt-dont-shop/lib.components';

// Must match NavSidebar's drawer breakpoint. Below this the sidebar is
// off-canvas and the hamburger trigger takes over.
const MOBILE = `(max-width: ${SIDEBAR_MOBILE_MAX_WIDTH})`;

// Sticky rather than fixed: the header is a flow child of the main column, so
// it spans exactly the space left by the sidebar without tracking the sidebar
// width itself. This is why there is no `left` offset and no collapsed-state
// variant here — reintroducing either re-couples the header to the sidebar.
export const headerContainer = style({
  height: '80px',
  flexShrink: 0,
  background: vars.background.surface,
  borderBottom: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  padding: `0 ${vars.spacing['5']}`,
  position: 'sticky',
  top: 0,
  zIndex: vars.zIndex.sticky,
  gap: vars.spacing['3'],
  '@media': {
    [MOBILE]: {
      height: '56px',
      padding: `0 ${vars.spacing['3']}`,
    },
  },
});

// Hamburger trigger for the off-canvas sidebar drawer. Hidden on desktop,
// where the sidebar is always visible.
export const mobileMenu = style({
  display: 'none',
  '@media': {
    [MOBILE]: {
      display: 'flex',
    },
  },
});

// The hamburger is the only way into navigation on a phone, so it gets a full
// touch target rather than the small button size.
export const mobileMenuButton = style({
  minWidth: vars.size.touchTarget,
  minHeight: vars.size.touchTarget,
});

// Phone only: the sidebar names the section on desktop, but on a phone it is
// closed, so the header says where you are. Truncates rather than wrapping.
export const pageTitle = style({
  display: 'none',
  '@media': {
    [MOBILE]: {
      display: 'block',
      flex: 1,
      minWidth: 0,
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
      fontSize: vars.typography.size.lg,
      fontWeight: vars.typography.weight.semibold,
      color: vars.text.primary,
    },
  },
});

export const headerActions = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['3'],
});

export const userButton = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  background: 'transparent',
  // A native button's text colour is ButtonText; set it so the chevron follows the theme.
  color: vars.text.primary,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.base,
  cursor: 'pointer',
  transition: `background-color ${vars.transitions.fast}, border-color ${vars.transitions.fast}`,
  '@media': {
    '(prefers-reduced-motion: reduce)': {
      transition: 'none',
    },
  },
  ':hover': {
    background: vars.background.muted,
    borderColor: vars.colors.primary,
  },
});

export const userInfo = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  textAlign: 'left',
  // The name/role labels are dropped on phones; the avatar alone is enough.
  '@media': {
    [media.down('xs')]: {
      display: 'none',
    },
  },
});

export const userName = style({
  fontWeight: vars.typography.weight.semibold,
  fontSize: vars.typography.size.sm,
  color: vars.text.primary,
});

export const userRole = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.secondary,
  textTransform: 'capitalize',
});
