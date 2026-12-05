import { media } from '../../styles/breakpoints';
import { vars } from '../../styles/theme.css';

/**
 * Shared shape for every single-line form control (Input, TextInput, SelectInput, DateInput)
 * and the box styling TextArea reuses. Change it here and all controls follow.
 */
export const control = {
  radius: vars.border.radius.base,
  borderColor: vars.border.color.default,
  background: vars.background.body,
  paddingX: vars.spacing['3'],
  height: {
    sm: '2rem',
    md: '2.5rem',
    lg: '3rem',
  },
  fontSize: {
    sm: vars.typography.size.sm,
    md: vars.typography.size.base,
    lg: vars.typography.size.lg,
  },
  focusRing: vars.shadows.focus,
  focusRingDanger: vars.shadows.focusDanger,
} as const;

/**
 * Phone sizing for single-line controls. Spread into the `sm` and `md` size variants (`lg`
 * is already 48px): below `md` the control is at least the touch target tall and its text is
 * 16px, the size below which iOS Safari zooms the page when the field is focused.
 */
export const controlNarrow = {
  '@media': {
    [media.down('md')]: {
      height: vars.size.touchTarget,
      fontSize: vars.typography.size.base,
    },
  },
} as const;

/** Same as `controlNarrow`, for controls sized with `minHeight` (SelectInput). */
export const controlNarrowMin = {
  '@media': {
    [media.down('md')]: {
      minHeight: vars.size.touchTarget,
      fontSize: vars.typography.size.base,
    },
  },
} as const;

/** Font size only, for multi-line controls that have no fixed height (TextArea, editors). */
export const controlNarrowFont = {
  '@media': {
    [media.down('md')]: {
      fontSize: vars.typography.size.base,
    },
  },
} as const;
