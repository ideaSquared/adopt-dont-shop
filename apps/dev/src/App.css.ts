import { globalStyle, style } from '@vanilla-extract/css';
import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const page = style({
  maxWidth: '90rem',
  margin: '0 auto',
  padding: `${vars.spacing['6']} ${vars.spacing['4']}`,
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['6'],
  color: vars.text.primary,
  '@media': {
    [media.down('md')]: { padding: vars.spacing['3'], gap: vars.spacing['5'] },
  },
});

export const pageHeader = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
  maxWidth: '48rem',
});

export const titleRow = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['3'],
});

export const title = style({
  fontSize: vars.typography.size['3xl'],
  fontWeight: vars.typography.weight.bold,
  lineHeight: vars.typography.lineHeight.tight,
  margin: 0,
});

export const lead = style({
  fontSize: vars.typography.size.lg,
  color: vars.text.secondary,
  margin: 0,
});

// Section nav, the chosen section and the created list, side by side from lg up. Below lg they
// stack, with the nav as a row of buttons above the section.
export const layout = style({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: vars.spacing['5'],
  alignItems: 'start',
  '@media': {
    [media.up('lg')]: { gridTemplateColumns: '14rem minmax(0, 1fr) 22rem' },
  },
});

export const sidebar = style({
  '@media': {
    [media.up('lg')]: {
      position: 'sticky',
      top: vars.spacing['4'],
      maxHeight: `calc(100dvh - ${vars.spacing['4']})`,
      overflowY: 'auto',
    },
  },
});

export const nav = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const navGroup = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
});

export const navGroupTitle = style({
  margin: 0,
  fontSize: vars.typography.size.xs,
  fontWeight: vars.typography.weight.semibold,
  letterSpacing: vars.typography.letterSpacing.wide,
  textTransform: 'uppercase',
  color: vars.text.secondary,
});

export const navList = style({
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.spacing['1'],
  '@media': {
    [media.up('lg')]: { flexDirection: 'column', flexWrap: 'nowrap' },
  },
});

export const navItem = style({
  display: 'flex',
  alignItems: 'center',
  width: '100%',
  minHeight: vars.size.touchTarget,
  padding: `${vars.spacing['1']} ${vars.spacing['3']}`,
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  borderRadius: vars.border.radius.base,
  backgroundColor: vars.background.surface,
  color: vars.text.primary,
  fontFamily: vars.typography.family.sans,
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.medium,
  textAlign: 'left',
  cursor: 'pointer',
  transition: `background-color ${vars.transitions.fast}`,
  selectors: {
    '&:hover': { backgroundColor: vars.background.muted },
    '&:focus-visible': {
      outline: `${vars.border.width.thick} solid ${vars.border.color.focus}`,
      outlineOffset: vars.border.focusOffset,
    },
    // Weight and a bar mark the current section as well as the colour.
    '&[aria-current="true"]': {
      backgroundColor: vars.colors.primaryBgSubtle,
      borderColor: vars.colors.primaryBorderSubtle,
      boxShadow: `inset ${vars.border.width.thick} 0 0 ${vars.colors.primary}`,
      fontWeight: vars.typography.weight.semibold,
    },
  },
  '@media': {
    [media.up('lg')]: { borderColor: 'transparent', backgroundColor: 'transparent' },
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
});

export const main = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['6'],
  minWidth: 0,
});

export const aside = style({
  '@media': {
    [media.up('lg')]: { position: 'sticky', top: vars.spacing['4'] },
  },
});

export const section = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const sectionHeader = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
});

export const sectionTitle = style({
  fontSize: vars.typography.size.xl,
  fontWeight: vars.typography.weight.semibold,
  margin: 0,
});

export const muted = style({
  color: vars.text.secondary,
  margin: 0,
});

export const mutedSmall = style({
  color: vars.text.secondary,
  fontSize: vars.typography.size.sm,
  margin: 0,
});

export const stack = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

// Quick start tiles.
export const tiles = style({
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(12rem, 1fr))',
  gap: vars.spacing['3'],
});

export const tile = style({
  backgroundColor: vars.background.surface,
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  borderRadius: vars.border.radius.lg,
  padding: vars.spacing['3'],
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'space-between',
  gap: vars.spacing['2'],
  boxShadow: vars.shadows.sm,
});

export const result = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
  padding: vars.spacing['3'],
  borderRadius: vars.border.radius.lg,
  backgroundColor: vars.colors.successBgSubtle,
  border: `${vars.border.width.thin} solid ${vars.colors.successBorderSubtle}`,
});

// Recipe cards.
export const card = style({
  backgroundColor: vars.background.surface,
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  borderRadius: vars.border.radius.lg,
  padding: vars.spacing['4'],
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
  boxShadow: vars.shadows.sm,
});

export const cardHeader = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'baseline',
  justifyContent: 'space-between',
  gap: vars.spacing['2'],
});

export const cardTitle = style({
  fontSize: vars.typography.size.lg,
  fontWeight: vars.typography.weight.semibold,
  margin: 0,
});

export const commandId = style({
  fontFamily: vars.typography.family.mono,
  fontSize: vars.typography.size.xs,
  color: vars.text.tertiary,
});

export const why = style({
  margin: 0,
  color: vars.text.primary,
});

export const facts = style({
  display: 'grid',
  gridTemplateColumns: 'max-content 1fr',
  columnGap: vars.spacing['3'],
  rowGap: vars.spacing['2'],
  margin: 0,
  padding: vars.spacing['3'],
  borderRadius: vars.border.radius.base,
  backgroundColor: vars.background.muted,
  fontSize: vars.typography.size.sm,
});

export const fact = style({ display: 'contents' });

export const factName = style({
  fontWeight: vars.typography.weight.semibold,
  color: vars.text.secondary,
});

export const factValue = style({ margin: 0 });

export const bullets = style({
  margin: 0,
  paddingLeft: vars.spacing['3'],
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
});

export const form = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

// A select's trigger sizes itself to its longest label; keep it inside the card and let the
// label truncate (the short id comes first, so it stays visible).
globalStyle(`${form} button[role='combobox']`, {
  maxWidth: '100%',
  minWidth: 0,
});

export const options = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const optionsSummary = style({
  display: 'flex',
  alignItems: 'center',
  minHeight: vars.size.touchTarget,
  cursor: 'pointer',
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.medium,
  color: vars.text.link,
  marginBottom: vars.spacing['2'],
});

// Small buttons are 32px high; give them a 44px target on touch screens.
// `&&` outranks the shared Button's own min-height regardless of CSS order.
export const touchButton = style({
  selectors: {
    '&&': {
      '@media': {
        '(pointer: coarse)': { minHeight: vars.size.touchTarget },
      },
    },
  },
});

// A label that is too long for the card wraps instead of pushing the page sideways.
export const wrapLabel = style({
  selectors: {
    '&&': {
      whiteSpace: 'normal',
      height: 'auto',
      textAlign: 'center',
    },
  },
});

// Shortcut to the created-logins panel, which sits after every recipe below `lg`.
export const jumpLink = style({
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: vars.size.touchTarget,
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.medium,
  color: vars.text.link,
  '@media': {
    [media.up('lg')]: { display: 'none' },
  },
});

export const actions = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.spacing['2'],
  alignItems: 'center',
});

// Logins and ids a recipe returned.
export const logins = style({
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(min(18rem, 100%), 1fr))',
  gap: vars.spacing['3'],
});

export const login = style({
  backgroundColor: vars.background.surface,
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  borderRadius: vars.border.radius.base,
  padding: vars.spacing['3'],
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});

export const loginHeader = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: vars.spacing['2'],
});

export const loginTitle = style({
  fontSize: vars.typography.size.base,
  fontWeight: vars.typography.weight.semibold,
  margin: 0,
});

export const code = style({
  fontFamily: vars.typography.family.mono,
  fontSize: vars.typography.size.sm,
  wordBreak: 'break-all',
  margin: 0,
});

export const ids = style({
  display: 'grid',
  gridTemplateColumns: 'max-content 1fr',
  columnGap: vars.spacing['3'],
  rowGap: vars.spacing['1'],
  margin: 0,
});

export const idName = style({
  fontSize: vars.typography.size.sm,
  color: vars.text.secondary,
});

// Lets a <div> group a <dt>/<dd> pair without breaking the grid above.
export const idRow = style({ display: 'contents' });

// The created-list sidebar.
export const panel = style({
  backgroundColor: vars.background.surface,
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  borderRadius: vars.border.radius.lg,
  padding: vars.spacing['4'],
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const panelTitle = style({
  fontSize: vars.typography.size.base,
  fontWeight: vars.typography.weight.semibold,
  margin: 0,
});

export const createdList = style({
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'flex',
  flexDirection: 'column',
});

export const createdItem = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
  padding: `${vars.spacing['3']} 0`,
  borderTop: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
});

export const createdHeader = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: vars.spacing['2'],
});

export const createdTitle = style({
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.semibold,
  margin: 0,
});

// Links of an email read from the ops service; takes the full row under its button.
export const latestEmail = style({
  flexBasis: '100%',
  minWidth: 0,
  overflowWrap: 'anywhere',
  selectors: { '&:empty': { display: 'none' } },
});

export const createdLogin = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
});

export const emails = style({
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
});
