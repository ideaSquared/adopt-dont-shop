import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { DataTableColumn } from '@adopt-dont-shop/lib.components';
import { useNarrowColumns } from './useNarrowColumns';

const columns: DataTableColumn[] = [
  { key: 'name', label: 'Name', width: '300px' },
  { key: 'status', label: 'Status' },
];

const stubViewport = (matches: boolean) => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
};

describe('useNarrowColumns', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps fixed column widths on wide screens', () => {
    stubViewport(false);
    const { result } = renderHook(() => useNarrowColumns(columns));
    expect(result.current[0].width).toBe('300px');
  });

  it('drops fixed column widths on phones so cards can use the full width', () => {
    stubViewport(true);
    const { result } = renderHook(() => useNarrowColumns(columns));
    expect(result.current.map(column => column.width)).toEqual([undefined, undefined]);
    expect(result.current.map(column => column.key)).toEqual(['name', 'status']);
  });

  it('follows the screen when it changes width', () => {
    let narrow = false;
    let notify: () => void = () => undefined;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      get matches() {
        return narrow;
      },
      media: query,
      addEventListener: (_event: string, listener: () => void) => {
        notify = listener;
      },
      removeEventListener: vi.fn(),
    }));
    const { result } = renderHook(() => useNarrowColumns(columns));
    expect(result.current[0].width).toBe('300px');

    narrow = true;
    act(() => notify());

    expect(result.current[0].width).toBeUndefined();
  });

  it('asks about the same width DataTable switches to cards at', () => {
    stubViewport(false);
    renderHook(() => useNarrowColumns(columns));
    expect(window.matchMedia).toHaveBeenCalledWith('screen and (max-width: 640px)');
  });
});
