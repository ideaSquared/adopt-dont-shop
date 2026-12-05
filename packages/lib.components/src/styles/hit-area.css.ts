import { style } from '@vanilla-extract/css';

import { media } from './breakpoints';
import { vars } from './theme.css';

const hitArea = {
  content: '""',
  position: 'absolute',
  top: '50%',
  left: '50%',
  width: vars.size.touchTarget,
  height: vars.size.touchTarget,
  transform: 'translate(-50%, -50%)',
} as const;

/**
 * Grows the tap area of a small control (a remove "x", a clear button, a pager dot) to the
 * touch target size below `md` without changing how it looks. Compose it into the control's
 * style. Use this one for an element that is already positioned (relative, absolute, fixed).
 */
export const expandHitArea = style({
  '@media': {
    [media.down('md')]: {
      selectors: { '&::after': hitArea },
    },
  },
});

/** Same as `expandHitArea`, for an element that is not positioned yet. */
export const expandHitAreaRelative = style({
  '@media': {
    [media.down('md')]: {
      position: 'relative',
      selectors: { '&::after': hitArea },
    },
  },
});
