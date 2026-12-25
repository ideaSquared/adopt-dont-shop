import { style } from '@vanilla-extract/css';

import { media, vars } from '@adopt-dont-shop/lib.components/theme';

export const sections = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['5'],
});

export const section = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: vars.spacing['2'],
});

export const pet = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.spacing['3'],
});

// A wrapper sizes the photo: ProgressiveImage fills its parent.
export const petPhoto = style({
  position: 'relative',
  flexShrink: 0,
  width: '7rem',
  aspectRatio: '1',
  overflow: 'hidden',
  borderRadius: vars.border.radius.lg,
  background: vars.background.muted,
});

export const petPhotoImage = style({
  display: 'block',
  width: '100%',
  height: '100%',
  objectFit: 'cover',
});

export const petDetails = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['1'],
  minWidth: 0,
  overflowWrap: 'anywhere',
});

// Staff type line breaks in the message, and fosters in the note.
export const freeText = style({
  margin: 0,
  maxWidth: '65ch',
  color: vars.text.primary,
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
});

export const replyForm = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'],
});

export const answers = style({
  display: 'grid',
  gridTemplateColumns: '1fr',
  gap: vars.spacing['2'],
  '@media': {
    [media.up('sm')]: {
      gridTemplateColumns: 'repeat(2, 1fr)',
    },
  },
});
