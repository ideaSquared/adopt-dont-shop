import { style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const container = style({
  display: 'flex',
  flexDirection: 'column',
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  borderRadius: vars.border.radius.lg,
  background: vars.background.surface,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
});

export const row = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: vars.spacing['2'],
});

export const hint = style({
  margin: 0,
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  '@media': {
    [media.down('md')]: {
      // One-line summary on phones so the card does not push the pet card off screen.
      flex: '1 1 8rem',
      minWidth: 0,
      whiteSpace: 'nowrap',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
    },
  },
});

export const status = recipe({
  base: {
    fontSize: vars.typography.size.sm,
    // The live region stays in the DOM (so updates are announced) but takes no
    // space until it has something to say.
    selectors: {
      '&:not(:empty)': { marginTop: vars.spacing['2'] },
    },
  },
  variants: {
    variant: {
      success: { color: vars.text.success },
      error: { color: vars.text.danger },
      info: { color: vars.text.tertiary },
    },
  },
});
