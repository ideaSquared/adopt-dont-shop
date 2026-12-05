import { globalStyle, style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const statusFilterContainer = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.spacing['2'],
  marginBottom: 0,
  '@media': {
    [media.down('md')]: {
      // One scrolling row instead of nine buttons wrapped over several lines.
      flexWrap: 'nowrap',
      overflowX: 'auto',
      paddingBottom: vars.spacing['1'],
    },
  },
});

globalStyle(`${statusFilterContainer} > *`, {
  '@media': {
    [media.down('md')]: { flexShrink: 0 },
  },
});

export const visuallyHidden = style({
  position: 'absolute',
  width: '1px',
  height: '1px',
  padding: 0,
  margin: 0,
  overflow: 'hidden',
  whiteSpace: 'nowrap',
  border: 0,
  clip: 'rect(0, 0, 0, 0)',
  clipPath: 'inset(50%)',
});

export const statusCount = recipe({
  base: {
    marginLeft: vars.spacing['2'],
    padding: `${vars.spacing['1']} ${vars.spacing['2']}`,
    borderRadius: vars.border.radius.lg,
    fontSize: vars.typography.size.xs,
    fontWeight: vars.typography.weight.medium,
  },
  variants: {
    active: {
      true: {
        background: vars.colors.primaryHover,
        color: vars.text.inverse,
        border: `${vars.border.width.thin} solid ${vars.colors.primaryActive}`,
      },
      false: {
        background: vars.background.muted,
        color: vars.text.secondary,
        border: 'none',
      },
    },
  },
  defaultVariants: {
    active: false,
  },
});
