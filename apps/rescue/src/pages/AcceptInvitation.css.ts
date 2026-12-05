import { globalStyle, style } from '@vanilla-extract/css';

import { vars } from '@adopt-dont-shop/lib.components/theme';

export const pageContainer = style({
  minHeight: ['100vh', '100dvh'],
  background: vars.colors.gradientPrimary,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: vars.spacing['5'],
});

export const card = style({
  background: vars.background.surface,
  borderRadius: vars.border.radius.xl,
  boxShadow: vars.shadows.xl,
  maxWidth: '500px',
  width: '100%',
  overflow: 'hidden',
});

export const cardHeader = style({
  background: vars.colors.gradientPrimary,
  color: vars.onMedia.text,
  padding: vars.spacing['5'],
  textAlign: 'center',
});

globalStyle(`${cardHeader} h1`, {
  margin: `0 0 ${vars.spacing['2']} 0`,
  fontSize: vars.typography.size['3xl'],
  fontWeight: vars.typography.weight.bold,
});

globalStyle(`${cardHeader} p`, {
  margin: 0,
  color: vars.onMedia.textMuted,
  fontSize: vars.typography.size.sm,
});

export const cardBody = style({
  padding: vars.spacing['5'],
});

export const invitationInfo = style({
  background: vars.background.muted,
  borderRadius: vars.border.radius.base,
  padding: vars.spacing['3'],
  marginBottom: vars.spacing['4'],
  borderLeft: `${vars.border.width.thick} solid ${vars.colors.primary}`,
});

globalStyle(`${invitationInfo} p`, {
  margin: 0,
  color: vars.text.secondary,
  fontSize: vars.typography.size.sm,
});

globalStyle(`${invitationInfo} p strong`, {
  color: vars.text.primary,
  display: 'block',
  marginBottom: vars.spacing['1'],
});

export const successContainer = style({
  textAlign: 'center',
  padding: vars.spacing['5'],
});

globalStyle(`${successContainer} h2`, {
  color: vars.colors.success,
  margin: `0 0 ${vars.spacing['3']} 0`,
  fontSize: vars.typography.size['2xl'],
});

globalStyle(`${successContainer} p`, {
  color: vars.text.secondary,
  margin: `0 0 ${vars.spacing['4']} 0`,
});

export const successIcon = style({
  fontSize: vars.typography.size['7xl'],
  marginBottom: vars.spacing['3'],
});

export const loadingContainer = style({
  textAlign: 'center',
  padding: `${vars.spacing['6']} ${vars.spacing['5']}`,
  color: vars.text.secondary,
});
