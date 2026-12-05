import { style } from '@vanilla-extract/css';

import { vars } from '../../../styles/theme.css';

export const clickableTime = style({
  cursor: 'pointer',
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
});

export const clocksContainer = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '8px',
});

export const clockContainer = style({
  padding: vars.spacing['2'],
});

// The same surface and text pairing as Tooltip: text.primary behind background.body text, which
// clears WCAG AA in every theme (see DateTime.styles.test.ts).
export const tooltipContent = style({
  backgroundColor: vars.text.primary,
  color: vars.background.body,
  padding: vars.spacing['2'],
  borderRadius: vars.border.radius.lg,
  boxShadow: vars.shadows.base,
  fontSize: vars.typography.size.sm,
  zIndex: vars.zIndex.tooltip,
});

export const tooltipArrow = style({
  fill: vars.text.primary,
});
