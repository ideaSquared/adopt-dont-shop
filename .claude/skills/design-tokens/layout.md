# Layout, sizing and hierarchy

The token rules say which values exist. These rules sit above them: how to arrange a view so the
reader sees what matters first. Spacing, type and colour choices live in `SKILL.md`,
`typography.md` and `colour.md`.

| Element                    | Convention                                                             |
| -------------------------- | ---------------------------------------------------------------------- |
| Reading text               | `maxWidth: '65ch'` (`70ch` for long articles)                          |
| Page container             | `<Container>` from `lib.components`, `size` `sm` to `xl`, `lg` default |
| Form or single-column page | `<Container size="md">` (768px)                                        |
| Dashboard or card grid     | `<Container size="xl">` (1280px)                                       |
| Input and button in a row  | Same height. Check it: `md` Button is 32px, `md` Input is 40px         |
| Touch target               | At least 44 by 44 CSS px                                               |
| Icon beside text           | `1em` square, so it tracks the text size                               |

Rules:

- **Align to a few shared edges.** Headings, body text, form fields and card edges in one view
  share the same left edge, and the right edge too where there is one. A stray indent reads as a
  mistake, so fix it by moving the element, not by adding a margin.
- **Left-align text; centre only short standalone content.** Centre a hero line, an empty-state
  message or a single button. Never centre paragraphs, form labels or anything that wraps to
  more than two lines.
- **Cap the width of reading content and pages.** Use `<Container>` for the page and `65ch` for
  prose, as in `typography.md`. A full-width table or card grid may use `size="xl"`; text may not.
- **Use `grid` and `gap` for card lists.** Write `repeat(auto-fit, minmax(<min>, 1fr))` with a
  `gap` from `vars.spacing`, and let the browser pick the column count. Do not write a column
  count per breakpoint.
- **Write base styles for small screens, then add with `media.up()`.** The unprefixed rule is
  the phone layout: one column, stacked, full width. Each `media.up()` adds a feature. Avoid
  `media.down()` for new code, which makes desktop the default.
- **One focal point per view.** The most important thing, usually the primary action or the page
  title, is the largest, boldest or most coloured element. Use one `primary` button per view.
  If two things compete, one of them is the wrong size.
- **De-emphasise instead of amplifying.** Make secondary content quieter (`vars.text.secondary`,
  `sm`, `normal` weight, ghost or outline button) rather than making the primary thing louder.
  If everything is bold or coloured, nothing stands out.
- **Size controls as a set.** Inputs, selects and buttons in the same row have the same height.
  The size keys do not guarantee it today (`md` Button is 32px, `md` Input is 40px), so check
  the rendered row. Every tap target is at least 44 by 44px. Where a visible control
  is smaller, extend the hit area with padding or `minHeight: '44px'`, not a bigger look.
- **Match icon size to its text.** Size an icon `1em` so it scales with the label, and gap it
  with `vars.spacing['1']`. An icon-only button still needs the 44px target and an accessible
  name.
- **Density may change, the scale may not.** Admin tables and lists can use `'1'` and `'2'`
  where public pages use `'3'` and `'4'`. Both stay on the spacing scale, and rows keep the
  same padding from top to bottom.
- **Design the empty, loading and error states too.** Use `EmptyState`, `ErrorState` and the
  `Skeleton` family so the page keeps the same container, width and rhythm as the filled state.
  A skeleton matches the real layout, so nothing jumps when data arrives.
- **Let content set height.** Do not fix `height` on text containers: translations, larger user
  fonts and long names overflow. Use `minHeight`, padding and `gap`. Fixed height is for
  controls, images (with `aspectRatio`) and icons.

```typescript
export const list = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(16rem, 1fr))', //  browser picks the columns
  gap: vars.spacing['3'], //                                      phone: tighter
  '@media': {
    [media.up('md')]: { gap: vars.spacing['5'] }, //              add space on wider screens
  },
});

export const summary = style({
  maxWidth: '65ch', //                                        reading width
  color: vars.text.secondary, //                              quieter than the title
  fontSize: vars.typography.size.sm,
});
```
