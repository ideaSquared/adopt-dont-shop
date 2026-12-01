# Choosing colour values

The token rule says which colours exist. These rules say which one to pick. Colour shows
hierarchy and meaning, so most of the screen stays quiet and the colour that is left means
something. Aim for roughly 60% neutral, 30% secondary surface, 10% accent.

| Share | Token                                                   | Use for                                          |
| ----- | ------------------------------------------------------- | ------------------------------------------------ |
| 60%   | `vars.background.body`                                  | Page background and the open space on it         |
| 30%   | `vars.background.surface`, `vars.background.muted`      | Cards, panels, sidebars, table headers, inputs   |
| 30%   | `vars.border.color.default`, `muted`, `strong`          | Dividers and outlines of those surfaces          |
| 10%   | `vars.colors.primary` (`primaryHover`, `primaryActive`) | The main action, selected state, focus ring      |
| Text  | `vars.text.primary`                                     | Headings and body copy                           |
| Text  | `vars.text.secondary`, `tertiary`                       | Supporting copy, captions, metadata              |
| Text  | `vars.text.muted`                                       | Placeholders and decorative hints only           |
| Text  | `vars.text.disabled`                                    | Disabled controls (exempt from contrast)         |
| Text  | `vars.text.inverse`                                     | Text on `primary` fills and `background.inverse` |
| Text  | `vars.text.link`, `linkHover`                           | Inline links only                                |

Rules:

- **Count by area, not by item.** The 60% is the body plus the space around content, the 30% is
  every surface sitting on it, and the 10% is only what the user can act on. A pale
  `primaryBgSubtle` panel is a surface, so do not let tints creep into the accent share.
- **One primary action per view.** Only one `vars.colors.primary` fill is visible at a time.
  Other actions use a bordered or text style, so the eye knows where to go next.
- **Accent means "you can act here".** Use `primary`, `link` and `border.color.focus` for
  things that are clickable, selected or focused. Never colour a heading, icon or divider
  with `primary` just for decoration.
- **Semantic colours keep their meaning.** `danger` is for errors and destructive actions,
  `success` for completed states, `warning` for caution, `info` for neutral notices. Do not
  use `success` green as a second brand colour or `danger` red because it looks strong.
- **Tint for callouts, strong for fills.** Build alerts and badges from `background.<role>` and
  `border.color.<role>`, which flip in the dark theme, and keep the message in `text.primary`.
  Colour the icon with `colors.<role>`. Reserve the strong `colors.<role>` for buttons and icons.
- **Hover and active step darker, never a new hue.** Use `primaryHover` and `primaryActive`
  (or the same suffixes on a role) for `:hover` and `:active`. Do not set opacity or a
  `filter` to fake a state.
- **Borders come from `border.color.*`.** Use `default` for cards and inputs, `muted` for
  dividers inside a surface, `strong` for emphasis, `focus` for focus, and a role colour for
  validation. Do not use a `gray[n]` step for a border; the dark theme will not flip it.
- **Never carry meaning by colour alone.** Pair a red or green state with an icon or a word
  ("Error:", "Approved"). Required fields, errors, and status chips must read in greyscale.
- **Pair text and background from the same family.** Use `text.*` on `background.body`,
  `surface` and `muted`, and `text.inverse` on `primary`. Text must reach 4.5:1 (3:1 for large
  text and icons) in light, normal and dark. Avoid `text.muted` for anything the user must read,
  and avoid `text.success`, `warning` or `info` as body text on a light surface.
- **Reference the theme, never `gray[n]` or a hex.** `gray` does not flip in dark mode.
  Only use it for a fixed decoration, such as a skeleton shimmer, and only with a reason.

```typescript
export const card = style({
  backgroundColor: vars.background.surface, //          the 30%: sits on the body
  border: `${vars.border.width.thin} solid ${vars.border.color.default}`,
  color: vars.text.primary,
});

export const submit = style({
  backgroundColor: vars.colors.primary, //              the 10%: one per view
  color: vars.text.inverse,
  ':hover': { backgroundColor: vars.colors.primaryHover },
  ':active': { backgroundColor: vars.colors.primaryActive },
});

export const errorNote = style({
  backgroundColor: vars.background.danger, //           tinted callout; add an icon in JSX
  border: `${vars.border.width.thin} solid ${vars.border.color.danger}`,
  color: vars.text.primary,
});
```
