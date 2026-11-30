import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModeratorAction } from '@adopt-dont-shop/lib.moderation';

import {
  PENDING_SANCTION_REFETCH_MS,
  useRefreshUserSanctions,
  useUserSanctions,
} from './useUserSanctions';

const { getActiveActions, getRefusedSanctions } = vi.hoisted(() => ({
  getActiveActions: vi.fn(),
  getRefusedSanctions: vi.fn(),
}));

vi.mock('@adopt-dont-shop/lib.moderation', () => ({
  moderationService: { getActiveActions, getRefusedSanctions },
}));

const action = (overrides: Partial<ModeratorAction> = {}): ModeratorAction => ({
  actionId: 'act-1',
  moderatorId: 'mod-1',
  targetEntityType: 'user',
  targetEntityId: 'usr-2',
  targetUserId: 'usr-2',
  actionType: 'user_banned',
  severity: 'high',
  reason: 'Repeated scams',
  metadata: {},
  isActive: true,
  enforcementState: 'pending',
  evidence: [],
  notificationSent: false,
  createdAt: new Date('2026-06-01T00:00:00Z'),
  updatedAt: new Date('2026-06-01T00:00:00Z'),
  ...overrides,
});

const makeClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

const wrapperFor = (client: QueryClient) => {
  const Wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return Wrapper;
};

const freshWrapper = () => wrapperFor(makeClient());

describe('useUserSanctions', () => {
  beforeEach(() => {
    getActiveActions.mockReset();
    getRefusedSanctions.mockReset();
    getRefusedSanctions.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns the in-force actions and the refused sanctions of the user', async () => {
    const refused = action({
      actionId: 'act-2',
      isActive: false,
      enforcementState: 'refused',
      refusalReason: 'not_permitted',
    });
    getActiveActions.mockResolvedValue([action({ enforcementState: 'applied' })]);
    getRefusedSanctions.mockResolvedValue([refused]);

    const { result } = renderHook(() => useUserSanctions('usr-2'), { wrapper: freshWrapper() });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(getActiveActions).toHaveBeenCalledWith('usr-2');
    expect(getRefusedSanctions).toHaveBeenCalledWith('usr-2');
    expect(result.current.data?.active.map(a => a.enforcementState)).toEqual(['applied']);
    expect(result.current.data?.refused).toEqual([refused]);
  });

  it('does not fetch without a user id', () => {
    renderHook(() => useUserSanctions(''), { wrapper: freshWrapper() });
    expect(getActiveActions).not.toHaveBeenCalled();
  });

  describe('while a sanction is pending', () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
    });

    it('refetches until auth has answered, then stops', async () => {
      getActiveActions
        .mockResolvedValueOnce([action({ enforcementState: 'pending' })])
        .mockResolvedValue([action({ enforcementState: 'applied' })]);

      const { result } = renderHook(() => useUserSanctions('usr-2'), { wrapper: freshWrapper() });
      await waitFor(() => expect(result.current.data?.active[0]?.enforcementState).toBe('pending'));
      expect(getActiveActions).toHaveBeenCalledTimes(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(PENDING_SANCTION_REFETCH_MS);
      });
      await waitFor(() => expect(result.current.data?.active[0]?.enforcementState).toBe('applied'));
      expect(getActiveActions).toHaveBeenCalledTimes(2);

      // Nothing pending any more: no further requests.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(PENDING_SANCTION_REFETCH_MS * 3);
      });
      expect(getActiveActions).toHaveBeenCalledTimes(2);
    });

    it('picks up a refusal that arrives while it was pending', async () => {
      getActiveActions
        .mockResolvedValueOnce([action({ enforcementState: 'pending' })])
        .mockResolvedValue([]);
      getRefusedSanctions
        .mockResolvedValueOnce([])
        .mockResolvedValue([
          action({ isActive: false, enforcementState: 'refused', refusalReason: 'not_permitted' }),
        ]);

      const { result } = renderHook(() => useUserSanctions('usr-2'), { wrapper: freshWrapper() });
      await waitFor(() => expect(result.current.data?.active).toHaveLength(1));

      await act(async () => {
        await vi.advanceTimersByTimeAsync(PENDING_SANCTION_REFETCH_MS);
      });
      await waitFor(() => expect(result.current.data?.refused).toHaveLength(1));
      expect(result.current.data?.active).toHaveLength(0);
    });
  });

  it('shows a newly recorded sanction straight away once the views are refreshed', async () => {
    getActiveActions
      .mockResolvedValueOnce([])
      .mockResolvedValue([action({ enforcementState: 'pending' })]);
    const shared = wrapperFor(makeClient());

    const { result } = renderHook(
      () => ({ sanctions: useUserSanctions('usr-2'), refresh: useRefreshUserSanctions() }),
      { wrapper: shared }
    );
    await waitFor(() => expect(result.current.sanctions.isSuccess).toBe(true));
    expect(result.current.sanctions.data?.active).toHaveLength(0);

    await act(async () => {
      await result.current.refresh();
    });

    await waitFor(() => expect(result.current.sanctions.data?.active).toHaveLength(1));
  });

  it('does not poll when nothing is pending', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    getActiveActions.mockResolvedValue([action({ enforcementState: 'applied' })]);

    const { result } = renderHook(() => useUserSanctions('usr-2'), { wrapper: freshWrapper() });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PENDING_SANCTION_REFETCH_MS * 3);
    });
    expect(getActiveActions).toHaveBeenCalledTimes(1);
  });
});
