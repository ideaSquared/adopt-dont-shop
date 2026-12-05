import { type PointerEvent, useRef, useState } from 'react';

/**
 * Makes a Radix tooltip open on tap for touch devices, while hover and
 * keyboard focus keep working through Radix as before.
 *
 * Radix does not open on touch, and its own trigger click and focus handlers
 * would fight a tap-to-toggle, so the open state is controlled here: spread
 * `triggerProps` on `Tooltip.Trigger` and pass `open` / `onOpenChange` to
 * `Tooltip.Root`.
 */
export const useTapTooltip = () => {
  const [open, setOpen] = useState(false);
  // True from a touch pointerdown on the trigger until its click has been
  // handled.
  const touchGesture = useRef(false);

  const onOpenChange = (next: boolean) => {
    if (touchGesture.current) {
      return;
    }
    setOpen(next);
  };

  const onPointerDown = (event: PointerEvent) => {
    touchGesture.current = event.pointerType === 'touch';
  };

  const onClick = () => {
    if (!touchGesture.current) {
      return;
    }
    setOpen(current => !current);
    // Radix's own click handler (it closes the tooltip) runs after this one
    // in the same event; release the gesture once it has been ignored.
    setTimeout(() => {
      touchGesture.current = false;
    }, 0);
  };

  const onPointerCancel = () => {
    touchGesture.current = false;
  };

  return { open, onOpenChange, triggerProps: { onPointerDown, onPointerCancel, onClick } };
};
