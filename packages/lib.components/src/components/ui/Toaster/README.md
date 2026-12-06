# Toaster

The app-wide toast provider (ADS-125). Every app mounts one `Toaster` and fires
notifications with the imperative `toast` function. It is built in-house and
styled with vanilla-extract, which compiles to a static CSS file, so toasts
render styled under the production CSP (`style-src 'self'`, no
`'unsafe-inline'`): no inline `style` attributes and no `<style>` injected at
runtime.

## Usage

Mount `Toaster` once near the app root, then call `toast` from anywhere (React
components, services, event handlers):

```tsx
import { Toaster, toast } from '@adopt-dont-shop/lib.components';

function App() {
  return (
    <>
      <Toaster />
      <button onClick={() => toast.success('Saved')}>Save</button>
    </>
  );
}

toast.error('Could not delete message', {
  action: { label: 'Retry', onClick: retryDelete },
});
toast.info('Draft saved', { duration: 2000 });
```

## `toast` API

| Call                               | Returns  | Notes                                         |
| ---------------------------------- | -------- | --------------------------------------------- |
| `toast.success(message, options?)` | `string` | Toast id. Default duration 4000 ms.           |
| `toast.info(message, options?)`    | `string` | Default duration 4000 ms.                     |
| `toast.warning(message, options?)` | `string` | Default duration 6000 ms.                     |
| `toast.error(message, options?)`   | `string` | Default duration 6000 ms.                     |
| `toast.dismiss(id?)`               | `void`   | Closes that toast, or every toast with no id. |

`options` (`ToastOptions`):

| Option     | Type                                          | Description                                                |
| ---------- | --------------------------------------------- | ---------------------------------------------------------- |
| `action`   | `{ label: string; onClick: (event) => void }` | Renders a button; clicking runs `onClick`, then dismisses. |
| `duration` | `number`                                      | Milliseconds before the toast closes itself.               |

`toast` keeps its state in a small module-level store (read by the `Toaster`
through `useSyncExternalStore`), so calling it before the `Toaster` mounts is
safe: the toast shows once it does.

## Props

| Prop                 | Type                                                                                              | Required | Default       | Description                                               |
| -------------------- | ------------------------------------------------------------------------------------------------- | -------- | ------------- | --------------------------------------------------------- |
| `position`           | `'top-left' \| 'top-center' \| 'top-right' \| 'bottom-left' \| 'bottom-center' \| 'bottom-right'` | No       | `'top-right'` | Where toasts stack.                                       |
| `visibleToasts`      | `number`                                                                                          | No       | `3`           | Most toasts shown at once.                                |
| `closeButton`        | `boolean`                                                                                         | No       | `true`        | Show a dismiss button on each toast.                      |
| `mobileBottomOffset` | `string`                                                                                          | No       | —             | CSS length that lifts the phone stack above a bottom bar. |
| `className`          | `string`                                                                                          | No       | —             | Extra class on the fixed notifications area.              |
| `data-testid`        | `string`                                                                                          | No       | —             | Test id on the notifications area.                        |

## Behaviour

- Toasts are coloured by type (success, info, warning, error) from theme tokens.
- Auto-dismiss after `duration`; the timer pauses while the pointer is over the
  toast or focus is inside it, and resumes with the time that was left.
- Queueing: the oldest `visibleToasts` toasts hold the visible slots; newer ones
  wait (their timer has not started) and appear as slots free. Within the
  visible set the newest is on top. Nothing is dropped.
- Escape closes the toast that has focus. The action button runs its handler,
  then closes the toast.
- Rendered through a portal into `document.body`, in a fixed-position area.

## Accessibility

- Two live regions are always present, even before the first toast, so the
  first announcement is not lost: `aria-live="polite"` for success and info,
  `aria-live="assertive"` for error and warning. They deliberately have no
  `role="status"` / `role="alert"`: an empty alert on every page would make
  each page's own `getByRole('alert')` ambiguous. Error and warning toasts therefore stack above success and info.
- The notifications area is a `<section aria-label="Notifications">` landmark.
- Focus is never moved into a toast. The close button is a real `<button>` named
  "Dismiss notification"; action buttons are named by their label. Both show a
  visible focus ring.
- Text is `colors.<tone>TextEmphasis` on `colors.<tone>BgSubtle`, checked for
  WCAG AA on every theme in `Toaster.styles.test.ts`.
- The entry animation is turned off under `prefers-reduced-motion: reduce`.
- Keep messages short; do not use a toast as the only carrier of information a
  user must act on.

## On phones

Below the `md` breakpoint (768px), or on a landscape phone (`media.phone`: also `(max-height: 500px)` in
landscape), every `position` becomes a full-width stack at
the bottom of the screen, above the device safe area (home indicator), and
toasts slide up into place. At `md` and above `position` applies as before.

If the app has a fixed bottom bar (for example a tab bar), pass its height so
toasts clear it:

```tsx
<Toaster mobileBottomOffset='4rem' />
<Toaster mobileBottomOffset='var(--tab-bar-height)' />
```

The value is handed to the stylesheet through the `--toaster-bottom-offset`
custom property (set with `style.setProperty`, which the production CSP allows;
no inline `style` attribute is rendered).

**Full-screen modals.** While a `Modal` with `fullScreenOnPhones` and a pinned `footer` is open, the
phone stack also clears that footer, whatever its height: the modal publishes the footer's height as
`--modal-pinned-footer-height` on the document root and the toast stack adds it (counting the device
safe area once, since the footer already pads for it). The top-most modal wins, and the offset goes
away when it closes. A `mobileBottomOffset` is still added on top, so an app whose tab bar is hidden
behind a full-screen modal sees the toast a little higher than strictly needed.
