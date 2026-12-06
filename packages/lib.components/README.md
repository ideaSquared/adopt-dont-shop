# @adopt-dont-shop/lib.components

## Purpose

The shared React component library and design system. Built with vanilla-extract
(`.css.ts`) and bundled by Vite — theme provider + tokens, foundation/layout/
form/feedback/navigation components, and shared hooks. Used by `app.client`,
`app.admin`, and `app.rescue`.

## Location in the architecture

See [`docs/README.md`](../../docs/README.md#libraries) for where the shared
libraries sit. This is the design-system leaf every app renders through; theme
tokens are exported as `vars` and consumed by app-level `.css.ts` files (see the
`design-tokens` guidance). The component catalogue is published to Storybook at
[ideasquared.github.io/adopt-dont-shop](https://ideasquared.github.io/adopt-dont-shop/)
on every push to `main` that touches this package
([`storybook.yml`](../../.github/workflows/storybook.yml)).

## Scripts

```bash
pnpm dev               # vite build --watch
pnpm build             # vite build (lib + theme bundle)
pnpm test              # Vitest (run mode)
pnpm storybook         # Storybook dev server on :6006
pnpm build-storybook   # static Storybook build
pnpm lint              # ESLint
pnpm type-check        # TypeScript type-check
```

## Public API / exports

The canonical list lives in [`src/index.ts`](src/index.ts), grouped:

- **Theme**: `ThemeProvider`, `useTheme`, `darkTheme`,
  `lightTheme`, `normalTheme`, `vars`, `THEME_STORAGE_KEY`, and the static `breakpoints` / `media.up()` /
  `media.down()` helpers for media queries (`vars.breakpoints` cannot be used in one), plus
  `media.landscapePhone` and `media.phone` (a narrow screen OR a landscape phone) for the phone layout.
- **Hooks**: `useConfirm`, `useToast`, `useDebouncedValue`, `useFilterParamSetter`, `useMediaQuery` (build the
  query with `media.up()` / `media.down()`; correct on the first render, SSR-safe default), `useIsPhone`
  (below `md`). Both are also exported from `@adopt-dont-shop/lib.components/theme`, for code whose tests
  mock the component bundle.
- **Foundation**: `Logo`, `Avatar`, `Badge`, `StatusBadge`, `Button`, `DateTime`, `Heading`,
  `Spinner`, `DotSpinner`, `Text`, `DropdownMenu`, `Tooltip`, `MatchReasonChips`, `Skeleton` (+
  `SkeletonCard` / `SkeletonText` / `SkeletonTableRow`).
- **Layout**: `Container`, `Stack`, `PageHeader`, `Card` (+ `CardHeader` /
  `CardContent` / `CardFooter`).
- **Data**: `EntityInspector`, `QueryBoundary`, `SearchToolbar`.
- **Form**: `CheckboxInput`, `SelectInput`, `TextArea`, `Input`, `FileUpload`,
  `FormField` (+ `FormRow` / `FormSection`), `DateRangePicker` (+
  `createDefaultDateRangePresets`).
- **Feedback**: `Alert`, `Modal`, `ConfirmDialog`, `EmptyState`, `ErrorState`, `ErrorBoundary`, `NotFoundPage`,
  `Stepper`. `Toaster` / `toast` (ADS-125) is the current toast system: an
  in-house component styled by vanilla-extract, so it renders styled under the
  production CSP (no inline styles). Mount one `<Toaster />`, then call
  `toast.success|error|warning|info(message, { action?, duration? })` from
  anywhere; `toast.dismiss(id?)` closes one or all. See
  [`Toaster/README.md`](src/components/ui/Toaster/README.md) for defaults and
  accessibility.
- **Navigation**: `Footer`, `NavSidebar`, `Tabs` (+
  `SIDEBAR_COLLAPSED_WIDTH` / `SIDEBAR_EXPANDED_WIDTH` /
  `SIDEBAR_MOBILE_MAX_WIDTH`).
- **Charts** (ADS-105): `ChartFrame`, `LineChart`, `BarChart`, `PieChart`,
  `AreaChart`, `MetricCard`, `DataTable`, `ChartPalette`.
- **Reports**: `ReportRenderer`, `ReportBuilder`, `FilterPanel`, `WidgetPicker`
  (+ `DEFAULT_WIDGET_PRESETS`), `DrillDownModal`.
- **Images / banners**: `ProgressiveImage`, `PetImage`, `InstallPwaBanner`,
  `SanctionBanner`.
- **A11y**: `SkipLink`.

Styles are imported via `@adopt-dont-shop/lib.components/styles`. Each component
owns its directory (`*.tsx`, `*.css.ts`, `*.test.tsx`, and where present
`*.stories.tsx`).

### Phones

Components size for touch below the `md` breakpoint (768px): `Button` and the single-line form
controls are at least 44px tall (`vars.size.touchTarget`), form text is 16px so iOS Safari does not
zoom on focus, and small icon buttons get a larger tap area. Phone-specific behaviour you opt into or
should know about: `Modal` `fullScreenOnPhones` (below), `Toaster` `mobileBottomOffset` and bottom
placement ([`Toaster/README.md`](src/components/ui/Toaster/README.md)), and `Tooltip`, which opens on
tap ([`Tooltip/README.md`](src/components/ui/Tooltip/README.md)). Write media queries with
`media.up()` / `media.down()`, mobile-first for new styles. The reflow, zoom, safe-area and touch-target
rules are in [`docs/ACCESSIBILITY.md`](../../docs/ACCESSIBILITY.md#mobile-and-small-screens) and
[`DESIGN_TOKENS.md`](../../DESIGN_TOKENS.md).

### Modal on phones

`Modal` is a centred dialog by default. Pass `fullScreenOnPhones` (default
`false`) to make it a full-screen sheet below the `md` breakpoint (768px):

```tsx
<Modal
  isOpen={open}
  onClose={close}
  title='Edit pet'
  fullScreenOnPhones
  footer={<Button onClick={save}>Save</Button>}
>
  {fields}
</Modal>
```

- The sheet is sized to the visible viewport (`dvh`, and the `visualViewport`
  height while the on-screen keyboard is open) and kept inside the safe areas.
- Put the primary actions in the existing `footer` prop. It is pinned to the
  bottom, outside the scrolling body, so it stays visible above the keyboard.
- While it is open, the modal publishes its pinned footer's height as `--modal-pinned-footer-height` on
  the document root (the top-most modal wins; cleared on close), so a phone `Toaster` stacks above the
  footer instead of covering it. No setup needed.
- At `md` and above nothing changes. Other `size` values are ignored on
  phones while the option is on.

## Environment variables consumed

None.

## Testing notes

Vitest + React Testing Library, co-located with each component
(`*.test.tsx`). Storybook stories (`*.stories.tsx`) live next to the component;
coverage is tracked in
[ADS-956](https://linear.app/ideasquared/issue/ADS-956). See
[`docs/testing.md`](../../docs/testing.md) for anything not
library-specific, and the `accessibility` guidance for component a11y.

## Ownership

See [`.github/CODEOWNERS`](../../.github/CODEOWNERS) for the current owner of
`/packages/`.

<!-- CONSUMERS:START (auto-generated by scripts/generate-dependency-docs.mjs — do not edit by hand) -->

## Consumers

8 workspace package(s) depend on this library. See [lib.components-consumers.md](../../docs/libraries/lib.components-consumers.md) for the auto-generated list — check it before making a breaking change.
<!-- CONSUMERS:END -->
