import { style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

// Only shown on phone-width screens; the page underneath stays fully usable.
export const notice = style({
  display: 'none',
  padding: `${vars.spacing['3']} ${vars.spacing['4']}`,
  background: vars.background.muted,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.base,
  color: vars.text.secondary,
  fontSize: vars.typography.size.sm,
  '@media': {
    [media.down('md')]: {
      display: 'block',
    },
  },
});
