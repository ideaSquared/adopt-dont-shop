import { style } from '@vanilla-extract/css';
import { vars } from '@adopt-dont-shop/lib.components/theme';

// Single page standard: every authenticated page is a
// vertical stack with one gap between the PageHeader and each block below it.
// maxWidth/margin/padding are reset so it can also override Container.
export const pageStack = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['5'],
  width: '100%',
  maxWidth: 'none',
  margin: 0,
  padding: 0,
});

// The title/subtitle block at the top of every page, framed like a Card. Any
// header actions sit left-aligned under the subtitle, not in the far corner.
export const pageHeaderCard = style({
  display: 'grid',
  justifyItems: 'start',
  gap: vars.spacing['3'],
  padding: `${vars.spacing['4']} ${vars.spacing['5']}`,
  background: vars.background.surface,
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.xl,
});
