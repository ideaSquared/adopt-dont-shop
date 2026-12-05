import { style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const container = style({
  maxWidth: '800px',
  margin: '0 auto',
  padding: vars.spacing['5'],
  '@media': {
    [media.down('md')]: {
      padding: vars.spacing['3'],
    },
  },
});

export const messageRescueRow = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
  marginBottom: vars.spacing['5'],
});

export const section = style({
  background: vars.background.surface,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.lg,
  padding: vars.spacing['5'],
  marginBottom: vars.spacing['5'],
});

export const sectionTitle = style({
  fontSize: vars.typography.size.xl,
  color: vars.text.primary,
  marginBottom: vars.spacing['3'],
});

export const infoGrid = style({
  display: 'grid',
  gap: vars.spacing['3'],
});

export const infoItem = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'flex-start',
  padding: `${vars.spacing['3']} 0`,
  borderBottom: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  selectors: {
    '&:last-child': {
      borderBottom: 'none',
    },
  },
});

export const infoLabel = style({
  fontWeight: vars.typography.weight.medium,
  color: vars.text.tertiary,
  minWidth: '120px',
  flexShrink: 0,
});

export const infoValue = style({
  color: vars.text.primary,
  textAlign: 'right',
  flex: '1',
  // Long unbroken strings (URLs, ids) wrap instead of widening the page.
  minWidth: 0,
  overflowWrap: 'anywhere',
});

export const statusSummary = style({
  margin: `0 0 ${vars.spacing['4']} 0`,
  fontSize: vars.typography.size.lg,
  color: vars.text.primary,
});

export const buttonGroup = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.spacing['3'],
  marginTop: vars.spacing['5'],
});

export const withdrawButton = style({
  backgroundColor: vars.colors.danger,
  borderColor: vars.colors.danger,
  color: vars.text.inverse,
});
