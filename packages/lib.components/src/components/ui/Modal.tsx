import clsx from 'clsx';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
} from 'react';
import { createPortal } from 'react-dom';

import * as styles from './Modal.css';

export type ModalSize = 'sm' | 'md' | 'lg' | 'xl' | 'full';

export type ModalProps = {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  size?: ModalSize;
  showCloseButton?: boolean;
  closeOnOverlayClick?: boolean;
  /**
   * Whether pressing Escape closes the modal. Defaults to `true`.
   *
   * Only set to `false` for blocking modals that require explicit user
   * action (e.g. LegalReacceptanceModal). Passing `!isSubmitting` is
   * fine to prevent close during async operations.
   */
  closeOnEscape?: boolean;
  className?: string;
  'data-testid'?: string;
  centered?: boolean;
  header?: React.ReactNode;
  footer?: React.ReactNode;
  /**
   * Opt-in. Below the `md` breakpoint (768px) the dialog fills the screen,
   * sized to the visible viewport (so it clears mobile browser chrome and the
   * on-screen keyboard) and kept inside the device safe areas. Pass the
   * primary actions in `footer`: it is pinned to the bottom, outside the
   * scrolling body, and stays visible above the keyboard. Desktop layout is
   * unchanged. Defaults to `false`.
   */
  fullScreenOnPhones?: boolean;
};

const CloseIcon = () => (
  <svg viewBox='0 0 20 20' fill='currentColor'>
    <path d='M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z' />
  </svg>
);

// Open modals, so stacked dialogs behave as a stack: Escape closes only the
// top-most one, and the page stays scroll-locked until the last one closes.
//
// "Top-most" cannot be read from registration order alone: effects run
// child-first, so a modal nested inside another registers before its parent
// when both mount in the same commit. Each entry therefore also records the
// modals it is rendered inside (via context, which flows through portals). A
// modal that contains another open modal is never the top one; among the rest,
// the one opened last wins.
type OpenModal = {
  id: string;
  ancestorIds: readonly string[];
  order: number;
};

let openModals: readonly OpenModal[] = [];
let lastOpenOrder = 0;

const registerOpenModal = (id: string, ancestorIds: readonly string[]) => {
  lastOpenOrder += 1;
  openModals = [
    ...openModals.filter(modal => modal.id !== id),
    { id, ancestorIds, order: lastOpenOrder },
  ];
};

const unregisterOpenModal = (id: string) => {
  openModals = openModals.filter(modal => modal.id !== id);
};

const topModalId = (): string | undefined => {
  const withoutOpenDescendant = openModals.filter(
    modal => !openModals.some(other => other.ancestorIds.includes(modal.id))
  );
  return withoutOpenDescendant.reduce<OpenModal | undefined>(
    (best, modal) => (!best || modal.order > best.order ? modal : best),
    undefined
  )?.id;
};

const isTopModal = (id: string) => topModalId() === id;

// Pinned-footer heights of open full-screen-on-phones modals, by modal id. The top-most open modal's
// height is published on the document root so a Toaster can clear the footer; a top-most modal with
// no pinned footer publishes nothing. Set through the CSSOM (not a style attribute) so it is allowed
// under the production CSP.
const PINNED_FOOTER_HEIGHT_VAR = '--modal-pinned-footer-height';
const pinnedFooterHeights = new Map<string, number>();

const publishPinnedFooterHeight = () => {
  const topId = topModalId();
  const height = topId === undefined ? 0 : (pinnedFooterHeights.get(topId) ?? 0);
  const root = document.documentElement.style;
  if (height > 0) {
    root.setProperty(PINNED_FOOTER_HEIGHT_VAR, `${Math.round(height)}px`);
    return;
  }
  root.removeProperty(PINNED_FOOTER_HEIGHT_VAR);
};

const ModalAncestryContext = createContext<readonly string[]>([]);

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  children,
  size = 'md',
  showCloseButton = true,
  closeOnOverlayClick = true,
  closeOnEscape = true,
  className,
  'data-testid': dataTestId,
  centered = true,
  header,
  footer,
  fullScreenOnPhones = false,
}) => {
  const titleId = useId();
  const ancestorIds = useContext(ModalAncestryContext);
  const ownAncestry = useMemo(() => [...ancestorIds, titleId], [ancestorIds, titleId]);
  const modalRef = useRef<HTMLDivElement>(null);
  const isInitialOpen = useRef(false);
  const previouslyFocused = useRef<HTMLElement | null>(null);

  // Keep --modal-viewport-height in step with the visual viewport, which
  // shrinks when the on-screen keyboard opens (unlike dvh on iOS Safari).
  useEffect(() => {
    const dialog = modalRef.current;
    const viewport = window.visualViewport;
    if (!isOpen || !fullScreenOnPhones || !dialog || !viewport) {
      return undefined;
    }
    const sync = () => dialog.style.setProperty('--modal-viewport-height', `${viewport.height}px`);
    sync();
    viewport.addEventListener('resize', sync);
    return () => {
      viewport.removeEventListener('resize', sync);
      dialog.style.removeProperty('--modal-viewport-height');
    };
  }, [isOpen, fullScreenOnPhones]);

  // While this modal is open on a phone with a pinned footer, keep its footer height in the registry so
  // the top-most one is published (see publishPinnedFooterHeight). Declared after the registering
  // effect so this modal is already registered when its height is first reported.
  const footerRef = useRef<HTMLDivElement>(null);
  const hasPinnedFooter = fullScreenOnPhones && Boolean(footer);
  useEffect(() => {
    const element = footerRef.current;
    if (!isOpen || !hasPinnedFooter || !element) {
      return undefined;
    }
    const report = (height: number) => {
      pinnedFooterHeights.set(titleId, height);
      publishPinnedFooterHeight();
    };
    report(element.getBoundingClientRect().height);
    const observer =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(entries => {
            const entry = entries[entries.length - 1];
            report(
              entry.borderBoxSize?.[0]?.blockSize ?? entry.target.getBoundingClientRect().height
            );
          });
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      pinnedFooterHeights.delete(titleId);
      publishPinnedFooterHeight();
    };
  }, [isOpen, hasPinnedFooter, titleId]);

  const handleEscape = useCallback(
    (event: KeyboardEvent) => {
      if (closeOnEscape && event.key === 'Escape' && isTopModal(titleId)) {
        onClose();
      }
    },
    [closeOnEscape, onClose, titleId]
  );

  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    registerOpenModal(titleId, ancestorIds);
    publishPinnedFooterHeight();
    document.body.style.overflow = 'hidden';
    return () => {
      unregisterOpenModal(titleId);
      publishPinnedFooterHeight();
      if (openModals.length === 0) {
        document.body.style.overflow = '';
      }
    };
  }, [isOpen, titleId, ancestorIds]);

  useEffect(() => {
    if (isOpen) {
      if (!isInitialOpen.current) {
        isInitialOpen.current = true;
        const activeElement = document.activeElement;
        previouslyFocused.current = activeElement instanceof HTMLElement ? activeElement : null;
        setTimeout(() => {
          if (modalRef.current) {
            const focusable = modalRef.current.querySelectorAll<HTMLElement>(
              'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"]), [role="button"]:not([disabled]), [role="menuitem"]:not([disabled])'
            );
            if (focusable.length > 0) {
              focusable[0].focus();
            }
          }
        }, 0);
      }

      if (closeOnEscape) {
        document.addEventListener('keydown', handleEscape);
      }

      return () => {
        if (closeOnEscape) {
          document.removeEventListener('keydown', handleEscape);
        }
      };
    } else {
      if (isInitialOpen.current) {
        const toFocus = previouslyFocused.current;
        if (toFocus && document.body.contains(toFocus)) {
          toFocus.focus();
        }
        previouslyFocused.current = null;
      }
      isInitialOpen.current = false;
    }
  }, [isOpen, closeOnEscape, handleEscape]);

  const handleOverlayClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (closeOnOverlayClick && event.target === event.currentTarget) {
      onClose();
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && closeOnEscape) {
      // React events bubble through portals, so a nested modal's Escape also
      // reaches this handler; only the top-most modal reacts.
      if (isTopModal(titleId)) {
        onClose();
      }
      return;
    }
    if (event.key === 'Tab' && modalRef.current) {
      const focusable = modalRef.current.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"]), [role="button"]:not([disabled]), [role="menuitem"]:not([disabled])'
      );
      if (focusable.length === 0) {
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      }
    }
  };

  if (!isOpen) {
    return null;
  }

  const modalContent = (
    // Overlay captures click-outside-to-close. The Tab focus trap and
    // Escape handling are both managed via the inner dialog's onKeyDown
    // below (with a document-level Escape listener as backup) — no
    // keyboard handler is needed on the overlay itself.
    <div className={styles.overlay} onClick={handleOverlayClick}>
      <div
        ref={modalRef}
        className={clsx(styles.modalContainer({ size, centered, fullScreenOnPhones }), className)}
        role='dialog'
        aria-modal='true'
        aria-labelledby={title ? titleId : undefined}
        data-testid={dataTestId}
        onKeyDown={handleKeyDown}
      >
        {(title || header) && (
          <div
            className={clsx(
              styles.modalHeader,
              showCloseButton && styles.modalHeaderClosable,
              fullScreenOnPhones && styles.modalHeaderFullScreen
            )}
          >
            {header ?? (
              <h2 id={titleId} className={styles.modalTitle}>
                {title}
              </h2>
            )}
          </div>
        )}

        <div className={styles.modalContent}>{children}</div>

        {showCloseButton && (
          <button
            className={clsx(styles.closeButton, fullScreenOnPhones && styles.closeButtonFullScreen)}
            onClick={onClose}
            aria-label='Close modal'
            type='button'
          >
            <CloseIcon />
          </button>
        )}

        {footer && (
          <div
            ref={footerRef}
            className={clsx(styles.modalFooter, fullScreenOnPhones && styles.modalFooterFullScreen)}
          >
            {footer}
          </div>
        )}
      </div>
    </div>
  );

  // Header, body and footer can all host a nested modal, so the whole dialog
  // sits inside the ancestry provider.
  return createPortal(
    <ModalAncestryContext.Provider value={ownAncestry}>
      {modalContent}
    </ModalAncestryContext.Provider>,
    document.body
  );
};

Modal.displayName = 'Modal';
