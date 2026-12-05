import { globalStyle, style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const banner = style({
  position: 'fixed',
  left: 0,
  right: 0,
  bottom: 0,
  zIndex: vars.zIndex.overlay,
  background: vars.background.body,
  borderTop: `1px solid ${vars.border.color.default}`,
  boxShadow: '0 -2px 8px rgba(0, 0, 0, 0.08)',
  paddingTop: '0.75rem',
  // The bar sits against the bottom, left and right screen edges, so keep its content clear of
  // the home indicator, the notch and rounded corners. Longhands, not the padding shorthand, so
  // the `sm` rule below does not reset them.
  paddingLeft: 'max(1rem, env(safe-area-inset-left))',
  paddingRight: 'max(1rem, env(safe-area-inset-right))',
  paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
  display: 'flex',
  flexDirection: 'column',
  gap: '0.5rem',
  maxHeight: '100dvh',
  overflowY: 'auto',
  '@media': {
    [media.up('sm')]: {
      paddingTop: '1rem',
      paddingLeft: 'max(1.25rem, env(safe-area-inset-left))',
      paddingRight: 'max(1.25rem, env(safe-area-inset-right))',
      paddingBottom: 'max(1rem, env(safe-area-inset-bottom))',
      gap: '0.75rem',
    },
  },
});

export const headerRow = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '0.5rem',
});

// The title names the region for assistive tech; on phones it is visually
// hidden so the banner stays short, and it is shown again from `sm` up.
export const title = style({
  fontWeight: 600,
  fontSize: '1rem',
  color: vars.text.primary,
  margin: 0,
  position: 'absolute',
  width: '1px',
  height: '1px',
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
  '@media': {
    [media.up('sm')]: {
      position: 'static',
      width: 'auto',
      height: 'auto',
      overflow: 'visible',
      clip: 'auto',
      whiteSpace: 'normal',
    },
  },
});

export const description = style({
  margin: 0,
  color: vars.text.secondary,
  fontSize: '0.875rem',
  lineHeight: 1.4,
});

export const policyLink = style({
  color: vars.colors.primaryHover,
  textDecoration: 'underline',
  // Grows the tap area to ~44px without changing the line height.
  display: 'inline-block',
  padding: '0.875rem 0.25rem',
  margin: '-0.875rem -0.25rem',
  '@media': {
    [media.up('sm')]: {
      display: 'inline',
      padding: 0,
      margin: 0,
    },
  },
});

// One row on phones: the three buttons share the width and are 44px high.
// From `sm` up they size to their labels and wrap as before.
export const actionRow = style({
  display: 'flex',
  flexWrap: 'nowrap',
  gap: '0.5rem',
  alignItems: 'stretch',
  '@media': {
    [media.up('sm')]: {
      flexWrap: 'wrap',
      gap: '0.75rem',
      alignItems: 'center',
    },
  },
});

globalStyle(`${actionRow} > button`, {
  '@media': {
    [media.down('sm')]: {
      flex: '1 1 0',
      minWidth: 0,
      minHeight: vars.size.touchTarget,
      paddingLeft: '0.5rem',
      paddingRight: '0.5rem',
      fontSize: '0.875rem',
      whiteSpace: 'normal',
      lineHeight: 1.2,
    },
  },
});

export const detailsBlock = style({
  borderTop: `1px solid ${vars.border.color.muted}`,
  paddingTop: '0.75rem',
  display: 'flex',
  flexDirection: 'column',
  gap: '0.75rem',
});

export const categoryRow = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '0.25rem',
});

export const categoryLabel = style({
  display: 'flex',
  alignItems: 'center',
  gap: '0.5rem',
  fontWeight: 600,
  color: vars.text.primary,
});

export const categoryText = style({
  display: 'inline-flex',
  flexWrap: 'wrap',
  alignItems: 'baseline',
  columnGap: '0.5rem',
});

export const categoryMeta = style({
  fontSize: '0.85rem',
  color: vars.text.tertiary,
  fontWeight: 400,
});

export const categoryDescription = style({
  margin: 0,
  fontSize: '0.85rem',
  color: vars.text.secondary,
  lineHeight: 1.5,
});

export const checkbox = style({
  width: '1.1rem',
  height: '1.1rem',
});

export const togglesActions = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: '0.75rem',
  justifyContent: 'flex-end',
});
