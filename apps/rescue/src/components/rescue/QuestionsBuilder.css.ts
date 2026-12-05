import { globalStyle, style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const container = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['4'],
});

export const sectionHeader = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  marginBottom: vars.spacing['3'],
});

globalStyle(`${sectionHeader} h2`, {
  fontSize: vars.typography.size.xl,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  margin: '0',
});

export const questionCard = recipe({
  base: {
    padding: `${vars.spacing['3']} ${vars.spacing['4']}`,
    marginBottom: vars.spacing['2'],
  },
  variants: {
    isCore: {
      true: {
        background: vars.background.muted,
        border: `${vars.border.width.thin} solid ${vars.border.color.strong}`,
        opacity: 0.85,
      },
      false: {
        background: vars.background.surface,
        border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
      },
    },
  },
  defaultVariants: {
    isCore: false,
  },
});

export const questionHeader = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'flex-start',
  gap: vars.spacing['3'],
});

export const questionText = style({
  flex: 1,
});

globalStyle(`${questionText} p`, {
  margin: `0 0 ${vars.spacing['1']} 0`,
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.medium,
  color: vars.text.primary,
});

globalStyle(`${questionText} span`, {
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
});

export const questionMeta = style({
  display: 'flex',
  gap: vars.spacing['2'],
  flexWrap: 'wrap',
  marginTop: vars.spacing['2'],
});

export const badge = recipe({
  base: {
    display: 'inline-flex',
    alignItems: 'center',
    padding: `${vars.spacing['1']} ${vars.spacing['2']}`,
    borderRadius: vars.border.radius.pill,
    fontSize: vars.typography.size.xs,
    fontWeight: vars.typography.weight.medium,
  },
  variants: {
    variant: {
      required: {
        background: vars.colors.dangerBgSubtle,
        color: vars.colors.dangerTextEmphasis,
      },
      optional: { background: vars.background.muted, color: vars.text.secondary },
      type: { background: vars.colors.infoBgSubtle, color: vars.colors.infoTextEmphasis },
      core: {
        background: vars.colors.warningBgSubtle,
        color: vars.colors.warningTextEmphasis,
      },
      stage: {
        background: vars.colors.primaryBgSubtle,
        color: vars.text.primary,
        border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
      },
      disabled: { background: vars.background.disabled, color: vars.text.disabled },
      default: { background: vars.background.muted, color: vars.text.secondary },
    },
  },
  defaultVariants: {
    variant: 'default',
  },
});

export const actionButtons = style({
  display: 'flex',
  gap: vars.spacing['2'],
  alignItems: 'center',
  flexShrink: 0,
});

export const orderControls = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
});

export const categorySection = style({
  marginBottom: vars.spacing['5'],
});

globalStyle(`${categorySection} h3`, {
  fontSize: vars.typography.size.base,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  margin: `0 0 ${vars.spacing['2']} 0`,
  paddingBottom: vars.spacing['2'],
  borderBottom: `${vars.border.width.base} solid ${vars.border.color.default}`,
});

export const emptyCategory = style({
  padding: vars.spacing['3'],
  textAlign: 'center',
  color: vars.text.muted,
  fontSize: vars.typography.size.sm,
  background: vars.background.muted,
  border: `${vars.border.width.thin} dashed ${vars.border.color.strong}`,
  borderRadius: vars.border.radius.base,
});

export const formContainer = style({
  padding: vars.spacing['4'],
  marginBottom: vars.spacing['4'],
  border: `${vars.border.width.base} solid ${vars.colors.primary}`,
});

export const formTitle = style({
  fontSize: vars.typography.size.lg,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  margin: `0 0 ${vars.spacing['4']} 0`,
});

export const formGrid = style({
  display: 'grid',
  gridTemplateColumns: '1fr 1fr',
  gap: vars.spacing['3'],
  marginBottom: vars.spacing['3'],
  '@media': {
    [media.down('sm')]: {
      gridTemplateColumns: '1fr',
    },
  },
});

export const formGroup = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
});

export const formGroupFullWidth = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
  gridColumn: '1 / -1',
});

// Developer-facing fields (internal key, conditional-logic JSON) live behind a
// disclosure so a volunteer adding a question never has to read them.
export const advancedOptions = style({
  gridColumn: '1 / -1',
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.base,
  padding: `0 ${vars.spacing['4']}`,
});

export const advancedSummary = style({
  display: 'flex',
  alignItems: 'center',
  minHeight: vars.size.touchTarget,
  cursor: 'pointer',
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.secondary,
});

export const advancedBody = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['4'],
  paddingBottom: vars.spacing['4'],
});

export const formActions = style({
  display: 'flex',
  justifyContent: 'flex-end',
  gap: vars.spacing['3'],
  marginTop: vars.spacing['3'],
  paddingTop: vars.spacing['3'],
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.default}`,
});

export const templatesSection = style({
  marginBottom: vars.spacing['4'],
});

globalStyle(`${templatesSection} h4`, {
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.primary,
  margin: `0 0 ${vars.spacing['2']} 0`,
});

export const templateGrid = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.spacing['2'],
});

export const loadingState = style({
  textAlign: 'center',
  padding: vars.spacing['6'],
  color: vars.text.secondary,
});

export const questionTextEnabled = style({
  textDecoration: 'none',
  color: vars.text.primary,
});

export const questionTextDisabled = style({
  textDecoration: 'line-through',
  color: vars.text.disabled,
});

export const helpTextEnabled = style({
  color: vars.text.secondary,
});

export const helpTextDisabled = style({
  color: vars.text.disabled,
});
