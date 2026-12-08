/**
 * The adopter's check-in calls: which check-ins are listed, and what an
 * answer sends to the gateway.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiGet = vi.fn();
const apiPost = vi.fn();

vi.mock('@adopt-dont-shop/lib.api', () => ({
  apiService: {
    get: (...args: unknown[]) => apiGet(...args),
    post: (...args: unknown[]) => apiPost(...args),
  },
}));

import { listMyPendingCheckIns, respondToCheckIn, type AdopterCheckIn } from './checkInService';

const checkIn: AdopterCheckIn = {
  checkInId: 'ci-1',
  applicationId: 'app-1',
  rescueId: 'rescue-1',
  petId: 'pet-1',
  offsetDays: 21,
  dueAt: '2026-12-01T09:00:00.000Z',
  sentAt: '2026-12-01T09:05:00.000Z',
  respondedAt: null,
  mood: null,
};

beforeEach(() => {
  vi.resetAllMocks();
});

describe('listMyPendingCheckIns', () => {
  it('returns the pending check-ins from the gateway envelope', async () => {
    apiGet.mockResolvedValue({ data: [checkIn] });

    await expect(listMyPendingCheckIns()).resolves.toEqual([checkIn]);
    expect(apiGet).toHaveBeenCalledWith('/api/v1/check-ins');
  });
});

describe('respondToCheckIn', () => {
  it('sends the mood and the trimmed note', async () => {
    apiPost.mockResolvedValue({ data: { ...checkIn, mood: 'struggling' } });

    await respondToCheckIn('ci-1', { mood: 'struggling', note: '  Barking at night  ' });

    expect(apiPost).toHaveBeenCalledWith('/api/v1/check-ins/ci-1/response', {
      mood: 'struggling',
      note: 'Barking at night',
    });
  });

  it('leaves out a blank note', async () => {
    apiPost.mockResolvedValue({ data: { ...checkIn, mood: 'going_well' } });

    await respondToCheckIn('ci-1', { mood: 'going_well', note: '   ' });

    expect(apiPost).toHaveBeenCalledWith('/api/v1/check-ins/ci-1/response', {
      mood: 'going_well',
    });
  });
});
