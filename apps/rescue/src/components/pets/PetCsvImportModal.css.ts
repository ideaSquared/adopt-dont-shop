import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const stepContainer = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
  minHeight: '300px',
});

export const stepHeader = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: vars.spacing['3'],
  paddingBottom: vars.spacing['2'],
  borderBottom: `${vars.border.width.thin} solid ${vars.border.color.default}`,
});

export const steps = style({
  display: 'flex',
  gap: vars.spacing['2'],
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
});

export const stepActive = style({
  color: vars.colors.primary,
  fontWeight: vars.typography.weight.semibold,
});

export const dropZone = style({
  border: `${vars.border.width.base} dashed ${vars.border.color.strong}`,
  borderRadius: vars.border.radius.base,
  padding: vars.spacing['5'],
  textAlign: 'center',
  cursor: 'pointer',
  background: vars.background.muted,
});

export const mappingGrid = style({
  display: 'grid',
  gridTemplateColumns: '1fr 1fr',
  gap: `${vars.spacing['2']} ${vars.spacing['3']}`,
  alignItems: 'center',
});

export const fieldLabel = style({
  fontWeight: vars.typography.weight.medium,
  fontSize: vars.typography.size.sm,
});

export const requiredMark = style({
  color: vars.text.danger,
  marginLeft: vars.spacing['1'],
});

export const select = style({
  padding: vars.spacing['2'],
  borderRadius: vars.border.radius.base,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  width: '100%',
});

export const errorList = style({
  margin: 0,
  paddingLeft: vars.spacing['4'],
  color: vars.text.danger,
  fontSize: vars.typography.size.xs,
});

export const summary = style({
  display: 'flex',
  gap: vars.spacing['4'],
  padding: vars.spacing['2'],
  background: vars.background.muted,
  borderRadius: vars.border.radius.base,
});

export const summaryItem = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
});

export const summaryNumber = style({
  fontSize: vars.typography.size.xl,
  fontWeight: vars.typography.weight.bold,
});

export const actionsRow = style({
  display: 'flex',
  justifyContent: 'space-between',
  gap: vars.spacing['2'],
  paddingTop: vars.spacing['2'],
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.default}`,
});

export const warning = style({
  padding: `${vars.spacing['2']} ${vars.spacing['2']}`,
  background: vars.colors.warningBgSubtle,
  border: `${vars.border.width.thin} solid ${vars.colors.warningBorderSubtle}`,
  borderRadius: vars.border.radius.base,
  fontSize: vars.typography.size.sm,
  color: vars.colors.warningTextEmphasis,
});

export const helpText = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
});

export const hiddenInput = style({
  display: 'none',
});

export const stepDescription = style({
  margin: 0,
  fontSize: vars.typography.size.sm,
  color: vars.text.primary,
});

export const scrollableTable = style({
  maxHeight: '320px',
  overflow: 'auto',
});

export const importingMessage = style({
  padding: vars.spacing['5'],
  textAlign: 'center',
});

export const failureTable = style({
  maxHeight: '240px',
  overflow: 'auto',
});
