import { globalStyle, style } from '@vanilla-extract/css';

import { vars } from '@adopt-dont-shop/lib.components/theme';

// AccountSettings is shared with the other apps and caps itself at 48rem with a
// large gap between its blocks. In the rescue app its blocks (the settings list
// and the delete-account box) fill the page like every other page's blocks.
export const accountSettings = style({});

globalStyle(`${accountSettings} > div`, {
  maxWidth: 'none',
  gap: vars.spacing['5'],
});
