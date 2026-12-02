import { style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const form = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['4'],
});

export const recipientInfo = style({
  padding: vars.spacing['3'],
  background: vars.background.muted,
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  borderRadius: vars.border.radius.base,
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
});

export const recipientLabel = style({
  fontSize: vars.typography.size.xs,
  fontWeight: vars.typography.weight.semibold,
  textTransform: 'uppercase',
  letterSpacing: vars.typography.letterSpacing.wider,
  color: vars.text.tertiary,
});

export const recipientName = style({
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
});

export const recipientEmail = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
});

export const buttonGroup = style({
  display: 'flex',
  gap: vars.spacing['2'],
  justifyContent: 'flex-end',
  paddingTop: vars.spacing['3'],
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
});

export const formRow = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(2, 1fr)',
  gap: vars.spacing['3'],
  '@media': {
    [media.down('sm')]: {
      gridTemplateColumns: '1fr',
    },
  },
});

export const infoBox = style({
  padding: `${vars.spacing['3']} ${vars.spacing['3']}`,
  background: vars.background.info,
  border: `${vars.border.width.thin} solid ${vars.border.color.info}`,
  borderRadius: vars.border.radius.base,
  color: vars.text.primary,
  fontSize: vars.typography.size.sm,
});
