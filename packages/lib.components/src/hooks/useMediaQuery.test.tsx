import { act, renderHook } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useIsPhone, useMediaQuery } from './useMediaQuery';

type FakeList = {
  matches: boolean;
  addEventListener: ReturnType<typeof vi.fn>;
  removeEventListener: ReturnType<typeof vi.fn>;
};

const originalMatchMedia = window.matchMedia;
let lists: Map<string, FakeList>;
let listeners: Map<string, () => void>;

const installMatchMedia = (matchingQueries: readonly string[]) => {
  lists = new Map();
  listeners = new Map();
  window.matchMedia = vi.fn((query: string) => {
    const existing = lists.get(query);
    if (existing) {
      return existing;
    }
    const list: FakeList = {
      matches: matchingQueries.includes(query),
      addEventListener: vi.fn((_type: string, callback: () => void) => {
        listeners.set(query, callback);
      }),
      removeEventListener: vi.fn(),
    };
    lists.set(query, list);
    return list;
  }) as unknown as typeof window.matchMedia;
};

const setMatches = (query: string, matches: boolean) => {
  const list = lists.get(query);
  if (!list) {
    throw new Error(`no list for ${query}`);
  }
  list.matches = matches;
  act(() => listeners.get(query)?.());
};

describe('useMediaQuery', () => {
  const QUERY = '(max-width: 500px)';

  beforeEach(() => installMatchMedia([QUERY]));
  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it('reports the current match on the very first render', () => {
    const seen: boolean[] = [];
    renderHook(() => {
      const value = useMediaQuery(QUERY);
      seen.push(value);
      return value;
    });

    expect(seen[0]).toBe(true);
  });

  it('reports no match when the query does not match', () => {
    installMatchMedia([]);
    const { result } = renderHook(() => useMediaQuery(QUERY));
    expect(result.current).toBe(false);
  });

  it('follows the query as the screen changes', () => {
    const { result } = renderHook(() => useMediaQuery(QUERY));
    expect(result.current).toBe(true);

    setMatches(QUERY, false);
    expect(result.current).toBe(false);

    setMatches(QUERY, true);
    expect(result.current).toBe(true);
  });

  it('stops listening on unmount', () => {
    const { unmount } = renderHook(() => useMediaQuery(QUERY));
    const list = lists.get(QUERY);
    unmount();
    expect(list?.removeEventListener).toHaveBeenCalledWith('change', expect.any(Function));
  });

  it('switches to the new query when it changes', () => {
    installMatchMedia(['(max-width: 300px)']);
    const { result, rerender } = renderHook(({ query }) => useMediaQuery(query), {
      initialProps: { query: QUERY },
    });
    expect(result.current).toBe(false);

    rerender({ query: '(max-width: 300px)' });
    expect(result.current).toBe(true);
  });

  it('treats a missing matchMedia as no match, or as the supplied default', () => {
    // @ts-expect-error simulating an environment without matchMedia
    window.matchMedia = undefined;
    expect(renderHook(() => useMediaQuery(QUERY)).result.current).toBe(false);
    expect(renderHook(() => useMediaQuery(QUERY, { defaultValue: true })).result.current).toBe(
      true
    );
  });

  it('uses the default when rendering on the server, where there is no screen', () => {
    const Probe = ({ defaultValue }: { defaultValue?: boolean }) => (
      <span>{String(useMediaQuery(QUERY, { defaultValue }))}</span>
    );
    expect(renderToString(<Probe />)).toContain('false');
    expect(renderToString(<Probe defaultValue />)).toContain('true');
  });
});

describe('useIsPhone', () => {
  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it('is true below the md breakpoint, using the shared breakpoint tokens', () => {
    installMatchMedia(['screen and (max-width: 768px)']);
    const { result } = renderHook(() => useIsPhone());
    expect(result.current).toBe(true);
    expect(window.matchMedia).toHaveBeenCalledWith('screen and (max-width: 768px)');
  });

  it('is false on wider screens', () => {
    installMatchMedia([]);
    const { result } = renderHook(() => useIsPhone());
    expect(result.current).toBe(false);
  });
});
