import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const page = style({
  maxWidth: '60rem',
  margin: '0 auto',
  padding: vars.spacing['6'],
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['8'],
  color: vars.text.primary,
});

export const header = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

export const titleRow = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['3'],
});

export const title = style({
  fontSize: vars.typography.size['3xl'],
  fontWeight: vars.typography.weight.bold,
  margin: 0,
});

export const sectionTitle = style({
  fontSize: vars.typography.size.xl,
  fontWeight: vars.typography.weight.semibold,
  margin: 0,
});

export const muted = style({
  color: vars.text.secondary,
  margin: 0,
});

export const list = style({
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['4'],
});

export const card = style({
  backgroundColor: vars.background.surface,
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  borderRadius: vars.border.radius.lg,
  padding: vars.spacing['5'],
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['4'],
});

export const cardTitle = style({
  fontSize: vars.typography.size.lg,
  fontWeight: vars.typography.weight.semibold,
  margin: 0,
});

export const actions = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.spacing['2'],
  alignItems: 'center',
});

export const code = style({
  fontFamily: vars.typography.family.mono,
  fontSize: vars.typography.size.sm,
  wordBreak: 'break-all',
});

export const ids = style({
  display: 'grid',
  gridTemplateColumns: 'max-content 1fr',
  columnGap: vars.spacing['4'],
  rowGap: vars.spacing['1'],
  margin: 0,
});

// Lets a <div> group a <dt>/<dd> pair without breaking the grid above.
export const idRow = style({ display: 'contents' });

export const form = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['4'],
});
