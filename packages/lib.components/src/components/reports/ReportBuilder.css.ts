import { style } from '@vanilla-extract/css';
import { media } from '../../styles/breakpoints';
import { vars } from '../../styles/theme.css';

export const layout = style({
  display: 'grid',
  gridTemplateColumns: '1fr 2fr',
  gap: '16px',
  alignItems: 'start',
  '@media': {
    [media.down('md')]: {
      gridTemplateColumns: '1fr',
    },
  },
});

export const sidebar = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '12px',
});

export const widgetRow = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  padding: '8px 12px',
  border: `1px solid ${vars.border.color.muted}`,
  borderRadius: '6px',
  background: vars.background.surface,
  fontSize: '13px',
  '@media': {
    [media.down('md')]: {
      gap: '8px',
    },
  },
});

export const buttonRow = style({
  display: 'flex',
  gap: '8px',
  marginTop: '12px',
});

export const columnsBar = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  padding: '8px 12px',
  border: `1px solid ${vars.border.color.muted}`,
  borderRadius: '8px',
});

export const columnsLabel = style({
  fontSize: '13px',
});

export const columnsButtons = style({
  display: 'flex',
  gap: '4px',
});

export const columnsButton = style({
  padding: '4px 10px',
  border: `1px solid ${vars.border.color.muted}`,
  borderRadius: '4px',
  background: 'transparent',
  color: 'inherit',
  cursor: 'pointer',
  '@media': {
    [media.down('md')]: {
      minWidth: vars.size.touchTarget,
      minHeight: vars.size.touchTarget,
    },
  },
});

export const columnsButtonActive = style({
  background: vars.colors.primary,
  color: '#fff',
});

export const widgetsHeading = style({
  fontSize: '13px',
  margin: '8px 0',
});

export const widgetsList = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '4px',
});

export const widgetMeta = style({
  fontSize: vars.typography.size.xs,
  color: '#6b7280',
});

export const widgetActions = style({
  display: 'flex',
  gap: '4px',
});

// Move up / move down / remove: 44px tap targets on narrow screens.
export const widgetActionButton = style({
  '@media': {
    [media.down('md')]: {
      minWidth: vars.size.touchTarget,
      minHeight: vars.size.touchTarget,
    },
  },
});

export const saveButton = style({
  marginLeft: 'auto',
});

export const actionButton = style({
  '@media': {
    [media.down('md')]: {
      minHeight: vars.size.touchTarget,
    },
  },
});

export const emptyPreview = style({
  border: `1px dashed ${vars.border.color.muted}`,
  borderRadius: '8px',
  padding: '40px',
  textAlign: 'center',
  color: '#6b7280',
});
