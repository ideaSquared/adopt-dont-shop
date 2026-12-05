import { style } from '@vanilla-extract/css';
import { vars } from '../../styles/theme.css';

export const presetGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
  gap: '8px',
});

export const presetButton = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  textAlign: 'left',
  padding: '12px',
  border: `1px solid ${vars.border.color.muted}`,
  borderRadius: '8px',
  background: vars.background.surface,
  cursor: 'pointer',
  width: '100%',
});

export const presetLabel = style({
  fontSize: '13px',
});

export const presetDescription = style({
  fontSize: '12px',
  color: vars.text.tertiary,
  marginTop: '4px',
});
