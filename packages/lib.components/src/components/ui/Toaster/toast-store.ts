import type { MouseEvent } from 'react';

// A tiny external store for toasts: module-level state plus subscribers, read
// by <Toaster /> through useSyncExternalStore. Because it lives outside React,
// `toast.*` can be called from anywhere (services, event handlers, before the
// Toaster mounts) without a provider.

export type ToastType = 'success' | 'error' | 'warning' | 'info';

export type ToastAction = {
  label: string;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
};

export type ToastOptions = {
  action?: ToastAction;
  /** Milliseconds before the toast closes itself. */
  duration?: number;
};

export type ToastRecord = {
  id: string;
  type: ToastType;
  message: string;
  action?: ToastAction;
  duration: number;
};

// Errors and warnings stay longer: they are read more carefully and often
// carry a Retry action.
export const DEFAULT_DURATIONS: Readonly<Record<ToastType, number>> = {
  success: 4000,
  info: 4000,
  warning: 6000,
  error: 6000,
};

type Listener = () => void;

let toasts: readonly ToastRecord[] = [];
let nextId = 0;
const listeners = new Set<Listener>();

const setToasts = (next: readonly ToastRecord[]) => {
  toasts = next;
  listeners.forEach(listener => listener());
};

export const subscribe = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** All live toasts, oldest first. */
export const getToasts = (): readonly ToastRecord[] => toasts;

const show =
  (type: ToastType) =>
  (message: string, options: ToastOptions = {}): string => {
    nextId += 1;
    const id = `toast-${nextId}`;
    setToasts([
      ...toasts,
      {
        id,
        type,
        message,
        action: options.action,
        duration: options.duration ?? DEFAULT_DURATIONS[type],
      },
    ]);
    return id;
  };

/** Closes the toast with this id, or every toast when no id is given. */
const dismiss = (id?: string): void => {
  setToasts(id === undefined ? [] : toasts.filter(record => record.id !== id));
};

export const toast = {
  success: show('success'),
  error: show('error'),
  warning: show('warning'),
  info: show('info'),
  dismiss,
};
