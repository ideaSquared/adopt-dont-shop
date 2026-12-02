import { style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const card = style({
  display: 'flex',
  gap: vars.spacing['4'],
  alignItems: 'center',
  padding: vars.spacing['4'],
  marginBottom: vars.spacing['5'],
  background: vars.background.body,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.xl,
  boxShadow: vars.shadows.base,
  '@media': {
    [media.down('sm')]: {
      flexDirection: 'column',
      alignItems: 'flex-start',
      gap: vars.spacing['3'],
    },
  },
});

export const imageWrap = style({
  flexShrink: 0,
  width: '112px',
  height: '112px',
  borderRadius: vars.border.radius.lg,
  overflow: 'hidden',
  background: vars.background.surface,
  '@media': {
    [media.down('sm')]: {
      width: '100%',
      height: '180px',
    },
  },
});

export const petImage = style({
  width: '100%',
  height: '100%',
  objectFit: 'cover',
});

export const placeholderIcon = style({
  width: '100%',
  height: '100%',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  fontSize: vars.typography.size['5xl'],
});

export const content = style({
  flex: 1,
  minWidth: 0,
});

export const eyebrow = style({
  margin: `0 0 ${vars.spacing['1']} 0`,
  fontSize: vars.typography.size.xs,
  color: vars.text.secondary,
});

export const heading = style({
  margin: `0 0 ${vars.spacing['2']} 0`,
  fontSize: vars.typography.size['2xl'],
  color: vars.text.primary,
  lineHeight: vars.typography.lineHeight.tight,
});

export const subheading = style({
  margin: 0,
  fontSize: vars.typography.size.base,
  color: vars.text.secondary,
  lineHeight: vars.typography.lineHeight.snug,
});
