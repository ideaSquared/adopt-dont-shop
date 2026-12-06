import { globalStyle, style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';

import { media } from '../../styles/breakpoints';
import { vars } from '../../styles/theme.css';

export const scrollContainer = style({
  height: '100%',
  overflow: 'auto',
});

export const table = style({
  width: '100%',
  borderCollapse: 'collapse',
  fontSize: '13px',
  '@media': {
    [media.down('md')]: { fontSize: vars.typography.size.sm },
  },
});

export const th = style({
  textAlign: 'left',
  padding: 0,
  borderBottom: `1px solid ${vars.border.color.muted}`,
  color: vars.text.tertiary,
  fontWeight: 600,
  background: vars.background.muted,
  position: 'sticky',
  top: 0,
});

export const sortButton = style({
  width: '100%',
  textAlign: 'left',
  padding: '8px 12px',
  background: 'transparent',
  border: 'none',
  cursor: 'pointer',
  color: 'inherit',
  font: 'inherit',
  fontWeight: 'inherit',
  '@media': {
    [media.down('md')]: { minHeight: vars.size.touchTarget },
  },
});

export const td = style({
  padding: '8px 12px',
  borderBottom: `1px solid ${vars.border.color.muted}`,
  color: vars.text.primary,
});

export const rowClickable = style({
  cursor: 'pointer',
});

export const rowDefault = style({
  cursor: 'default',
});

export const pagination = style({
  display: 'flex',
  justifyContent: 'flex-end',
  alignItems: 'center',
  gap: '8px',
  fontSize: '12px',
  color: vars.text.tertiary,
  paddingTop: '8px',
  '@media': {
    [media.down('md')]: { fontSize: vars.typography.size.sm, flexWrap: 'wrap' },
  },
});

/**
 * Opt-in responsive card layout. Below the mobile breakpoint each row becomes
 * a stacked label/value card: the header row is visually hidden and each cell
 * shows its column label (from `data-label`) alongside the value. Applied via
 * the `responsive="cards"` prop.
 */
export const cardsTable = style({});

const MOBILE = media.down('sm');

// A <table> stays `display: table` and sizes to its widest unbreakable value (a long email), so
// without these the cards stretch past the screen and clip their values. Making the table and
// body block-level pins them to the container width.
globalStyle(`${cardsTable}`, {
  '@media': {
    [MOBILE]: {
      display: 'block',
      width: '100%',
    },
  },
});

globalStyle(`${cardsTable} tbody`, {
  '@media': {
    [MOBILE]: {
      display: 'block',
    },
  },
});

globalStyle(`${cardsTable} thead`, {
  '@media': {
    [MOBILE]: {
      position: 'absolute',
      width: '1px',
      height: '1px',
      padding: 0,
      margin: '-1px',
      overflow: 'hidden',
      clip: 'rect(0, 0, 0, 0)',
      whiteSpace: 'nowrap',
      border: 0,
    },
  },
});

globalStyle(`${cardsTable} tr`, {
  '@media': {
    [MOBILE]: {
      display: 'block',
      marginBottom: '12px',
      border: `1px solid ${vars.border.color.muted}`,
      borderRadius: '8px',
      padding: '4px 8px',
    },
  },
});

globalStyle(`${cardsTable} td`, {
  '@media': {
    [MOBILE]: {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'baseline',
      gap: '12px',
      borderBottom: 'none',
      padding: '6px 4px',
      textAlign: 'right',
      // Let a long unbroken value shrink and wrap inside the card instead of forcing it wider.
      minWidth: 0,
      overflowWrap: 'anywhere',
    },
  },
});

globalStyle(`${cardsTable} td::before`, {
  '@media': {
    [MOBILE]: {
      content: 'attr(data-label)',
      fontWeight: 600,
      color: vars.text.tertiary,
      textAlign: 'left',
      // Keep the row label on one line; the value is the part that wraps.
      flexShrink: 0,
    },
  },
});

/* ─────────────────────────────────────────────────────────────────────────
 * ADS UX D2 — opt-in additive styles for selection, non-sortable headers and
 * per-row highlighting. These use the theme `vars` contract (design-tokens
 * skill) and are only applied when the matching opt-in props are set, so the
 * default table appearance is unchanged.
 * ──────────────────────────────────────────────────────────────────────── */

/** Leading checkbox column — kept narrow and vertically aligned with cells. */
export const selectCell = style({
  width: '1%',
  padding: `${vars.spacing['2']} ${vars.spacing['2']}`,
  textAlign: 'center',
  borderBottom: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
});

export const selectHeaderCell = style([
  selectCell,
  {
    position: 'sticky',
    top: 0,
    background: vars.background.muted,
  },
]);

// The native checkbox cannot take a pseudo-element, so a label around it is the tap target:
// the 24px control sits centred in a 44px square below `md` (a click on the label toggles it).
export const checkboxTarget = style({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  cursor: 'pointer',
  '@media': {
    [media.down('md')]: {
      minWidth: vars.size.touchTarget,
      minHeight: vars.size.touchTarget,
    },
  },
});

export const checkbox = style({
  cursor: 'pointer',
  width: vars.spacing['3'],
  height: vars.spacing['3'],
  accentColor: vars.colors.primary,
  // 24px (the WCAG 2.2 minimum) on phones; a native checkbox cannot take a pseudo-element.
  '@media': {
    [media.down('md')]: { width: '1.5rem', height: '1.5rem' },
  },
  selectors: {
    '&:focus-visible': {
      outline: `${vars.border.width.base} solid ${vars.colors.primary}`,
      outlineOffset: vars.spacing['1'],
    },
  },
});

/** Non-sortable column header — plain label with the same padding as the sort button. */
export const headerLabel = style({
  display: 'block',
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
});

/** Frameless empty state used when the table is rendered without the ChartFrame chrome. */
export const emptyFrameless = style({
  padding: vars.spacing['4'],
  textAlign: 'center',
  color: vars.text.tertiary,
  fontSize: vars.typography.size.sm,
});

/** Frameless bordered shell — the admin list-table surface (no ChartFrame title). */
export const surface = style({
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  borderRadius: vars.border.radius.base,
  overflow: 'hidden',
  backgroundColor: vars.background.surface,
});

/**
 * Per-row highlighting. `variant` tints the row for valid / duplicate / invalid
 * style states; `selected` highlights a row picked via the selection column.
 * Token-based so it stays theme-aware in light / normal / dark.
 */
export const rowVariant = recipe({
  base: {},
  variants: {
    variant: {
      default: {},
      success: { backgroundColor: vars.colors.successBgSubtle },
      warning: { backgroundColor: vars.colors.warningBgSubtle },
      danger: { backgroundColor: vars.colors.dangerBgSubtle },
    },
    selected: {
      true: { backgroundColor: vars.colors.primaryBgSubtle },
      false: {},
    },
  },
  defaultVariants: {
    variant: 'default',
    selected: false,
  },
});
