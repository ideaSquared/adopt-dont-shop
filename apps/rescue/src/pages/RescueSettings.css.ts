import { globalStyle, style } from '@vanilla-extract/css';

import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const placeholderSection = style({
  background: vars.background.body,
  border: `${vars.border.width.base} dashed ${vars.border.color.muted}`,
  borderRadius: vars.border.radius.lg,
  padding: vars.spacing['6'],
  textAlign: 'center',
});

globalStyle(`${placeholderSection} h2`, {
  fontSize: vars.typography.size['2xl'],
  color: vars.text.secondary,
  margin: `0 0 ${vars.spacing['3']} 0`,
});

globalStyle(`${placeholderSection} p`, {
  fontSize: vars.typography.size.base,
  color: vars.text.tertiary,
  margin: 0,
});

// Tabs ships a large gap under the tab list; the forms below should sit close to it.
export const settingsTabs = style({});

globalStyle(`${settingsTabs} [role='tablist']`, {
  marginBottom: vars.spacing['3'],
});

// Five tabs fit beside the sidebar on a laptop only with less padding than Tabs ships.
globalStyle(`${settingsTabs} [role='tab']`, {
  '@media': {
    [media.up('md')]: {
      paddingInline: vars.spacing['4'],
    },
  },
});
