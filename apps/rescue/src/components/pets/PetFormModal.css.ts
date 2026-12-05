import { globalStyle, style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

// ADS-646: small banner above the form explaining that only the name is
// required up-front. Keeps the form approachable for new staff without
// hiding the optional fields.
export const minimalFieldsHint = style({
  background: vars.colors.infoBgSubtle,
  border: `${vars.border.width.thin} solid ${vars.colors.infoBorderSubtle}`,
  color: vars.colors.infoTextEmphasis,
  padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
  borderRadius: vars.border.radius.base,
  marginBottom: vars.spacing['4'],
  fontSize: vars.typography.size.sm,
  lineHeight: vars.typography.lineHeight.normal,
});

// The two yes/no flags sit together on one full-width row, not one per grid cell.
export const checkboxRow = style({
  gridColumn: '1 / -1',
  display: 'flex',
  flexWrap: 'wrap',
  columnGap: vars.spacing['5'],
  rowGap: vars.spacing['2'],
});

export const formGrid = style({
  display: 'grid',
  gridTemplateColumns: '1fr 1fr',
  gap: vars.spacing['3'],
  marginBottom: vars.spacing['4'],
  '@media': {
    [media.down('md')]: {
      // minmax(0, 1fr), not 1fr: a plain 1fr will not shrink below its content's
      // min-width, which widened every field past the modal on phones.
      gridTemplateColumns: 'minmax(0, 1fr)',
    },
  },
});

export const formGroup = recipe({
  base: {},
  variants: {
    fullWidth: {
      true: { gridColumn: '1 / -1' },
      false: {},
    },
  },
  defaultVariants: {
    fullWidth: false,
  },
});

globalStyle(`${formGroup.classNames.base} .error`, {
  color: vars.text.danger,
  fontSize: vars.typography.size.xs,
  marginTop: vars.spacing['1'],
});

globalStyle(`${formGroup.classNames.base} label`, {
  display: 'block',
  marginBottom: vars.spacing['2'],
  fontWeight: vars.typography.weight.medium,
  fontSize: vars.typography.size.sm,
  color: vars.text.primary,
});

globalStyle(
  `${formGroup.classNames.base} input, ${formGroup.classNames.base} select, ${formGroup.classNames.base} textarea`,
  {
    width: '100%',
    padding: vars.spacing['2'],
    border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
    borderRadius: vars.border.radius.sm,
    fontSize: vars.typography.size.sm,
    fontFamily: 'inherit',
  }
);

globalStyle(`${formGroup.classNames.base} textarea`, {
  resize: 'vertical',
  minHeight: '100px',
});

export const modalActions = style({
  display: 'flex',
  gap: vars.spacing['3'],
  justifyContent: 'flex-end',
  marginTop: vars.spacing['5'],
  paddingTop: vars.spacing['3'],
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  '@media': {
    [media.down('md')]: {
      flexDirection: 'column-reverse',
    },
  },
});

export const submitError = style({
  color: vars.text.danger,
  marginBottom: vars.spacing['3'],
});

export const currencyInputWrapper = style({
  position: 'relative',
});

export const currencyAdornment = style({
  position: 'absolute',
  left: vars.spacing['2'],
  top: '50%',
  transform: 'translateY(-50%)',
  color: vars.text.secondary,
  fontSize: vars.typography.size.sm,
  pointerEvents: 'none',
});

globalStyle(`${currencyInputWrapper} input`, {
  paddingLeft: vars.spacing['5'],
});

// ── Image uploader (ADS-574) ─────────────────────────────────────────────────

export const imageHelper = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.secondary,
  marginTop: vars.spacing['2'],
});

export const imageList = style({
  listStyle: 'none',
  margin: `${vars.spacing['3']} 0 0 0`,
  padding: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

export const imageItem = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: vars.spacing['2'],
  padding: vars.spacing['2'],
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.sm,
  background: vars.background.surface,
});

export const imageThumbWrapper = style({
  position: 'relative',
  width: '56px',
  height: '56px',
  flexShrink: 0,
});

export const imageThumb = style({
  width: '56px',
  height: '56px',
  objectFit: 'cover',
  borderRadius: vars.border.radius.sm,
  border: `${vars.border.width.thin} solid ${vars.border.color.strong}`,
});

export const imageThumbPlaceholder = style({
  width: '56px',
  height: '56px',
  borderRadius: vars.border.radius.sm,
  background: vars.background.muted,
  border: `${vars.border.width.thin} dashed ${vars.border.color.strong}`,
});

export const primaryBadge = style({
  position: 'absolute',
  bottom: '-6px',
  left: '50%',
  transform: 'translateX(-50%)',
  background: vars.colors.primary,
  color: vars.text.inverse,
  fontSize: vars.typography.size.xs,
  fontWeight: vars.typography.weight.semibold,
  padding: vars.spacing['1'],
  borderRadius: vars.border.radius.pill,
  whiteSpace: 'nowrap',
});

export const imageMeta = style({
  flex: 1,
  minWidth: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
});

export const imageFilename = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.primary,
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
});

export const imageStatus = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.secondary,
});

export const imageStatusError = style({
  fontSize: vars.typography.size.xs,
  color: vars.text.danger,
});

export const imageActions = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.spacing['1'],
  '@media': {
    [media.down('md')]: {
      flexBasis: '100%',
    },
  },
});

globalStyle(`${imageActions} button`, {
  fontSize: vars.typography.size.xs,
  padding: `${vars.spacing['1']} ${vars.spacing['2']}`,
  border: `${vars.border.width.thin} solid ${vars.border.color.strong}`,
  background: vars.background.surface,
  borderRadius: vars.border.radius.sm,
  cursor: 'pointer',
  minHeight: vars.size.touchTarget,
});

globalStyle(`${imageActions} button:disabled`, {
  color: vars.text.disabled,
  cursor: 'not-allowed',
});

// Cancel and Save side by side in the footer pinned to the bottom of the full-screen form.
export const pinnedActions = style({
  display: 'flex',
  gap: vars.spacing['3'],
  width: '100%',
});

globalStyle(`${pinnedActions} > button`, {
  flex: 1,
});
