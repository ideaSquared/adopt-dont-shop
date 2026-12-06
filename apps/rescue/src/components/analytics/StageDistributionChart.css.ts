import { style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const chartContainer = style({
  width: '100%',
  height: '100%',
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['4'],
});

export const donutContainer = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  position: 'relative',
  height: '280px',
});

export const svgContainer = style({
  maxWidth: '280px',
  maxHeight: '280px',
  transform: 'rotate(-90deg)',
  filter: `drop-shadow(0 2px 4px ${vars.border.color.muted})`,
});

export const donutSegment = style({
  cursor: 'pointer',
  transition: `opacity ${vars.transitions.base}, filter ${vars.transitions.base}`,
  transformOrigin: 'center',
  '@media': {
    // Only where the device can hover: on a touch screen the fade would stick after a tap.
    '(hover: hover)': {
      selectors: {
        '&:hover': {
          opacity: 0.8,
          filter: 'brightness(1.1)',
        },
      },
    },
    '(prefers-reduced-motion: reduce)': {
      transition: 'none',
    },
  },
});

export const donutSegmentActive = style({
  filter: 'brightness(1.15)',
});

export const centerLabel = style({
  position: 'absolute',
  top: '50%',
  left: '50%',
  transform: 'translate(-50%, -50%)',
  textAlign: 'center',
  pointerEvents: 'none',
});

export const centerValue = style({
  fontSize: vars.typography.size['3xl'],
  fontWeight: vars.typography.weight.bold,
  color: vars.text.primary,
  lineHeight: vars.typography.lineHeight.none,
});

export const centerText = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  marginTop: vars.spacing['1'],
});

export const legend = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
  gap: vars.spacing['2'],
});

export const legendItem = recipe({
  base: {
    display: 'flex',
    alignItems: 'center',
    gap: vars.spacing['2'],
    padding: vars.spacing['2'],
    borderRadius: vars.border.radius.base,
    cursor: 'pointer',
    transition: `background-color ${vars.transitions.fast}`,
    ':hover': {
      background: vars.background.muted,
    },
    '@media': {
      '(prefers-reduced-motion: reduce)': {
        transition: 'none',
      },
    },
  },
  variants: {
    active: {
      true: { background: vars.background.muted },
      false: { background: 'transparent' },
    },
  },
  defaultVariants: {
    active: false,
  },
});

export const colorDot = style({
  width: '12px',
  height: '12px',
  borderRadius: vars.border.radius.pill,
  flexShrink: 0,
});

export const legendLabel = style({
  flex: 1,
  minWidth: 0,
});

export const legendName = style({
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.medium,
  color: vars.text.primary,
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
});

export const legendValue = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
  fontSize: vars.typography.size.xs,
  color: vars.text.secondary,
  marginTop: vars.spacing['1'],
});

export const percentage = style({
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
});
