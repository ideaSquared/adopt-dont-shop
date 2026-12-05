import { style } from '@vanilla-extract/css';
import { media } from '../../../styles/breakpoints';
import { vars } from '../../../styles/theme.css';

export const tabList = style({
  display: 'flex',
  gap: vars.spacing['2'],
  // Inset shadow, not a border: the scroll container would clip an active underline
  // that overlaps an outer border.
  boxShadow: `inset 0 -2px 0 ${vars.border.color.default}`,
  marginBottom: vars.spacing['8'],
  // Tabs scroll inside the strip rather than widening the page on a phone.
  overflowX: 'auto',
  overflowY: 'hidden',
  scrollbarWidth: 'none',
  selectors: {
    '&::-webkit-scrollbar': { display: 'none' },
  },
  '@media': {
    [media.down('md')]: {
      marginBottom: vars.spacing['4'],
    },
  },
});

export const tab = style({
  padding: `${vars.spacing['4']} ${vars.spacing['6']}`,
  flexShrink: 0,
  whiteSpace: 'nowrap',
  fontFamily: vars.typography.family.sans,
  fontSize: vars.typography.size.sm,
  fontWeight: vars.typography.weight.medium,
  border: 'none',
  background: 'none',
  cursor: 'pointer',
  borderBottom: '2px solid transparent',
  color: vars.text.tertiary,
  transition: `all ${vars.transitions.fast}`,
  selectors: {
    '&:hover': {
      color: vars.text.info,
    },
  },
  '@media': {
    [media.down('md')]: {
      padding: `${vars.spacing['2']} ${vars.spacing['3']}`,
      minHeight: vars.size.touchTarget,
    },
    '(prefers-reduced-motion: reduce)': {
      transition: 'none',
    },
  },
});

// Text uses text.info: colors.info (#3B82F6) is ~3.7:1 on white and ~3.4:1 on
// warm-cream, under the 4.5:1 AA floor. The underline is not text, so it keeps
// colors.info (3:1 is enough for a non-text indicator).
export const tabActive = style({
  color: vars.text.info,
  borderBottomColor: vars.colors.info,
});

export const tabPanel = style({
  selectors: {
    '&[hidden]': {
      display: 'none',
    },
  },
});
