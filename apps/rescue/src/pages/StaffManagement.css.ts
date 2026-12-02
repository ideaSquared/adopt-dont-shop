import { style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const headerActions = style({
  display: 'flex',
  gap: vars.spacing['3'],
  alignItems: 'center',
  '@media': {
    // The header stacks vertically on mobile; let the action buttons stack and
    // fill the width too rather than crowding onto one cramped row.
    [media.down('md')]: {
      flexDirection: 'column',
      alignItems: 'stretch',
    },
  },
});
