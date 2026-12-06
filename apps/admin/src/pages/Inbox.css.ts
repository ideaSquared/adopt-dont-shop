import { style } from '@vanilla-extract/css';

import { media, vars } from '@adopt-dont-shop/lib.components/theme';

// Severity indicators
export const severityDot = style({
  width: '8px',
  height: '8px',
  borderRadius: vars.border.radius.pill,
  flexShrink: 0,
});

export const severityCritical = style([severityDot, { background: vars.colors.dangerHover }]);
export const severityHigh = style([severityDot, { background: vars.colors.warningHover }]);
export const severityMedium = style([severityDot, { background: vars.colors.warning }]);
export const severityLow = style([severityDot, { background: vars.colors.infoHover }]);

export const severityLabel = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['2'],
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
});

// Item content
export const itemTitle = style({
  fontWeight: vars.typography.weight.semibold,
  marginBottom: vars.spacing['1'],
});

export const itemTitleUnassigned = style([itemTitle, { fontWeight: vars.typography.weight.bold }]);

export const itemSummary = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  maxWidth: '350px',
  '@media': {
    [media.down('sm')]: {
      maxWidth: 'none',
      whiteSpace: 'normal',
    },
  },
});

export const itemMeta = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.muted,
  marginTop: vars.spacing['1'],
});

export const relatedUserEmailLink = style({
  color: vars.colors.primary,
  textDecoration: 'none',
  // A full touch target on phones; the text stays small.
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: vars.size.touchTarget,
  '@media': {
    '(hover: hover)': {
      selectors: {
        '&:hover': {
          textDecoration: 'underline',
        },
      },
    },
  },
});

export const timestamp = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.tertiary,
});
