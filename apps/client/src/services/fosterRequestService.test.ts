/**
 * Placement requests (#1927): what the client sends to the gateway's
 * /api/v1/foster/requests and what it reads back.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiGet = vi.fn();
const apiPost = vi.fn();

vi.mock('@adopt-dont-shop/lib.api', async () => {
  const actual = await vi.importActual<typeof import('@adopt-dont-shop/lib.api')>(
    '@adopt-dont-shop/lib.api'
  );
  return {
    ...actual,
    apiService: {
      get: (...args: unknown[]) => apiGet(...args),
      post: (...args: unknown[]) => apiPost(...args),
    },
  };
});

import { ApiError, NotFoundError } from '@adopt-dont-shop/lib.api';
import {
  getFosterRequest,
  respondToFosterRequest,
  type FosterRequest,
  type FosterRequestReply,
} from './fosterRequestService';

const request: FosterRequest = {
  requestId: 'request-1',
  rescueId: 'rescue-1',
  petId: 'pet-1',
  message: 'Can anyone help?',
  species: 'dog',
  size: 'medium',
  neededBy: '2027-01-04',
  status: 'open',
  responses: [],
};

const reply: FosterRequestReply = {
  requestId: 'request-1',
  userId: 'user-1',
  answer: 'can_take',
  respondedAt: '2026-12-25T09:00:00.000Z',
};

beforeEach(() => {
  vi.resetAllMocks();
});

describe('getFosterRequest', () => {
  it('reads one request', async () => {
    apiGet.mockResolvedValue({ success: true, data: request });

    await expect(getFosterRequest('request-1')).resolves.toEqual(request);
    expect(apiGet).toHaveBeenCalledWith('/api/v1/foster/requests/request-1');
  });

  it('returns null when the request was not sent to this person', async () => {
    apiGet.mockRejectedValue(new NotFoundError('foster request not found'));

    await expect(getFosterRequest('request-1')).resolves.toBeNull();
  });

  it('passes on any other failure', async () => {
    apiGet.mockRejectedValue(new ApiError('boom', 500));

    await expect(getFosterRequest('request-1')).rejects.toBeInstanceOf(ApiError);
  });
});

describe('respondToFosterRequest', () => {
  it('sends the answer with the note', async () => {
    apiPost.mockResolvedValue({ success: true, data: { ...reply, note: 'From Friday' } });

    await expect(
      respondToFosterRequest('request-1', { answer: 'can_take', note: '  From Friday ' })
    ).resolves.toMatchObject({ answer: 'can_take', note: 'From Friday' });
    expect(apiPost).toHaveBeenCalledWith('/api/v1/foster/requests/request-1/respond', {
      answer: 'can_take',
      note: 'From Friday',
    });
  });

  it('leaves out an empty note', async () => {
    apiPost.mockResolvedValue({ success: true, data: { ...reply, answer: 'cannot' } });

    await respondToFosterRequest('request-1', { answer: 'cannot', note: '   ' });

    expect(apiPost).toHaveBeenCalledWith('/api/v1/foster/requests/request-1/respond', {
      answer: 'cannot',
    });
  });
});
