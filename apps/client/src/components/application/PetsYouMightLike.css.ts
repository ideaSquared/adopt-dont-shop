import { vars } from '@adopt-dont-shop/lib.components/theme';
import { style } from '@vanilla-extract/css';

export const section = style({
  background: vars.background.surface,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.lg,
  padding: vars.spacing['5'],
  marginTop: vars.spacing['5'],
  marginBottom: vars.spacing['5'],
});

export const title = style({
  fontSize: vars.typography.size.xl,
  color: vars.text.primary,
  marginBottom: vars.spacing['3'],
});

export const list = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))',
  gap: vars.spacing['3'],
  listStyle: 'none',
  margin: 0,
  padding: 0,
});

export const petLink = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
  color: vars.text.primary,
  textDecoration: 'none',
});

export const petImage = style({
  width: '100%',
  aspectRatio: '1 / 1',
  objectFit: 'cover',
  borderRadius: vars.border.radius.base,
  background: vars.background.muted,
});

export const petName = style({
  fontWeight: vars.typography.weight.medium,
});
