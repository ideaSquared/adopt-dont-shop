import { globalStyle, style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const policyCard = style({
  padding: vars.spacing['5'],
  marginBottom: vars.spacing['5'],
});

export const sectionTitle = style({
  fontSize: vars.typography.size['2xl'],
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  margin: `0 0 ${vars.spacing['4']} 0`,
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
});

globalStyle(`${sectionTitle} .icon`, {
  width: '24px',
  height: '24px',
});

export const requirementsGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 250px), 1fr))',
  gap: vars.spacing['3'],
  marginBottom: vars.spacing['5'],
});

export const requirementItem = style({
  display: 'flex',
  alignItems: 'flex-start',
  gap: vars.spacing['2'],
  padding: vars.spacing['3'],
  background: vars.background.surface,
  borderRadius: vars.border.radius.base,
  minWidth: 0,
  overflowWrap: 'anywhere',
});

globalStyle(`${requirementItem} .icon`, {
  width: '20px',
  height: '20px',
  color: vars.colors.successHover,
  flexShrink: 0,
});

globalStyle(`${requirementItem} .text`, {
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  lineHeight: vars.typography.lineHeight.normal,
});

export const feeRange = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['3'],
  padding: vars.spacing['4'],
  background: vars.background.surface,
  borderRadius: vars.border.radius.lg,
  marginBottom: vars.spacing['5'],
});

globalStyle(`${feeRange} .icon`, {
  width: '32px',
  height: '32px',
  color: vars.colors.primaryHover,
});

globalStyle(`${feeRange} .fee-info`, {
  flex: 1,
});

globalStyle(`${feeRange} .fee-info .label`, {
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  marginBottom: vars.spacing['1'],
});

globalStyle(`${feeRange} .fee-info .amount`, {
  fontSize: vars.typography.size['2xl'],
  fontWeight: vars.typography.weight.bold,
  color: vars.text.primary,
});

export const listSection = style({
  marginBottom: vars.spacing['5'],
});

globalStyle(`${listSection} h3`, {
  fontSize: vars.typography.size.lg,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  margin: `0 0 ${vars.spacing['3']} 0`,
});

globalStyle(`${listSection} ul`, {
  listStyle: 'none',
  padding: 0,
  margin: 0,
});

globalStyle(`${listSection} li`, {
  display: 'flex',
  alignItems: 'flex-start',
  gap: vars.spacing['2'],
  padding: `${vars.spacing['2']} 0`,
  borderBottom: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  overflowWrap: 'anywhere',
});

globalStyle(`${listSection} li:last-child`, {
  borderBottom: 'none',
});

globalStyle(`${listSection} li .bullet`, {
  width: '6px',
  height: '6px',
  background: vars.colors.primaryHover,
  borderRadius: vars.border.radius.pill,
  flexShrink: 0,
  marginTop: vars.spacing['2'],
});

globalStyle(`${listSection} li .text`, {
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  lineHeight: vars.typography.lineHeight.relaxed,
});

export const policyDetailSection = style({
  marginBottom: vars.spacing['5'],
});

globalStyle(`${policyDetailSection} h3`, {
  fontSize: vars.typography.size.lg,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  margin: `0 0 ${vars.spacing['2']} 0`,
});

globalStyle(`${policyDetailSection} p`, {
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
  lineHeight: vars.typography.lineHeight.relaxed,
  margin: 0,
  padding: vars.spacing['3'],
  background: vars.background.surface,
  borderRadius: vars.border.radius.base,
});

export const emptyState = style({
  textAlign: 'center',
  padding: `${vars.spacing['6']} ${vars.spacing['5']}`,
  color: vars.text.secondary,
});

globalStyle(`${emptyState} .icon`, {
  width: '64px',
  height: '64px',
  margin: `0 auto ${vars.spacing['3']}`,
  opacity: 0.4,
});

globalStyle(`${emptyState} h3`, {
  fontSize: vars.typography.size.xl,
  color: vars.text.primary,
  margin: `0 0 ${vars.spacing['2']} 0`,
});

globalStyle(`${emptyState} p`, {
  fontSize: vars.typography.size.sm,
  margin: 0,
});
