import { style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const meter = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  background: vars.background.surface,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.lg,
  margin: `0 0 ${vars.spacing['3']} 0`,
  '@media': {
    // In a flex column page (Discover) this drops the meter below the swipe
    // actions on phones, so they stay on the first screen. No effect elsewhere.
    [media.down('md')]: { order: 1, margin: `${vars.spacing['3']} 0 0` },
  },
});

export const header = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
});

// Phones only: the four section tiles are replaced by this one link so the
// meter is a single line and Discover's swipe actions stay on the first screen.
export const compactLink = style({
  display: 'none',
  alignItems: 'center',
  minHeight: vars.size.touchTarget,
  marginLeft: 'auto',
  marginRight: vars.spacing['2'],
  color: vars.colors.primaryTextEmphasis,
  fontWeight: vars.typography.weight.medium,
  textDecoration: 'underline',
  '@media': {
    [media.down('md')]: { display: 'inline-flex' },
  },
});

export const headerLabel = style({
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
});

export const dismissButton = style({
  '@media': { '(hover: hover)': { ':hover': { color: vars.text.primary } } },
  background: 'transparent',
  border: 'none',
  fontSize: vars.typography.size.xl,
  color: vars.text.secondary,
  cursor: 'pointer',
  padding: `0 ${vars.spacing['1']}`,
  minWidth: vars.size.touchTarget,
  minHeight: vars.size.touchTarget,
  lineHeight: vars.typography.lineHeight.none,
});

export const segments = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
  gap: vars.spacing['2'],
  '@media': {
    [media.down('md')]: { display: 'none' },
  },
});

const segmentBase = {
  display: 'flex',
  flexDirection: 'column' as const,
  alignItems: 'flex-start' as const,
  padding: vars.spacing['2'],
  borderRadius: vars.border.radius.base,
  textDecoration: 'none',
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.medium,
  transition: `background-color ${vars.transitions.fast}`,
  '@media': {
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
};

export const segmentDone = style({
  ...segmentBase,
  background: vars.colors.primaryBgSubtle,
  color: vars.colors.primaryTextEmphasis,
  '@media': {
    ...segmentBase['@media'],
    '(hover: hover)': { ':hover': { background: vars.colors.primaryBorderSubtle } },
  },
});

export const segmentTodo = style({
  ...segmentBase,
  background: vars.background.muted,
  color: vars.text.primary,
  border: `${vars.border.width.thin} dashed ${vars.border.color.strong}`,
  '@media': {
    ...segmentBase['@media'],
    '(hover: hover)': { ':hover': { background: vars.background.surface } },
  },
});

export const segmentLabel = style({
  fontWeight: vars.typography.weight.semibold,
});

export const segmentStatus = style({
  fontSize: vars.typography.size.xs,
  opacity: 0.8,
});

export const celebration = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
  padding: vars.spacing['3'],
  background: vars.colors.gradientBrand,
  color: vars.text.inverse,
  borderRadius: vars.border.radius.lg,
  margin: `0 0 ${vars.spacing['3']} 0`,
});

export const celebrationIcon = style({
  fontSize: vars.typography.size['3xl'],
});

export const celebrationBody = style({
  flex: 1,
});

export const celebrationTitle = style({
  fontSize: vars.typography.size.lg,
  fontWeight: vars.typography.weight.bold,
  margin: `0 0 ${vars.spacing['1']} 0`,
});

export const celebrationSubtitle = style({
  fontSize: vars.typography.size.sm,
  margin: 0,
  opacity: 0.95,
});

export const celebrationClose = style({
  background: 'transparent',
  border: 'none',
  color: 'inherit',
  fontSize: vars.typography.size['2xl'],
  cursor: 'pointer',
  padding: `0 ${vars.spacing['2']}`,
  lineHeight: vars.typography.lineHeight.none,
});
