/**
 * Foster availability (#1924): what the client sends to the gateway's
 * /api/v1/foster/profile and what it reads back.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiGet = vi.fn();
const apiPut = vi.fn();

vi.mock('@adopt-dont-shop/lib.api', async () => {
  const actual = await vi.importActual<typeof import('@adopt-dont-shop/lib.api')>(
    '@adopt-dont-shop/lib.api'
  );
  return {
    ...actual,
    apiService: {
      get: (...args: unknown[]) => apiGet(...args),
      put: (...args: unknown[]) => apiPut(...args),
    },
  };
});

import { ApiError, NotFoundError } from '@adopt-dont-shop/lib.api';
import {
  getMyFosterProfile,
  updateMyFosterProfile,
  type FosterAvailability,
  type FosterProfile,
} from './fosterProfileService';

const profile: FosterProfile = {
  rescueId: 'rescue-1',
  status: 'paused',
  capacity: 0,
  species: ['cat'],
  sizes: [],
  contactable: true,
  updatedAt: '2026-12-15T09:00:00.000Z',
};

beforeEach(() => {
  vi.resetAllMocks();
});

describe('getMyFosterProfile', () => {
  it("asks for the caller's own profile at one rescue", async () => {
    apiGet.mockResolvedValue({ success: true, data: profile });

    await expect(getMyFosterProfile('rescue-1')).resolves.toEqual(profile);
    expect(apiGet).toHaveBeenCalledWith('/api/v1/foster/profile', { rescueId: 'rescue-1' });
  });

  it('returns null when the person is not a foster at that rescue', async () => {
    apiGet.mockRejectedValue(new NotFoundError('no foster profile at this rescue'));

    await expect(getMyFosterProfile('rescue-1')).resolves.toBeNull();
  });

  it('passes on any other failure', async () => {
    apiGet.mockRejectedValue(new ApiError('boom', 500));

    await expect(getMyFosterProfile('rescue-1')).rejects.toBeInstanceOf(ApiError);
  });
});

describe('updateMyFosterProfile', () => {
  it('sends the availability with the rescue it is for', async () => {
    const availability: FosterAvailability = {
      status: 'available',
      capacity: 2,
      species: ['dog', 'cat'],
      sizes: ['small'],
      availableFrom: '2027-01-04',
      availableUntil: '2027-03-31',
      notes: 'No stairs',
      contactable: true,
    };
    apiPut.mockResolvedValue({ success: true, data: { ...profile, ...availability } });

    await expect(updateMyFosterProfile('rescue-1', availability)).resolves.toMatchObject({
      status: 'available',
      capacity: 2,
    });
    expect(apiPut).toHaveBeenCalledWith('/api/v1/foster/profile', {
      rescueId: 'rescue-1',
      ...availability,
    });
  });
});
