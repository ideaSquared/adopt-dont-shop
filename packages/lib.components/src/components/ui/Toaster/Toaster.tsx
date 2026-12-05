// The app-wide toast provider. Apps mount one <Toaster /> near the root and fire
// toasts with `toast.success|error|warning|info` from anywhere. Styles are
// vanilla-extract (a static CSS file), so toasts render styled under the
// production CSP, which forbids inline styles.
import clsx from 'clsx';
import {
  type FocusEvent,
  type KeyboardEvent,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';

import * as styles from './Toaster.css';
import { getToasts, subscribe, toast, type ToastRecord, type ToastType } from './toast-store';

export type ToasterPosition =
  'top-left' | 'top-center' | 'top-right' | 'bottom-left' | 'bottom-center' | 'bottom-right';

export type ToasterProps = {
  /** Where the stack sits on screen. */
  position?: ToasterPosition;
  /** Most toasts shown at once; the rest wait their turn. */
  visibleToasts?: number;
  /** Show a dismiss button on each toast. */
  closeButton?: boolean;
  /**
   * Below the `md` breakpoint (768px) toasts always stack at the bottom of the
   * screen, full width, above the device safe area, whatever `position` is.
   * Set this to a CSS length (for example `'4rem'` or `'var(--tab-bar-height)'`)
   * to lift them clear of a fixed bottom bar. Ignored at `md` and above.
   */
  mobileBottomOffset?: string;
  className?: string;
  'data-testid'?: string;
};

const ASSERTIVE_TYPES: readonly ToastType[] = ['error', 'warning'];

const isAssertive = (record: ToastRecord) => ASSERTIVE_TYPES.includes(record.type);

/** Closes the toast once `duration` ms have run while not paused. */
const useAutoDismiss = (id: string, duration: number, paused: boolean) => {
  const remaining = useRef(duration);

  useEffect(() => {
    if (paused) {
      return undefined;
    }
    const startedAt = Date.now();
    const timer = setTimeout(() => toast.dismiss(id), remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current -= Date.now() - startedAt;
    };
  }, [id, paused]);
};

type ToastItemProps = {
  record: ToastRecord;
  closeButton: boolean;
};

const ToastItem = ({ record, closeButton }: ToastItemProps) => {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  useAutoDismiss(record.id, record.duration, hovered || focused);

  const dismiss = () => toast.dismiss(record.id);

  const handleBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setFocused(false);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      dismiss();
    }
  };

  const { action } = record;

  return (
    // Hover/focus only pause the timer and Escape is a shortcut for the
    // dismiss button: the real controls inside are native <button>s.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      className={styles.toast({ type: record.type })}
      data-toast={record.type}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
    >
      <p className={styles.message}>{record.message}</p>
      {action && (
        <button
          type='button'
          className={styles.actionButton[record.type]}
          onClick={event => {
            action.onClick(event);
            dismiss();
          }}
        >
          {action.label}
        </button>
      )}
      {closeButton && (
        <button
          type='button'
          className={styles.closeButton}
          aria-label='Dismiss notification'
          onClick={dismiss}
        >
          <span aria-hidden='true'>×</span>
        </button>
      )}
    </div>
  );
};

export const Toaster = ({
  position = 'top-right',
  visibleToasts = 3,
  closeButton = true,
  mobileBottomOffset,
  className,
  'data-testid': testId,
}: ToasterProps) => {
  const viewportRef = useRef<HTMLElement>(null);
  // Through the CSSOM, not a style attribute: the production CSP forbids inline styles.
  useEffect(() => {
    const element = viewportRef.current;
    if (!element || !mobileBottomOffset) {
      return undefined;
    }
    element.style.setProperty('--toaster-bottom-offset', mobileBottomOffset);
    return () => {
      element.style.removeProperty('--toaster-bottom-offset');
    };
  }, [mobileBottomOffset]);
  const toasts = useSyncExternalStore(subscribe, getToasts, getToasts);

  // Oldest toasts hold the visible slots; later ones queue until a slot frees.
  // Within the visible set the newest sits on top.
  const visible = toasts.slice(0, visibleToasts).reverse();
  const renderItems = (records: readonly ToastRecord[]) =>
    records.map(record => <ToastItem key={record.id} record={record} closeButton={closeButton} />);

  return createPortal(
    <section
      ref={viewportRef}
      aria-label='Notifications'
      className={clsx(styles.viewport[position], className)}
      data-testid={testId}
    >
      {/* Both live regions exist before any toast so the first one is announced.
          They carry aria-live without role="alert"/"status": an always-present
          empty alert would be a second match for any page's own alert. */}
      <div aria-live='assertive' aria-atomic='false' className={styles.region}>
        {renderItems(visible.filter(isAssertive))}
      </div>
      <div aria-live='polite' aria-atomic='false' className={styles.region}>
        {renderItems(visible.filter(record => !isAssertive(record)))}
      </div>
    </section>,
    document.body
  );
};

Toaster.displayName = 'Toaster';
