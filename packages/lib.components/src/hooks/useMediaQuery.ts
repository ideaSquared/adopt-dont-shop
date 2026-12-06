import { useCallback, useSyncExternalStore } from 'react';

import { media } from '../styles/breakpoints';

export type UseMediaQueryOptions = {
  /**
   * Value to report where there is no screen to ask: server rendering, or an
   * environment without `matchMedia`. Defaults to `false`.
   */
  defaultValue?: boolean;
};

/**
 * Tracks a CSS media query. Build the query from the shared breakpoint tokens
 * (`media.up('md')`, `media.down('md')`) so it matches the styles exactly.
 *
 * The first client render already reports the real match (no frame of the wrong
 * layout), the value follows the screen as it changes, and nothing is assumed
 * where `matchMedia` is unavailable.
 */
export const useMediaQuery = (query: string, options: UseMediaQueryOptions = {}): boolean => {
  const { defaultValue = false } = options;

  // `matchMedia` is missing in some non-browser environments (and reset in some tests), so every
  // access is guarded.
  const subscribe = useCallback(
    (onChange: () => void): (() => void) => {
      const list = window.matchMedia?.(query);
      list?.addEventListener?.('change', onChange);
      return () => list?.removeEventListener?.('change', onChange);
    },
    [query]
  );

  const getSnapshot = useCallback(
    (): boolean => window.matchMedia?.(query)?.matches ?? defaultValue,
    [query, defaultValue]
  );

  return useSyncExternalStore(subscribe, getSnapshot, () => defaultValue);
};

const PHONE_QUERY = media.down('md');

/** True below the `md` breakpoint, the same width the shared styles treat as a phone. */
export const useIsPhone = (): boolean => useMediaQuery(PHONE_QUERY);
