import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import clsx from 'clsx';
import React, { useRef, useState } from 'react';

import * as styles from './Tooltip.css';

export type TooltipProps = {
  content: React.ReactNode;
  /**
   * A single focusable element. The tooltip opens on hover and keyboard focus,
   * and on touch devices it opens when the element is tapped.
   */
  children: React.ReactElement;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  className?: string;
};

export const Tooltip: React.FC<TooltipProps> = ({
  content,
  children,
  side = 'top',
  align = 'center',
  className,
}) => {
  const [open, setOpen] = useState(false);
  // True from a touch pointerdown on the trigger until its click has been
  // handled. Radix does not open on touch, and its own trigger click and focus
  // handlers would otherwise fight the tap-to-toggle below.
  const touchGesture = useRef(false);

  const handleOpenChange = (next: boolean) => {
    if (touchGesture.current) {
      return;
    }
    setOpen(next);
  };

  const handlePointerDown = (event: React.PointerEvent) => {
    touchGesture.current = event.pointerType === 'touch';
  };

  const handleClick = () => {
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

  const handlePointerCancel = () => {
    touchGesture.current = false;
  };

  return (
    <TooltipPrimitive.Provider>
      <TooltipPrimitive.Root open={open} onOpenChange={handleOpenChange}>
        <TooltipPrimitive.Trigger
          asChild
          onPointerDown={handlePointerDown}
          onPointerCancel={handlePointerCancel}
          onClick={handleClick}
        >
          {children}
        </TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            className={clsx(styles.content, className)}
            side={side}
            align={align}
            sideOffset={5}
            collisionPadding={8}
          >
            {content}
            <TooltipPrimitive.Arrow className={styles.arrow} />
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
};

Tooltip.displayName = 'Tooltip';

export default Tooltip;
