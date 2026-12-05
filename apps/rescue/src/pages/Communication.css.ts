import { globalStyle, style } from '@vanilla-extract/css';

import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const pageHeader = style({
  padding: `${vars.spacing['4']} ${vars.spacing['5']}`,
  background: vars.background.surface,
  borderBottom: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  '@media': {
    [media.down('md')]: {
      padding: `${vars.spacing['3']} ${vars.spacing['4']}`,
    },
  },
});

globalStyle(`${pageHeader} h1`, {
  margin: 0,
  fontSize: vars.typography.size['3xl'],
  fontWeight: vars.typography.weight.bold,
  color: vars.text.primary,
  letterSpacing: vars.typography.letterSpacing.tight,
});

globalStyle(`${pageHeader} p`, {
  margin: `${vars.spacing['2']} 0 0 0`,
  color: vars.text.tertiary,
  fontSize: vars.typography.size.base,
});

// The tab panel around this has no fixed height, so the chat panel sizes itself to the
// viewport (page header + tabs take roughly 15rem) instead of collapsing and leaving a blank
// area below it.
export const chatContainer = style({
  display: 'grid',
  gridTemplateColumns: 'minmax(300px, 380px) 1fr',
  height: 'calc(100dvh - 15rem)',
  minHeight: '28rem',
  overflow: 'hidden',
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.lg,
  '@media': {
    [media.down('md')]: {
      gridTemplateColumns: '1fr',
      // A bounded row, so the thread scrolls inside it instead of the row growing
      // to the thread's height and pushing the header out of reach.
      gridTemplateRows: 'minmax(0, 1fr)',
    },
  },
});

// Left column: compact Active/Resolved filter above the conversation list.
export const listColumn = style({
  display: 'flex',
  flexDirection: 'column',
  minHeight: 0,
  minWidth: 0,
  background: vars.background.body,
});

export const listTabs = style({
  display: 'flex',
  flexDirection: 'column',
  flex: 1,
  minHeight: 0,
});

globalStyle(`${listTabs} [role='tablist']`, {
  marginBottom: 0,
  flexShrink: 0,
});

globalStyle(`${listTabs} [role='tab']`, {
  flex: 1,
  padding: `${vars.spacing['3']} ${vars.spacing['4']}`,
});

globalStyle(`${listTabs} [role='tabpanel']:not([hidden])`, {
  display: 'flex',
  flexDirection: 'column',
  flex: 1,
  minHeight: 0,
});

globalStyle(`${listTabs} [role='tabpanel'] > *`, {
  flex: 1,
  minHeight: 0,
});

export const mobileView = style({
  '@media': {
    [media.down('md')]: {
      display: 'grid',
      gridTemplateColumns: '1fr',
      gridTemplateRows: 'minmax(0, 1fr)',
      height: '100%',
      minHeight: 0,
    },
  },
});

export const mobileViewShowChat = style({});

globalStyle(`${mobileViewShowChat} > :first-child`, {
  '@media': {
    [media.down('md')]: {
      display: 'none',
    },
  },
});

globalStyle(`${mobileViewShowChat} > :last-child`, {
  '@media': {
    [media.down('md')]: {
      display: 'flex',
    },
  },
});

export const mobileViewHideChat = style({});

globalStyle(`${mobileViewHideChat} > :first-child`, {
  '@media': {
    [media.down('md')]: {
      display: 'flex',
    },
  },
});

globalStyle(`${mobileViewHideChat} > :last-child`, {
  '@media': {
    [media.down('md')]: {
      display: 'none',
    },
  },
});

export const loadingContainer = style({
  flex: 1,
  display: 'flex',
  justifyContent: 'center',
  alignItems: 'center',
  background: vars.background.surface,
});
