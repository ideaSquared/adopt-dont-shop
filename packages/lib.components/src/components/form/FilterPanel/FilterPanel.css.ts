import { globalStyle, style } from '@vanilla-extract/css';

import { media } from '../../../styles/breakpoints';
import { vars } from '../../../styles/theme.css';

// No background, border or outer spacing of its own: SearchToolbar draws the
// single panel that holds the search field, these filters and the chips.
export const filtersContainer = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'flex-end',
  gap: vars.spacing['3'],
});
globalStyle(`${filtersContainer} > *`, { flex: '1 1 200px', minWidth: '160px', maxWidth: '100%' });

// A select shrinks to its content: its container is an inline-block and its trigger is a <button>,
// which does not stretch to its container even at `width: auto`. So on a phone, where each field
// fills the row, it sat at about 140px in a 307px row. Make both fill the field below md; wider
// screens keep the content-sized select. The extra class in the selectors outranks the select's own
// width rules.
export const filterSelect = style({});
globalStyle(`${filtersContainer} ${filterSelect}`, {
  '@media': {
    [media.down('md')]: { display: 'block', width: '100%' },
  },
});
globalStyle(`${filtersContainer} ${filterSelect} [role="combobox"]`, {
  '@media': {
    [media.down('md')]: { width: '100%' },
  },
});
