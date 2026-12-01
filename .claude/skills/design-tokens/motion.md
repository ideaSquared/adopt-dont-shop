# Choosing motion values

The token rule says which values exist. These rules say which one to pick. Motion explains a
change of state: something appeared, left, moved or responded. It is never decoration.

`vars.transitions.*` are shorthands, a duration plus the `easeInOut` curve: `fast` 150ms, `base`
300ms, `slow` 500ms, `none`. Use them for a plain state change, as in
`transition: opacity ${vars.transitions.fast}`. Use `vars.animations.duration.*` (`instant` 0,
`fast` 150, `normal` 300, `slow` 500, `slower`
700ms) and `vars.animations.easing.*` separately when you need a different curve or a keyframe
`animation`. A shorthand already carries an easing, so never append a second one to it.

| Job                                    | Duration           | Easing                     |
| -------------------------------------- | ------------------ | -------------------------- |
| Hover, press, focus feedback           | `fast`             | `easeInOut`                |
| Small state change (toggle, tab, tint) | `fast`             | `easeInOut`                |
| Element enters (toast, popover, menu)  | `normal`           | `easeOut`                  |
| Element leaves                         | `fast`             | `easeIn`                   |
| Element moves on screen                | `normal`           | `easeInOut`                |
| Large surface (modal, drawer, sheet)   | `normal` to `slow` | `easeOut` in, `easeIn` out |
| Page-level change                      | `slow`             | `easeInOut`                |
| Spinner, progress, shimmer             | looping            | `linear`                   |

Rules:

- **Longer distance and bigger size take longer.** A 16px tint change is `fast`; a drawer that
  crosses half the screen is `slow`. Never use `slower` for a single element: it is for
  choreographed page-level sequences.
- **Exits are faster than entrances.** The user has already moved on when something leaves, so
  step down one duration: `normal` in, `fast` out.
- **Match the easing to the direction.** `easeOut` for entering (fast start, soft landing),
  `easeIn` for leaving, `easeInOut` for moving between two on-screen positions. `linear` is
  only for continuous things like spinners and progress; on anything else it looks mechanical.
- **No `bounce` or `elastic` on functional UI.** Buttons, forms, menus and dialogs do not
  wobble. Keep them for a rare celebratory moment, such as a successful adoption.
- **Animate `transform` and `opacity` only.** `width`, `height`, `top`, `left` and `margin`
  trigger layout every frame. Slide with `translate`, grow with `scale`, reveal with `opacity`.
- **Name the properties; never `transition: all`.** List `opacity, transform` so a later style
  change does not animate by accident. Existing `all` uses are debt, not precedent.
- **Never delay or block the user.** Input works while anything animates, and the end state is
  usable at once. If a user would wait for the motion to finish, shorten it or drop it.
- **Every motion has a reduced-motion override.** Inside `'@media'`, set `transition: 'none'` or
  `animation: 'none'` under `(prefers-reduced-motion: reduce)`. The end state must still be correct.
- **Show loading indicators only after a short delay.** Wait about 200ms before a spinner or
  skeleton appears (`animationDelay` or a timer), so fast responses do not flash.

```typescript
const enter = keyframes({
  from: { opacity: 0, transform: `translateY(calc(-1 * ${vars.spacing['2']}))` },
  to: { opacity: 1, transform: 'none' },
});

export const toast = style({
  animation: `${enter} ${vars.animations.duration.normal} ${vars.animations.easing.easeOut}`,
  '@media': { '(prefers-reduced-motion: reduce)': { animation: 'none' } },
});

export const toastClose = style({
  transition: `opacity ${vars.transitions.fast}`, // named property, shorthand carries the easing
  '@media': { '(prefers-reduced-motion: reduce)': { transition: 'none' } },
});
```
