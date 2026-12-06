import { globalStyle, style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';
import { phoneLayout } from '../navigation/phone-layout';

export const chatContainer = style({
  display: 'flex',
  flexDirection: 'column',
  height: ['100vh', '100dvh'],
  maxWidth: '100%',
  margin: '0 auto',
  background: vars.background.body,
  overflow: 'hidden',
  '@media': {
    [phoneLayout]: {
      // Subtract the sticky navbar (size.topNav) and the space (size.bottomNav) the shell reserves
      // for the fixed BottomTabBar so the message composer stays on-screen and
      // isn't hidden behind the bottom nav.
      height: `calc(100dvh - ${vars.size.topNav} - env(safe-area-inset-top, 0px) - ${vars.size.bottomNav} - env(safe-area-inset-bottom, 0px))`,
    },
  },
});

export const chatLayout = style({
  flex: '1 1 0%',
  display: 'flex',
  minHeight: 0,
  background: vars.background.surface,
  borderRadius: vars.border.radius.lg,
  overflow: 'hidden',
  boxShadow: vars.shadows.sm,
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  '@media': {
    [media.down('md')]: {
      flexDirection: 'column',
      borderRadius: 0,
      border: 'none',
      boxShadow: 'none',
    },
  },
});

export const divider = style({
  width: vars.border.width.thin,
  background: vars.border.color.muted,
  opacity: 0.5,
  '@media': {
    [media.down('md')]: {
      display: 'none',
    },
  },
});

export const mobileConversationView = style({
  display: 'none',
  '@media': {
    [media.down('md')]: {
      display: 'block',
      height: '100%',
      width: '100vw',
      background: vars.background.body,
    },
  },
});

export const desktopView = style({
  display: 'flex',
  flex: '1 1 0%',
  minWidth: 0,
  '@media': {
    [media.down('md')]: {
      display: 'none',
    },
  },
});

export const conversationPanel = style({
  width: '320px',
  minWidth: '260px',
  maxWidth: '380px',
  flexShrink: 0,
  background: vars.background.body,
  borderRight: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  height: '100%',
  overflowY: 'auto',
  zIndex: vars.zIndex.base,
  '@media': {
    [media.down('lg')]: {
      width: '240px',
      minWidth: '180px',
    },
    [media.down('md')]: {
      width: '100vw',
      minWidth: 0,
      borderRight: 'none',
      borderBottom: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
    },
  },
});

export const header = style({
  padding: `${vars.spacing['4']} ${vars.spacing['5']} ${vars.spacing['3']}`,
  background: vars.background.body,
  borderBottom: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  '@media': {
    [media.down('md')]: {
      padding: `${vars.spacing['4']} ${vars.spacing['3']} ${vars.spacing['3']}`,
    },
  },
  selectors: {
    // Phones, conversation open: drop the page heading (about 130px) so messages get the space.
    [`&[data-conversation-open='true']`]: {
      '@media': {
        [media.down('md')]: {
          display: 'none',
        },
      },
    },
  },
});

globalStyle(`${header} h1`, {
  margin: `0 0 ${vars.spacing['1']} 0`,
  fontSize: vars.typography.size['3xl'],
  fontWeight: vars.typography.weight.bold,
  color: vars.text.primary,
  letterSpacing: vars.typography.letterSpacing.tight,
});

globalStyle(`${header} p`, {
  margin: 0,
  fontSize: vars.typography.size.base,
  color: vars.text.secondary,
  lineHeight: vars.typography.lineHeight.normal,
});

export const loadingContainer = style({
  display: 'flex',
  justifyContent: 'center',
  alignItems: 'center',
  height: '300px',
  background: vars.background.surface,
});

export const errorMessage = style({
  background: vars.colors.dangerBgSubtle,
  color: vars.colors.dangerTextEmphasis,
  border: `${vars.border.width.thin} solid ${vars.colors.dangerBorderSubtle}`,
  padding: vars.spacing['4'],
  borderRadius: vars.border.radius.base,
  margin: `${vars.spacing['5']} auto`,
  textAlign: 'center',
  maxWidth: '400px',
  fontSize: vars.typography.size.lg,
});

export const loginPrompt = style({
  textAlign: 'center',
  padding: `${vars.spacing['7']} ${vars.spacing['5']}`,
  background: vars.background.surface,
  borderRadius: vars.border.radius.lg,
  margin: `${vars.spacing['5']} 0`,
});

globalStyle(`${loginPrompt} h2`, {
  fontSize: vars.typography.size['3xl'],
  color: vars.text.primary,
  marginBottom: vars.spacing['3'],
});

globalStyle(`${loginPrompt} p`, {
  fontSize: vars.typography.size.lg,
  color: vars.text.secondary,
  marginBottom: vars.spacing['5'],
  lineHeight: vars.typography.lineHeight.relaxed,
});

export const ctaButton = style({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: `${vars.spacing['3']} ${vars.spacing['5']}`,
  background: vars.colors.primaryHover,
  color: vars.text.inverse,
  textDecoration: 'none',
  borderRadius: vars.border.radius.base,
  fontWeight: vars.typography.weight.semibold,
  fontSize: vars.typography.size.base,
  transition: `background-color ${vars.transitions.fast}, transform ${vars.transitions.fast}`,
  '@media': {
    '(hover: hover)': {
      ':hover': {
        background: vars.colors.primaryActive,
        transform: 'translateY(-1px)',
      },
    },
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
});
