import { style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const styledLink = recipe({
  base: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: vars.spacing['2'],
    borderRadius: vars.border.radius.base,
    color: vars.onMedia.text,
    textDecoration: 'none',
    fontWeight: vars.typography.weight.medium,
    fontSize: vars.typography.size.sm,
    transition: `background ${vars.transitions.fast}`,
    position: 'relative',
    ':focus-visible': {
      outline: `${vars.border.width.base} solid ${vars.onMedia.textMuted}`,
      outlineOffset: vars.border.focusOffset,
    },
    '@media': {
      '(hover: hover)': {
        ':hover': {
          background: vars.onMedia.surfaceSubtle,
        },
      },
      '(prefers-reduced-motion: reduce)': { transition: 'none' },
    },
  },
  variants: {
    active: {
      true: {
        background: vars.onMedia.surface,
      },
      false: {},
    },
    primary: {
      true: {
        background: vars.onMedia.surfaceSubtle,
        fontWeight: vars.typography.weight.semibold,
      },
      false: {},
    },
    iconOnly: {
      true: {
        padding: vars.spacing['2'],
      },
      false: {
        padding: `${vars.spacing['2']} ${vars.spacing['2']}`,
      },
    },
  },
  defaultVariants: { active: false, primary: false, iconOnly: false },
});

export const navIcon = style({
  fontSize: vars.typography.size.xl,
  display: 'inline-flex',
});

export const srOnly = style({
  position: 'absolute',
  width: '1px',
  height: '1px',
  padding: 0,
  margin: 0,
  overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
  border: 0,
});
