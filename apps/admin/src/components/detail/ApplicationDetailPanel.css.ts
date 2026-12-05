import { globalStyle, style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const container = style({
  display: 'grid',
  gap: vars.spacing['2'],
});

export const detailGrid = style({
  display: 'grid',
  gridTemplateColumns: '8rem minmax(0, 1fr)',
  gap: `${vars.spacing['1']} ${vars.spacing['3']}`,
});

// Section headings are h3 at the default size; keep them modest on phones.
export const sectionHeading = style({
  '@media': {
    [media.down('sm')]: {
      fontSize: vars.typography.size.lg,
    },
  },
});

// Long names and emails wrap instead of being cut off by the panel edge.
globalStyle(`${detailGrid} dd`, {
  margin: 0,
  minWidth: 0,
  overflowWrap: 'anywhere',
});

// ── EntityInspector header ──────────────────────────────────────

export const headerInfo = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
  flex: 1,
  minWidth: 0,
});

export const headerTitle = style({
  fontSize: vars.typography.size.base,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  margin: 0,
});

export const headerSubtitle = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.muted,
  margin: 0,
});

// ── Activity tab ────────────────────────────────────────────────

export const activityList = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

export const activityItem = style({
  display: 'flex',
  gap: vars.spacing['2'],
  padding: `${vars.spacing['2']} 0`,
  borderBottom: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  ':last-child': {
    borderBottom: 'none',
  },
});

export const activityDot = style({
  width: '8px',
  height: '8px',
  borderRadius: vars.border.radius.pill,
  background: vars.colors.primary,
  marginTop: vars.spacing['1'],
  flexShrink: 0,
});

export const activityContent = style({
  flex: 1,
  minWidth: 0,
});

export const activityDescription = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.primary,
  margin: 0,
});

export const activityMeta = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.muted,
  margin: `${vars.spacing['1']} 0 0 0`,
});

export const activityEmpty = style({
  padding: `${vars.spacing['5']} ${vars.spacing['3']}`,
  textAlign: 'center',
  color: vars.text.muted,
  fontSize: vars.typography.size.sm,
});
