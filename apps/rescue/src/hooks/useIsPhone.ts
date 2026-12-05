import { useSyncExternalStore } from 'react';
import { media } from '@adopt-dont-shop/lib.components/theme';

const PHONE_QUERY = media.down('md');

// `matchMedia` is missing in some non-browser environments (and reset in some tests), so every
// access is guarded: no match simply means "not a phone".
const subscribe = (onChange: () => void): (() => void) => {
  const list = window.matchMedia?.(PHONE_QUERY);
  list?.addEventListener?.('change', onChange);
  return () => list?.removeEventListener?.('change', onChange);
};

const getSnapshot = (): boolean => window.matchMedia?.(PHONE_QUERY)?.matches ?? false;

/** True below the `md` breakpoint, the same width the shared styles treat as a phone. */
export const useIsPhone = (): boolean => useSyncExternalStore(subscribe, getSnapshot, () => false);
