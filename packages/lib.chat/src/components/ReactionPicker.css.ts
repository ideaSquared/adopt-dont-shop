import { style, styleVariants } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

export const pickerTrigger = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '28px',
  height: '28px',
  flexShrink: 0,
  borderRadius: '50%',
  border: 'none',
  background: 'transparent',
  cursor: 'pointer',
  fontSize: '1rem',
  // Hover-capable pointers reveal the trigger on hover or keyboard focus; on
  // touch screens there is no hover, so it is always shown at a 44px target.
  opacity: '0',
  transition: 'opacity 0.15s ease, background 0.15s ease',
  color: vars.text.secondary,
  selectors: {
    '&:hover': {
      background: vars.background.surface,
      opacity: '1',
    },
    '&:focus-visible': {
      background: vars.background.surface,
      opacity: '1',
    },
  },
  '@media': {
    '(hover: none)': {
      opacity: '0.7',
    },
    '(pointer: coarse)': {
      width: vars.size.touchTarget,
      height: vars.size.touchTarget,
    },
  },
});

export const pickerWrapper = style({
  position: 'relative',
  display: 'flex',
  alignItems: 'center',
});

export const pickerPopover = styleVariants({
  above: {
    position: 'absolute',
    bottom: '100%',
    left: '50%',
    transform: 'translateX(-50%)',
    zIndex: '100',
    background: vars.background.body,
    border: `1px solid ${vars.border.color.muted}`,
    borderRadius: '24px',
    padding: '0.25rem 0.375rem',
    display: 'flex',
    gap: '0.125rem',
    boxShadow: '0 4px 12px rgba(0, 0, 0, 0.15)',
    marginBottom: '0.25rem',
  },
  below: {
    position: 'absolute',
    top: '100%',
    left: '50%',
    transform: 'translateX(-50%)',
    zIndex: '100',
    background: vars.background.body,
    border: `1px solid ${vars.border.color.muted}`,
    borderRadius: '24px',
    padding: '0.25rem 0.375rem',
    display: 'flex',
    gap: '0.125rem',
    boxShadow: '0 4px 12px rgba(0, 0, 0, 0.15)',
    marginTop: '0.25rem',
  },
});

export const emojiButton = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '32px',
  height: '32px',
  borderRadius: '50%',
  border: 'none',
  background: 'transparent',
  cursor: 'pointer',
  fontSize: '1.125rem',
  transition: 'all 0.15s ease',
  selectors: {
    '&:hover': {
      background: vars.background.surface,
    },
    '&:active': {
      transform: 'scale(0.9)',
    },
  },
  '@media': {
    // 44px on touch screens; the desktop size is unchanged.
    '(pointer: coarse)': { width: vars.size.touchTarget, height: vars.size.touchTarget },
    // Grow only where a pointer can hover: on touch it would stick after a tap.
    '(hover: hover)': {
      selectors: { '&:hover': { transform: 'scale(1.2)' } },
    },
  },
});
