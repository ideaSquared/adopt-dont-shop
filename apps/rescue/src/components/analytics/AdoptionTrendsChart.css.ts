import { style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const chartContainer = style({
  width: '100%',
  padding: `${vars.spacing['3']} 0`,
});

export const svgContainer = style({
  width: '100%',
  overflow: 'visible',
});

export const gridLine = style({
  stroke: vars.border.color.muted,
  strokeWidth: '1',
  strokeDasharray: '4 4',
});

export const gridLabel = style({
  fill: vars.text.tertiary,
  fontSize: vars.typography.size.xs,
  fontFamily: 'inherit',
});

export const axisLabel = style({
  fill: vars.text.secondary,
  fontSize: vars.typography.size.xs,
  fontFamily: 'inherit',
});

export const linePath = style({
  fill: 'none',
  stroke: vars.colors.primary,
  strokeWidth: '3',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  filter: `drop-shadow(0 2px 4px ${vars.colors.primaryBorderSubtle})`,
});

export const areaPath = style({
  fill: 'url(#areaGradient)',
  opacity: 0.2,
});

export const dataPoint = recipe({
  base: {
    cursor: 'pointer',
    transition: `stroke-width ${vars.transitions.fast}`,
    fill: vars.background.surface,
    stroke: vars.colors.primary,
    '@media': {
      '(prefers-reduced-motion: reduce)': {
        transition: 'none',
      },
    },
  },
  variants: {
    active: {
      true: { strokeWidth: '3' },
      false: { strokeWidth: '2' },
    },
  },
  defaultVariants: {
    active: false,
  },
});

export const tooltipContainer = style({
  position: 'absolute',
  transform: 'translate(-50%, -100%)',
  background: vars.text.primary,
  color: vars.text.inverse,
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  borderRadius: vars.border.radius.base,
  fontSize: vars.typography.size.sm,
  whiteSpace: 'nowrap',
  pointerEvents: 'none',
  zIndex: vars.zIndex.tooltip,
  boxShadow: vars.shadows.base,
  '::after': {
    content: "''",
    position: 'absolute',
    bottom: '-4px',
    left: '50%',
    transform: 'translateX(-50%)',
    width: 0,
    height: 0,
    borderLeft: '4px solid transparent',
    borderRight: '4px solid transparent',
    borderTop: `4px solid ${vars.text.primary}`,
  },
});

export const tooltipDate = style({
  fontWeight: vars.typography.weight.semibold,
  marginBottom: vars.spacing['1'],
});

export const tooltipValue = style({
  color: vars.colors.primaryBorderSubtle,
  fontWeight: vars.typography.weight.medium,
});

export const chartWrapper = style({
  position: 'relative',
});
