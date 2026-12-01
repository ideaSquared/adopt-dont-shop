# Choosing typography values

The token rule says which values exist. These rules say which one to pick. Type shows
hierarchy: the reader should see what to read first from size, weight and colour together.

The size scale (`vars.typography.size`). It is not one ratio: steps run from about 1.11 to 1.33,
so pick by role, not by counting steps.

| Key            | Size         | Use for                                               |
| -------------- | ------------ | ----------------------------------------------------- |
| `xs`           | 12px         | Captions, badges, legal text, form hints (never body) |
| `sm`           | 14px         | Secondary text, table cells, labels, helper text      |
| `base`         | 16px         | Default. Body text, inputs, buttons                   |
| `lg`, `xl`     | 18px, 20px   | Lead paragraph (`lg`), card title (`xl`)              |
| `2xl`, `3xl`   | 24px, 30px   | Subsection heading (`2xl`), section heading (`3xl`)   |
| `4xl`          | 36px         | Page title (matches the global `h1`)                  |
| `5xl` to `7xl` | 48px to 72px | Display: hero and landing bands only, one per page    |

Rules:

- **Pick the size by role, then stop.** A view uses four or five sizes, such as `sm`, `base`,
  `xl`, `3xl` and `4xl`. Adding a sixth means two roles look the same or the page has too many
  roles.
- **Skip steps for contrast.** Adjacent sizes (`base` and `lg`) look like a mistake, not a
  hierarchy. Move at least two keys between levels you want read as different.
- **Two weights per view.** Use `normal` for text and `semibold` for emphasis and headings.
  Leave `light` alone, since thin strokes fail at small sizes, and keep `bold` for the global
  `h1` and `h2`. `medium` is for buttons and labels only.
- **Build hierarchy from size, weight and colour together.** Do not rely on size alone. A
  secondary line is smaller or lighter and uses `vars.text.secondary` or `vars.text.muted`.
  Colour is still contrast-checked: `tertiary` equals `secondary` today, and `muted` is for
  hints only, never for text the user must read.
- **Tighter line height as text gets bigger.** Body and small text use `normal` (1.5), or
  `relaxed` (1.625) for long reading. Headings use `tight` (1.25), display sizes `none` (1).
  Never use `loose` (2) for running text.
- **Keep body lines near 65 characters.** Cap paragraphs with `maxWidth: '65ch'` rather than
  letting them fill a wide panel. Lines past about 80 characters are hard to track.
- **Letter spacing follows size.** Large headings and display text take `tight` (-0.025em);
  the global heading rule already does this. Uppercase labels and small caps take `wide` or
  `wider`. Body text stays at `normal`, and `tighter` and `widest` are rarely right.
- **Families have jobs.** `sans` (Inter) for all UI and body text, `display` (Fredoka) for the
  wordmark and `h1` to `h6` only, `mono` for code, ids and tabular figures. `serif` has no
  default role: do not use it without a design decision.

```typescript
import { style } from '@vanilla-extract/css';
import { vars } from '../../styles/theme.css';

export const cardTitle = style({
  fontFamily: vars.typography.family.display,
  fontSize: vars.typography.size.xl,
  fontWeight: vars.typography.weight.semibold,
  lineHeight: vars.typography.lineHeight.tight,
  letterSpacing: vars.typography.letterSpacing.tight,
  color: vars.text.primary,
});

export const cardMeta = style({
  fontSize: vars.typography.size.sm,
  lineHeight: vars.typography.lineHeight.normal,
  color: vars.text.secondary,
});
```
