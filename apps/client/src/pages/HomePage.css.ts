import { media, vars } from '@adopt-dont-shop/lib.components/theme';
import { globalStyle, style } from '@vanilla-extract/css';

export const container = style({
  maxWidth: '1200px',
  margin: '0 auto',
  padding: `0 ${vars.spacing['5']}`,
  '@media': {
    [media.down('md')]: {
      padding: `0 ${vars.spacing['3']}`,
    },
  },
});

export const section = style({
  padding: `${vars.spacing['7']} 0`,
  '@media': {
    [media.down('md')]: {
      padding: `${vars.spacing['6']} 0`,
    },
  },
});

globalStyle(`${section} h2`, {
  textAlign: 'center',
  fontSize: vars.typography.size['4xl'],
  marginBottom: vars.spacing['6'],
  color: vars.text.primary,
});

export const petGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
  gap: vars.spacing['5'],
  marginBottom: vars.spacing['6'],
  '@media': {
    [media.down('md')]: {
      gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))',
      gap: vars.spacing['4'],
    },
  },
});

export const statsSection = style({
  backgroundColor: vars.background.muted,
  padding: `${vars.spacing['7']} 0`,
});

globalStyle(`${statsSection} .stats-grid`, {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
  gap: vars.spacing['5'],
  textAlign: 'center',
});

globalStyle(`${statsSection} .stat-item h3`, {
  fontFamily: vars.typography.family.display,
  fontSize: vars.typography.size['5xl'],
  fontWeight: vars.typography.weight.bold,
  color: vars.colors.primaryHover,
  marginBottom: vars.spacing['2'],
});

globalStyle(`${statsSection} .stat-item p`, {
  fontSize: vars.typography.size.xl,
  color: vars.text.secondary,
});

globalStyle(`${statsSection} .stat-item h3`, {
  '@media': {
    [media.down('md')]: {
      fontSize: vars.typography.size['3xl'],
    },
  },
});

globalStyle(`${statsSection} .stat-item p`, {
  '@media': {
    [media.down('md')]: {
      fontSize: vars.typography.size.base,
    },
  },
});

export const ctaSection = style({
  background: vars.colors.gradientPrimary,
  color: vars.background.body,
  padding: `${vars.spacing['7']} 0`,
  textAlign: 'center',
});

globalStyle(`${ctaSection} h2`, {
  color: vars.text.inverse,
  marginBottom: vars.spacing['3'],
});

globalStyle(`${ctaSection} p`, {
  fontSize: vars.typography.size.xl,
  marginBottom: vars.spacing['5'],
  maxWidth: '500px',
  marginLeft: 'auto',
  marginRight: 'auto',
  color: vars.text.inverse,
});

export const ctaSecondaryButton = style({
  color: vars.text.inverse,
  borderColor: vars.text.inverse,
  background: 'transparent',
});

export const centerAlign = style({
  textAlign: 'center',
});
