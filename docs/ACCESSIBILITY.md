# Accessibility

_The accessibility hub for the frontend: the WCAG target, theme/contrast variants, how a11y is
tested today, and where the authoring rules live. For component-authoring rules, load the
[`accessibility` skill](../.claude/skills/accessibility/SKILL.md)._

## Target

WCAG 2.1 **AA** across all three apps. There is no formal external audit artefact; conformance is
maintained through the authoring rules in the `accessibility` skill, role-based tests, and the manual
screen-reader runbook below.

## Theme variants and contrast

The platform ships three theme variants — `light`, `normal` (the warm-cream default), and `dark`.
All three meet WCAG AA for text and UI contrast on their default surfaces, verified by the design
tokens in `packages/lib.components/src/styles/`.

| Theme    | Surface         | Text on surface | Contrast posture |
| -------- | --------------- | --------------- | ---------------- |
| `light`  | `#FFFFFF`       | gray-900        | WCAG AA          |
| `normal` | `#FAF7F2` cream | gray-900        | WCAG AA          |
| `dark`   | `#0F172A` navy  | gray-100        | WCAG AA          |

### How users switch themes

Each app's settings page (the shared `AccountSettings` from `lib.account`) has a _Theme_ row with
three radio buttons, Light, Cosy (`normal`) and Dark:

- `app.client`: _Profile → Settings → Theme_
- `app.rescue`: _My Settings → Theme_
- `app.admin`: _Account Settings → Theme_

The choice applies immediately. The preference persists to `localStorage` under the
key `theme` (`THEME_STORAGE_KEY`) and is rehydrated on app load.

### Implementation notes

- The mode is exposed via `useTheme()` (`themeMode`, `setThemeMode`, `theme`) from
  `@adopt-dont-shop/lib.components`.
- The vanilla-extract theme class (`lightThemeClass`, `normalThemeClass`, or `darkThemeClass`) is
  applied to `<html>` along with `data-theme="<mode>"` for global style hooks and assistive tech.

### Previous high-contrast theme

A dedicated WCAG AAA high-contrast theme (white surfaces with a bright-orange focus ring) was retired
in favour of the simpler `light/normal/dark` model. Users who relied on it can combine their OS-level
high-contrast or dark-mode preference with the `dark` theme.

## Skip links

All three app shells render `<SkipLink />` (from `lib.components`) as the first focusable element,
targeting `#main-content` — `app.client` (`AppShell`), `app.rescue` (`Layout`), and `app.admin`
(`AdminLayout`). Do not remove it when editing a layout.

## Tabs

Use `Tabs` from `@adopt-dont-shop/lib.components` instead of hand-rolling `role="tablist"`. It is a
controlled component (`tabs`, `value`, `onChange`, and an `aria-label` for the tablist) that
implements the WAI-ARIA tabs pattern with automatic activation: Left/Right (wrapping) and Home/End
move focus and select, only the active tab is in the Tab order, and tabs and panels are linked with
generated `id` / `aria-controls` / `aria-labelledby`. Inactive panels stay mounted but `hidden`, so
form state survives a tab switch. See `app.rescue` `UserSettings` for hash-persisted tabs.

## Mobile and small screens

Phones are the smallest screens we support. The rules below are what new and touched styles follow;
parts of the code predate them (see the mobile audit tracked in #2055), so check a page at phone
width rather than assuming it already complies.

- **Reflow at 320 CSS px (WCAG 1.4.10).** A page must not scroll sideways at a 320px wide viewport,
  except for content that is two-dimensional by nature (a wide data table scrolls inside its own
  container). The `e2e/tests/a11y/reflow-320.spec.ts` smoke test checks a few routes.
- **Zoom.** Never set `maximum-scale` or `user-scalable=no` in the viewport meta. Size text in `rem`
  so browser text-size settings apply.
- **Touch targets.** Interactive controls are at least `vars.size.touchTarget` (44px) tall and wide
  on touch screens (WCAG 2.5.8 sets a 24px floor; 44px is our target). The shared `Button` and
  single-line form controls switch to 44px below `md` (768px): by width, not `pointer: coarse`, so a
  tablet in landscape keeps the dense desktop size. For your own controls, wrap the touch sizing in
  `@media (pointer: coarse)` if the dense desktop size has to stay on desktop.
- **Inputs.** Text inputs use at least 16px (1rem) font size, or iOS Safari zooms the page when one
  is focused.
- **Hover is not available.** Anything revealed on hover (menus, action buttons, timestamps) must
  also be reachable by tap and by keyboard focus. Put hover-only rules inside `@media (hover: hover)`
  and give touch a visible default.
- **Viewport height.** Use `100dvh`, not `100vh`, for full-height shells: on phones the browser
  toolbars make `100vh` taller than the visible screen.
- **Safe areas.** Apps that draw edge to edge (`viewport-fit=cover`, as app.client and app.rescue do) pad fixed
  and sticky bars with `env(safe-area-inset-*)` on every side that touches the screen edge.
- **Breakpoints.** Write queries with `media.up()` / `media.down()` from `lib.components/theme`, not
  literal widths (see `DESIGN_TOKENS.md`).
- **Testing.** jsdom does no layout, so none of the above is checked by the component tests; the
  axe run skips target size for the same reason. Check pages at 360 and 390px in the browser, and
  rely on the Playwright suite for sideways scroll. Its axe smoke (`e2e/tests/a11y`, WCAG 2.2 AA)
  runs in a real browser, where axe can measure target size, on the routes it visits.

## Automated and manual testing

Accessibility is enforced by:

- **Role-based RTL queries** in the app test suites (`getByRole`, `getByLabelText`) — tests assert on
  the accessible tree rather than DOM structure, which catches missing labels and roles.
- **Component axe checks** (`vitest-axe`): `packages/lib.components/src/accessibility.test.tsx`
  renders every exported `lib.components` component that has interactive UI (closed and open:
  menus, selects, dialogs, tooltips, toasts) and runs axe against the WCAG 2.2 AA tags
  (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`). It runs with the package's Vitest
  suite on every PR. jsdom does no layout, so axe skips colour contrast and target size there;
  the page-level pass below covers them. A new interactive component gets a case in that file.
- **Page-level axe smoke** (`@axe-core/playwright`, ADS-1326): `e2e/tests/a11y/` runs axe with the
  same tags against the main pages of all three apps, tagged `@smoke`, so the required
  `E2E Smoke (Playwright)` CI job fails on any new violation: app.client (home, search, a pet
  detail page, login, register, and the adopter's applications and favourites), app.rescue
  (dashboard, pets, applications, communication, settings, login) and app.admin (dashboard,
  users, rescues, pets, applications, moderation, support, login). There are no global rule
  exclusions. Violations that exist today and cannot be fixed yet are listed per rule and per page,
  each with its reason, in `e2e/tests/a11y/known-violations.ts`: burn that list down, never add
  to it to get a PR green when the fix is in reach.
- **The manual screen-reader smoke runbook**: [`docs/runbooks/screen-reader-smoke.md`](./runbooks/screen-reader-smoke.md).

## jsx-a11y lint ratchet (ADS-1326)

The root `.oxlintrc.json` runs Oxlint's `jsx-a11y` plugin with the `eslint-plugin-jsx-a11y` recommended
rule set, for `apps/*` and every `lib.*` package listed in its React override. Rules are ratcheted from
`warn` to `error` individually as their violation count reaches zero. Linting moved from ESLint to
Oxlint on 1 January 2027; the counts below are Oxlint's on that day.

- **26 rules are `error`**: the same 26 as under ESLint.
- **7 rules remain `warn`**. This is the baseline; a regression here should not silently grow.
  `jsx-a11y/anchor-is-valid` was left at `warn` because its 2 violations live in `packages/lib.auth`
  and `packages/lib.chat`:

  | Rule                                              | Violations |
  | ------------------------------------------------- | ---------- |
  | `jsx-a11y/no-noninteractive-element-interactions` | 8          |
  | `jsx-a11y/no-autofocus`                           | 8          |
  | `jsx-a11y/no-static-element-interactions`         | 7          |
  | `jsx-a11y/click-events-have-key-events`           | 3          |
  | `jsx-a11y/control-has-associated-label`           | 2          |
  | `jsx-a11y/anchor-is-valid`                        | 2          |

Differences from ESLint:

- `jsx-a11y/label-has-for` is gone. The plugin deprecated it for `jsx-a11y/label-has-associated-control`,
  which is `error` here, and Oxlint does not have it.
- `jsx-a11y/control-has-associated-label` reports 2 places where ESLint reported 31. The plugin's own
  recommended config turns this rule off; Oxlint's version is less strict.
- The two `*-element-interactions` rules list their handlers in `.oxlintrc.json`, so they check the same
  handlers as ESLint's defaults.

## Where the rules live

- [`accessibility` skill](../.claude/skills/accessibility/SKILL.md) — rules for authoring JSX,
  modals, forms, and navigation.
- [`docs/runbooks/screen-reader-smoke.md`](./runbooks/screen-reader-smoke.md) — the manual pass.
- [`DESIGN_TOKENS.md`](../DESIGN_TOKENS.md) — the contrast-checked token contract.
