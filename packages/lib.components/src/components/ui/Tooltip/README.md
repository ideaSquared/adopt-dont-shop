# Tooltip

Wraps a single focusable element with a tooltip that opens on hover and keyboard
focus (Radix) and, on touch devices, when the element is tapped. It closes on
Escape, on a second tap, or when the user taps away, and is rendered in a portal so it is never
clipped by an `overflow: hidden` ancestor. The trigger is described by the
tooltip content (`aria-describedby`), so keep the content short and supplementary:
it must not be the only place essential information appears.

On touch devices a tap on the trigger toggles the tooltip _and_ still runs the
trigger's own `onClick`, so a tooltip on an action button shows its label while
the action fires. Hover and keyboard-focus behaviour on desktop is unchanged.

```tsx
import { Tooltip } from '@adopt-dont-shop/lib.components';

<Tooltip content='Save changes' side='bottom'>
  <button type='button'>Save</button>
</Tooltip>;
```

## Props

| Prop        | Type                                     | Required | Default    | Description                                      |
| ----------- | ---------------------------------------- | -------- | ---------- | ------------------------------------------------ |
| `content`   | `ReactNode`                              | Yes      | —          | Tooltip body.                                    |
| `children`  | `ReactElement`                           | Yes      | —          | The single focusable trigger element.            |
| `side`      | `'top' \| 'right' \| 'bottom' \| 'left'` | No       | `'top'`    | Side of the trigger.                             |
| `align`     | `'start' \| 'center' \| 'end'`           | No       | `'center'` | Alignment along that side.                       |
| `className` | `string`                                 | No       | —          | Extra class merged onto the tooltip content box. |
