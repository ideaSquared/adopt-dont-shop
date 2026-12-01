---
name: design-tokens
description: >
  Design token rules for styling React components with vanilla-extract. Apply when
  writing or modifying any .css.ts file, component style, theme reference, or visual
  property like color, spacing, typography, border, or shadow.
---

# Design Tokens

The platform uses **vanilla-extract** (`*.css.ts`) for all component styling. Theme
values come from `vars` exported by `lib.components/src/styles/theme.css.ts`. See
`DESIGN_TOKENS.md` for the canonical token list.

**Core rule:** never hardcode visual values. Always reference `vars.*`. This is
how the three themes (`light`, `normal`, `dark`) stay consistent and WCAG AA.

## Import once, use everywhere

```typescript
// At the top of every *.css.ts file
import { style } from '@vanilla-extract/css';
import { vars } from '../../styles/theme.css'; // adjust path per directory depth
```

For variant-driven styles, also import `recipe`:

```typescript
import { recipe } from '@vanilla-extract/recipes';
```

## Available token categories

| Category      | Path                                               | Examples                                                                                                                                                                              |
| ------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Brand colours | `vars.colors.*`                                    | `primary`, `primaryHover`, `secondary`, `danger`, `success`, `warning`, `info`                                                                                                        |
| Color states  | `vars.colors.{name}Hover`, `{name}Active`          | `vars.colors.primaryHover`                                                                                                                                                            |
| Color subtle  | `vars.colors.{name}BgSubtle`, `{name}BorderSubtle` | `vars.colors.primaryBgSubtle`                                                                                                                                                         |
| On media      | `vars.onMedia.*`                                   | `text`, `textMuted`, `surfaceSubtle`, `surface`, `scrimSubtle`, `scrim`, `scrimStrong` — fixed, never flip by theme                                                                   |
| Brand fixed   | `vars.brandFixed.*`                                | `primary`, `primaryHover`, `primaryActive`, `primaryDeep`, `accentGold` — fixed roses for fixed-colour bands                                                                          |
| Chart series  | `vars.chart['1'…'8']`                              | categorical data colours; in SVG use `style={{ fill }}`                                                                                                                               |
| Sizes         | `vars.size.*`                                      | `touchTarget` (44px), `topNav` (56px), `bottomNav` (56px)                                                                                                                             |
| Text          | `vars.text.*`                                      | `primary`, `secondary`, `tertiary`, `muted`, `inverse`, `disabled`, `link`                                                                                                            |
| Background    | `vars.background.*`                                | `body`, `surface`, `muted`, `inverse`, `overlay`, `disabled`, `danger`, `success`, `warning`, `info`                                                                                  |
| Border        | `vars.border.*`                                    | `radius.{sm,base,lg,xl,'2xl',pill}`, `color.{default,muted,strong,focus,danger,...}`, `width.{thin,base,thick}`, `focusOffset`                                                        |
| Spacing       | `vars.spacing['{0,1,2,3,...8}']`                   | **string keys**, e.g. `vars.spacing['4']`                                                                                                                                             |
| Typography    | `vars.typography.*`                                | `size.{xs,sm,base,lg,...,7xl}`, `weight.{light,normal,medium,semibold,bold}`, `family.{sans,serif,display,mono}`, `lineHeight.{none,tight,...}`, `letterSpacing.{tighter,...,widest}` |
| Shadows       | `vars.shadows.*`                                   | `none`, `sm`, `base`, `lg`, `xl`, `inner`, `focus`, `focusDanger`                                                                                                                     |
| Animations    | `vars.animations.*`                                | `duration.{instant,fast,normal,slow,slower,loopFast,loop,loopSlow,drift}`, `easing.{linear,easeIn,...,smooth}`                                                                        |
| Transitions   | `vars.transitions.*`                               | `none`, `fast`, `base`, `slow`                                                                                                                                                        |
| Z-index       | `vars.zIndex.*`                                    | `base`, `docked`, `dropdown`, `modal`, `tooltip`                                                                                                                                      |

The full list lives in `lib.components/src/styles/theme.css.ts`. If you need a
token that doesn't exist, add it there rather than hardcoding.

## What this looks like

```typescript
// MyCard.css.ts
import { style } from '@vanilla-extract/css';
import { vars } from '../../styles/theme.css';

export const card = style({
  backgroundColor: vars.background.surface,
  color: vars.text.primary,
  padding: vars.spacing['4'],
  borderRadius: vars.border.radius.base,
  border: `${vars.border.width.thin} solid ${vars.border.color.muted}`,
  boxShadow: vars.shadows.sm,
  transition: `box-shadow ${vars.transitions.fast}`,
  selectors: {
    '&:hover': {
      boxShadow: vars.shadows.lg,
    },
  },
  '@media': {
    '(prefers-reduced-motion: reduce)': {
      transition: 'none',
    },
  },
});
```

## What NOT to write

```typescript
// BAD — hex literal. Breaks dark theme, fails contrast audits
backgroundColor: '#FFFFFF',

// BAD — magic spacing value
padding: '16px',

// BAD — named colour
color: 'red',

// BAD — rgba with embedded values
border: '1px solid rgba(0, 0, 0, 0.1)',

// BAD — inline style attribute with literal
<div style={{ color: '#333', marginTop: 12 }} />
```

Any of these in a PR is a regression. The themes only work if every paint goes
through `vars`.

## Spacing keys are strings

Spacing keys are quoted strings, not numbers — this is a vanilla-extract gotcha:

```typescript
padding: vars.spacing['4'],       // ✓
padding: vars.spacing[4],         // ✗  TypeScript error
padding: `${vars.spacing['2']} ${vars.spacing['4']}`,  // ✓ for shorthand
```

## Choosing a spacing value

The token rule says which values exist. These rules say which one to pick. Spacing shows
structure: things that belong together sit closer than things that do not.

The scale (there is no 12px step):

| Key          | Size       | Use for                                                          |
| ------------ | ---------- | ---------------------------------------------------------------- |
| `'1'`        | 4px        | Icon to its label, badge insets, text to its helper text         |
| `'2'`        | 8px        | Label to input, buttons in a row, items in a tight list          |
| `'3'`        | 16px       | Default. Fields in a form, items in a list, compact card padding |
| `'4'`        | 24px       | Card and panel padding, between groups inside a card             |
| `'5'`        | 32px       | Between cards or blocks in a section, modal padding              |
| `'6'`        | 48px       | Between sections of a page                                       |
| `'7'`, `'8'` | 64px, 96px | Page-level bands: hero, landing sections, empty states           |

Rules:

- **Inside is smaller than outside.** The gap between items in a group is smaller than the
  gap between that group and the next one, and a container's padding is at least as big as
  the gap between its children. A card with `'4'` padding uses `'3'` or less between its
  rows, never `'5'`.
- **One step per level.** Each level of nesting moves at least one step on the scale. Two
  adjacent levels with the same value read as one flat list.
- **Headings bind downward.** A heading has more space above it than below it, so it reads
  as the start of what follows: `'5'` above, `'2'` below, for example.
- **The parent owns the space.** Put `gap` on the flex or grid parent. Do not put margins
  on the children, and never put an outer margin on a reusable component's root: the
  component cannot know where it will be placed.
- **Wider than tall on controls.** Buttons, inputs, chips and table cells take more
  horizontal padding than vertical, about double: `'2'` by `'4'`.
- **Repeat the same value for the same relationship.** Every card on a page has the same
  padding and every form has the same field gap. A different value says "this is
  different", so use one only when it is.
- **Shrink outer space first on small screens.** Below `md`, drop page and section spacing
  by one or two steps. Leave the inner spacing (`'1'` to `'3'`) alone, and keep touch
  targets at their size.
- **Stay on the scale.** No `calc()` between two tokens, no negative margins to pull
  things together. If a layout seems to need an in-between value, the grouping is usually
  wrong: change the structure, not the number.

```typescript
export const section = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['5'], //                between cards
});

export const card = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['3'], //                between rows: smaller than the padding
  padding: vars.spacing['4'],
});

export const field = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.spacing['2'], //                label to input: tighter again
});
```

## Choosing other values

Spacing is covered above. For every other property, read the matching file in this
directory before you pick a token:

| Styling                                      | Read                             |
| -------------------------------------------- | -------------------------------- |
| Font size, weight, line height, family       | [`typography.md`](typography.md) |
| Backgrounds, text colours, accent, 60/30/10  | [`colour.md`](colour.md)         |
| Shadows and `zIndex`                         | [`elevation.md`](elevation.md)   |
| Border radius, width and colour              | [`borders.md`](borders.md)       |
| Transitions and animations                   | [`motion.md`](motion.md)         |
| Page width, grids, alignment, control sizing | [`layout.md`](layout.md)         |

Those files describe the target. Some shared components predate them (for example
`transition: all`, hand-written shadows): treat those as debt, not as precedent, and do
not "fix" them in an unrelated change.

## Variants — use `recipe`

For components with discrete states (variant, size, tone), use
`@vanilla-extract/recipes`:

```typescript
import { recipe } from '@vanilla-extract/recipes';
import { vars } from '../../styles/theme.css';

export const button = recipe({
  base: {
    fontFamily: vars.typography.family.sans,
    borderRadius: vars.border.radius.base,
    border: 'none',
    cursor: 'pointer',
    transition: `background-color ${vars.transitions.fast}`,
  },
  variants: {
    variant: {
      primary: { backgroundColor: vars.colors.primary, color: vars.text.inverse },
      secondary: { backgroundColor: vars.colors.secondary, color: vars.text.inverse },
      danger: { backgroundColor: vars.colors.danger, color: vars.text.inverse },
    },
    size: {
      sm: {
        padding: `${vars.spacing['1']} ${vars.spacing['2']}`,
        fontSize: vars.typography.size.sm,
      },
      md: {
        padding: `${vars.spacing['2']} ${vars.spacing['4']}`,
        fontSize: vars.typography.size.base,
      },
      lg: {
        padding: `${vars.spacing['3']} ${vars.spacing['6']}`,
        fontSize: vars.typography.size.lg,
      },
    },
  },
  defaultVariants: { variant: 'primary', size: 'md' },
});
```

In the component:

```typescript
import { clsx } from 'clsx';
import * as styles from './Button.css';

<button className={clsx(styles.button({ variant, size }), className)}>
```

## Pseudo-selectors and media queries

```typescript
export const link = style({
  color: vars.colors.primary,
  textDecoration: 'underline',
  selectors: {
    '&:hover': { color: vars.colors.primaryHover },
    '&:focus-visible': {
      outline: `${vars.border.width.thick} solid ${vars.colors.primary}`,
      outlineOffset: vars.spacing['1'],
    },
  },
  '@media': {
    '(prefers-reduced-motion: reduce)': { transition: 'none' },
  },
});
```

## Breakpoints

Never put `vars.breakpoints.*` in a media query: it is a theme-contract CSS variable and
`var()` is invalid inside a media condition, so the rule silently never matches. Use the
static values from `lib.components` (`xs` 480, `sm` 640, `md` 768, `lg` 1024, `xl` 1280, `2xl` 1536 px):

```typescript
import { media } from '@adopt-dont-shop/lib.components/theme'; // or the package root

export const header = style({
  display: 'flex',
  '@media': {
    [media.down('md')]: { flexDirection: 'column' }, // screen and (max-width: 768px)
    [media.up('lg')]: { gap: vars.spacing['5'] }, //     screen and (min-width: 1024px)
  },
});
```

`up` and `down` both include the breakpoint width: use one direction per component. Do not
hard-code `768px`, `769px`, `480px` and friends.

## Dark mode

`vars` already resolves to the correct theme via the vanilla-extract theme
class that `ThemeProvider` puts on `<html>`. You don't need to write `@media (prefers-color-scheme: dark)` blocks —
the theme tokens themselves swap. If a token looks wrong in dark mode, fix the
token definition in `theme.css.ts`, not the component.

## When you genuinely need a literal

Sometimes you need a literal for a non-themed thing (a fixed-size SVG dimension,
an `0` line-height for an inline icon). That's fine — but ask first whether a
token would fit. Literals creep into a codebase one at a time and rot the theme.

## Inline styles

Avoid `style={...}` props for visual properties. Use vanilla-extract. The one
exception: dynamic values that genuinely come from data at runtime (e.g. a
percentage-width progress bar):

```typescript
<div style={{ width: `${percent}%` }} className={styles.progressFill} />
```

The colour, padding, and border on that progress bar still come from the
`.css.ts` file.

## Common mistakes

- Hardcoding hex/rgb/named colours instead of `vars.colors.*`
- Magic `px` values (`padding: '16px'`) instead of `vars.spacing[...]`
- Spacing between groups that is no bigger than the spacing inside them, or margins on
  children where `gap` on the parent would do — see "Choosing a spacing value"
- Using a number key for spacing (`vars.spacing[4]`) instead of `vars.spacing['4']`
- Importing from `../styles/theme` instead of `../../styles/theme.css` — the
  `.css` suffix is required for vanilla-extract to resolve correctly
- `styled-components` patterns or `className={'btn btn-primary'}` — this project
  uses vanilla-extract exclusively
- `vars.breakpoints.*` inside `@media` (invalid) — use `media.up()` / `media.down()`
- Forgetting `prefers-reduced-motion` on transitions — fails the a11y skill
- `outline: none` on focus — replace with a visible outline using token values
- Re-declaring theme values locally instead of adding them to `theme.css.ts`

Canonical doc: [`DESIGN_TOKENS.md`](../../../DESIGN_TOKENS.md) (source of truth: `packages/lib.components/src/styles/theme.css.ts`).
