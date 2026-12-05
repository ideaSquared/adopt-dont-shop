import { useSyncExternalStore } from 'react';
import { media } from '@adopt-dont-shop/lib.components/theme';

const PHONE_QUERY = media.down('md');

const subscribe = (onChange: () => void): (() => void) => {
  if (typeof window.matchMedia !== 'function') {
    return () => undefined;
  }
  const list = window.matchMedia(PHONE_QUERY);
  list.addEventListener('change', onChange);
  return () => list.removeEventListener('change', onChange);
};

const getSnapshot = (): boolean =>
  typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches;

/** True at or below the `md` breakpoint (the same width the CSS phone rules use). */
export const useIsPhone = (): boolean => useSyncExternalStore(subscribe, getSnapshot, () => false);
