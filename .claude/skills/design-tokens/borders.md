# Choosing radius and border values

The token rule says which values exist. These rules say which one to pick. Radius sets how soft
an element feels, and a border marks an edge or a state, so use both sparingly and consistently.

| Element                  | Radius                 | Border width / colour                                  |
| ------------------------ | ---------------------- | ------------------------------------------------------ |
| Checkbox, tag, tiny chip | `sm` (4px)             | `thin`, `default`                                      |
| Badge, tooltip, menu     | `base` (8px)           | `thin`, `muted` or the status `*BorderSubtle` colour   |
| Button, input, select    | `base` (8px)           | `thin`, `default`; error `danger`                      |
| Alert, toast, banner     | `lg` (12px)            | `thin`, status colour (`danger`, `success`, `warning`) |
| Card, panel              | `xl` (16px)            | `thin`, `default`, or none when it has a shadow        |
| Modal, large sheet       | `xl` (16px), `2xl` max | none                                                   |
| Pill, avatar, toggle     | `pill`                 | none, or `base` ring in `vars.background.surface`      |
| Separator, row divider   | none                   | `thin`, `muted`                                        |
| Focus ring, selected     | same as the element    | `base`, `focus`                                        |

Rules:

- **An inner radius is smaller than its container's.** Aim for outer radius minus the padding
  between them, then take the nearest token, so the corners look concentric. A `xl` card with
  `'2'` padding holds a `base` thumbnail; with `'3'` padding or more, `sm` is enough.
- **Radius scales with size.** Small things get small corners and large things get large ones:
  `sm` on a checkbox, `base` on a control, `xl` on a card. A 16px radius on a 24px badge turns
  it into a pill by accident.
- **Same element, same radius, everywhere.** Take it from the shared component or from
  `control` in `components/form/control.css.ts`, not from what looks right on one page.
- **`pill` is only for pills.** Use it for pill badges, avatars, progress tracks and
  fully-rounded buttons. A card or input with `pill` is wrong; use `xl` or `base`.
- **Width follows the job.** `thin` (1px) for separators and control outlines. `base` (2px) for
  focus rings and the selected state. `thick` (4px) only for an accent edge, such as the left
  edge of a toast. Do not use `thick` to add weight.
- **Colour follows the job.** `muted` for dividers, `default` for outlines, `strong` for hover
  and stronger edges, `focus` for the focus ring, `danger` for errors, and `success`, `warning`
  and `info` for matching status. Never use a brand colour for a plain outline.
- **Borders carry state.** An error, focused or selected element changes its border, so
  decorative borders stay `muted` or are left out. If every card has a loud border, the error
  border stops standing out.
- **Separate rows once.** Divide list rows with a `thin` `muted` border on the row (none on the
  last), or with `gap` on the parent, never both. A border and a shadow rarely belong together
  either: pick the one that shows the edge, and use the shadow for raised, floating things.
- **Clip images to the container.** An image or coloured band inside a rounded container needs
  `overflow: 'hidden'` on the container or the same radius on the child, or its square corners
  poke out.

```typescript
export const card = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'],
  padding: vars.spacing['2'], //                    8px between card edge and thumbnail
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  borderRadius: vars.border.radius.xl, //           16px outer
  overflow: 'hidden',
});

export const thumbnail = style({
  borderRadius: vars.border.radius.base, //         16px - 8px padding = 8px inner
});
```
