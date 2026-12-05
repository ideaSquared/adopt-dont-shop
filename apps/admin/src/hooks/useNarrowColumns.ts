import { useMemo, useSyncExternalStore } from 'react';
import type { DataTableColumn } from '@adopt-dont-shop/lib.components';

// Matches the breakpoint at which DataTable's `responsive='cards'` mode applies.
const NARROW_QUERY = '(max-width: 640px)';

const subscribe = (onChange: () => void): (() => void) => {
  if (typeof window.matchMedia !== 'function') {
    return () => undefined;
  }
  const query = window.matchMedia(NARROW_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
};

const getSnapshot = (): boolean =>
  typeof window.matchMedia === 'function' && window.matchMedia(NARROW_QUERY).matches;

/**
 * DataTable applies a column's fixed `width` to every cell, which overflows the
 * stacked cards on a phone. Below 640px, return the columns without widths.
 */
export const useNarrowColumns = (columns: DataTableColumn[]): DataTableColumn[] => {
  const isNarrow = useSyncExternalStore(subscribe, getSnapshot, () => false);
  return useMemo(
    () => (isNarrow ? columns.map(({ width: _width, ...column }) => column) : columns),
    [isNarrow, columns]
  );
};
