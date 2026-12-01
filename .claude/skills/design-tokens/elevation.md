# Choosing shadow and layer values

A shadow says "this floats above the page", and `zIndex` says what wins when floating things
overlap. Pick both from how high the element sits, not from how it should look.

| Layer                 | Shadow                 | `zIndex`          | Examples                         |
| --------------------- | ---------------------- | ----------------- | -------------------------------- |
| Flat page content     | `none`                 | `base` (0)        | Page body, `outlined` Card, rows |
| Resting control, card | `sm` (control), `base` | `base`            | Button, default Card, Avatar     |
| Raised, hovered card  | `lg` (one above rest)  | `base`            | Clickable Card on hover          |
| Sticky bar            | `sm` or `none`         | `sticky` (1100)   | Header, SanctionBanner           |
| Dropdown, menu        | `base` to `lg`         | `dropdown` (1000) | DropdownMenu                     |
| Backdrop              | none                   | `overlay` (1300)  | Mobile nav scrim                 |
| Modal, drawer         | `xl`                   | `modal` (1400)    | Modal, NavSidebar on mobile      |
| Popover in a modal    | `lg`                   | `popover` (1500)  | SelectInput list                 |
| Toast                 | `lg`                   | `toast` (1700)    | Toast, Toaster                   |
| Tooltip               | `base`                 | `tooltip` (1800)  | Tooltip, DateTime hover          |

Rules:

- **A higher layer gets a larger shadow.** Shadow size is the height cue: `sm`, `base`, `lg`,
  `xl`, in that order. An element must never have a bigger shadow than the layer it covers.
- **Separate a surface with a shadow or a border, rarely both.** `outlined` Card uses the
  border and `none`; default Card uses a shadow. Stacking both makes the edge look heavy.
- **Hover raises by one step only.** `base` becomes `lg`; do not jump to `xl`, which is the
  modal level. Wrap the transition in `prefers-reduced-motion: reduce` so it does not animate.
- **`inner` is for wells only.** Use it for inset surfaces such as a pressed control or a
  recessed input track. Never on a card, and never combined with an outer shadow.
- **`focus` and `focusDanger` are focus rings, not elevation.** Apply them on `:focus-visible`
  or an invalid field. Do not use them to highlight or select an item.
- **Dark theme shadows are weak.** They are darker but vanish on dark surfaces, so the edge
  must also come from `vars.background.surface` vs `muted` or a `vars.border.color.*` line.
- **Never hand-write `box-shadow` or a numeric `zIndex`.** `'0 4px 6px rgba(...)'`, `10`,
  `'1000'` and `9999` all bypass the themes. If no token fits, the layer is probably wrong.
- **Pick `zIndex` by role, not "one more than the thing below".** Ask what the element is
  (dropdown, modal, toast) and use that token. Never add `+ 1`; reorder the DOM instead.
- **Backdrops use `vars.background.overlay`.** It is tuned per theme (0.5 light, 0.7 dark).
  Give the scrim `zIndex.overlay` and the panel above it `zIndex.modal`.

```typescript
export const card = style({
  background: vars.background.surface,
  boxShadow: vars.shadows.base,
  transition: `box-shadow ${vars.transitions.base}`,
  selectors: { '&:hover': { boxShadow: vars.shadows.lg } },
  '@media': { '(prefers-reduced-motion: reduce)': { transition: 'none' } },
});

export const menu = style({
  position: 'absolute',
  background: vars.background.surface,
  boxShadow: vars.shadows.lg,
  zIndex: vars.zIndex.dropdown,
});
```
