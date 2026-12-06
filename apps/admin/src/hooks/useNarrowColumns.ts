import { useMemo } from 'react';
import type { DataTableColumn } from '@adopt-dont-shop/lib.components';
import { media, useMediaQuery } from '@adopt-dont-shop/lib.components/theme';

// Matches the breakpoint at which DataTable's `responsive='cards'` mode applies.
const NARROW_QUERY = media.down('sm');

/**
 * DataTable applies a column's fixed `width` to every cell, which overflows the
 * stacked cards on a phone. Below 640px, return the columns without widths.
 */
export const useNarrowColumns = (columns: DataTableColumn[]): DataTableColumn[] => {
  const isNarrow = useMediaQuery(NARROW_QUERY);
  return useMemo(
    () => (isNarrow ? columns.map(({ width: _width, ...column }) => column) : columns),
    [isNarrow, columns]
  );
};
