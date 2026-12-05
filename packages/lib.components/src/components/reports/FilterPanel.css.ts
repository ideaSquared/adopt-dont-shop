import { style } from '@vanilla-extract/css';

import { media } from '../../styles/breakpoints';
import { vars } from '../../styles/theme.css';

export const row = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: '12px',
  alignItems: 'center',
  padding: '12px',
  background: vars.background.surface,
  border: `1px solid ${vars.border.color.muted}`,
  borderRadius: '8px',
});

export const label = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.tertiary,
  marginRight: '4px',
});

// 16px text is the size below which iOS Safari zooms the page on focus; the 44px height is
// the touch target.
export const input = style({
  padding: '6px 8px',
  border: `1px solid ${vars.border.color.default}`,
  borderRadius: '6px',
  fontSize: vars.typography.size.sm,
  '@media': {
    [media.down('md')]: {
      fontSize: vars.typography.size.base,
      minHeight: vars.size.touchTarget,
    },
  },
});
