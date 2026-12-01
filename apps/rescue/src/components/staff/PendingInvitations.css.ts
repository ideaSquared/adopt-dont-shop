import { globalStyle, style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const container = style({
  background: vars.background.surface,
  borderRadius: vars.border.radius.lg,
  boxShadow: vars.shadows.sm,
  overflow: 'hidden',
});

export const header = style({
  padding: vars.spacing['4'],
  borderBottom: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  background: vars.background.muted,
});

globalStyle(`${header} h3`, {
  margin: `0 0 ${vars.spacing['2']} 0`,
  color: vars.text.primary,
  fontWeight: vars.typography.weight.semibold,
  fontSize: vars.typography.size.lg,
});

globalStyle(`${header} p`, {
  margin: '0',
  color: vars.text.secondary,
  fontSize: vars.typography.size.sm,
});

export const invitationsList = style({
  padding: vars.spacing['3'],
});

export const invitationCard = recipe({
  base: {
    padding: vars.spacing['4'],
    borderRadius: vars.border.radius.base,
    marginBottom: vars.spacing['3'],
    transition: `box-shadow ${vars.transitions.fast}`,
    selectors: {
      '&:last-child': {
        marginBottom: '0',
      },
      '&:hover': {
        boxShadow: vars.shadows.sm,
      },
    },
    '@media': {
      '(prefers-reduced-motion: reduce)': {
        transition: 'none',
      },
    },
  },
  variants: {
    isExpiring: {
      true: {
        border: `${vars.border.width.base} solid ${vars.border.color.warning}`,
        background: vars.background.warning,
      },
      false: {
        border: `${vars.border.width.base} solid ${vars.border.color.muted}`,
        background: vars.background.surface,
      },
    },
  },
  defaultVariants: {
    isExpiring: false,
  },
});

export const invitationHeader = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'flex-start',
  marginBottom: vars.spacing['2'],
  gap: vars.spacing['3'],
  '@media': {
    [media.down('sm')]: {
      flexDirection: 'column',
    },
  },
});

export const invitationInfo = style({
  flex: 1,
});

export const email = style({
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  fontSize: vars.typography.size.base,
  marginBottom: vars.spacing['1'],
  wordBreak: 'break-all',
});

export const title = style({
  color: vars.text.secondary,
  fontSize: vars.typography.size.sm,
  marginBottom: vars.spacing['2'],
});

export const metaInfo = style({
  display: 'flex',
  gap: vars.spacing['3'],
  flexWrap: 'wrap',
  marginTop: vars.spacing['2'],
});

export const metaItem = style({
  color: vars.text.secondary,
  fontSize: vars.typography.size.sm,
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['1'],
});

globalStyle(`${metaItem} strong`, {
  color: vars.text.primary,
});

export const actions = style({
  display: 'flex',
  gap: vars.spacing['2'],
  alignItems: 'flex-start',
  '@media': {
    [media.down('sm')]: {
      width: '100%',
      justifyContent: 'flex-end',
    },
  },
});

export const emptyState = style({
  padding: `${vars.spacing['6']} ${vars.spacing['5']}`,
  textAlign: 'center',
  color: vars.text.secondary,
});

export const emptyIcon = style({
  fontSize: vars.typography.size['5xl'],
  marginBottom: vars.spacing['3'],
});

export const emptyText = style({
  fontSize: vars.typography.size.lg,
  color: vars.text.secondary,
});

globalStyle(`${emptyText} p`, {
  margin: `${vars.spacing['2']} 0`,
});

export const loadingContainer = style({
  padding: `${vars.spacing['6']} ${vars.spacing['5']}`,
  textAlign: 'center',
  color: vars.text.secondary,
});
