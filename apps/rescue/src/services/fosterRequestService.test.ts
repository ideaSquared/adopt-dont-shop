import { describe, it, expect, vi, beforeEach } from 'vitest';

const apiServiceMock = vi.hoisted(() => ({
  get: vi.fn<(url: string, params?: unknown) => Promise<unknown>>(),
  post: vi.fn<(url: string, body: unknown) => Promise<unknown>>(),
}));

vi.mock('./libraryServices', () => ({
  apiService: apiServiceMock,
}));

import { fosterRequestService } from './fosterRequestService';

/**
 * Placement request broadcasts (#1926): staff preview how many fosters match, send the
 * request, read the replies and close it.
 */
describe('fosterRequestService', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("lists the rescue's requests, optionally by status", async () => {
    apiServiceMock.get.mockResolvedValue({ data: [{ requestId: 'r1' }] });

    const all = await fosterRequestService.list('rescue-1');
    await fosterRequestService.list('rescue-1', 'open');

    expect(all).toEqual([{ requestId: 'r1' }]);
    expect(apiServiceMock.get).toHaveBeenNthCalledWith(1, '/api/v1/foster/requests', {
      rescueId: 'rescue-1',
    });
    expect(apiServiceMock.get).toHaveBeenNthCalledWith(2, '/api/v1/foster/requests', {
      rescueId: 'rescue-1',
      status: 'open',
    });
  });

  it('sends a request and returns it with the recipient count', async () => {
    apiServiceMock.post.mockResolvedValue({ data: { requestId: 'r1', recipientCount: 3 } });

    const result = await fosterRequestService.send({
      rescueId: 'rescue-1',
      petId: 'pet-1',
      message: 'Can anyone help?',
      neededBy: '2026-12-24',
    });

    expect(apiServiceMock.post).toHaveBeenCalledWith('/api/v1/foster/requests', {
      rescueId: 'rescue-1',
      petId: 'pet-1',
      message: 'Can anyone help?',
      neededBy: '2026-12-24',
    });
    expect(result).toEqual({ requestId: 'r1', recipientCount: 3 });
  });

  it('closes a request as filled', async () => {
    apiServiceMock.post.mockResolvedValue({ data: { requestId: 'r1', status: 'filled' } });

    const result = await fosterRequestService.close('r1', 'filled');

    expect(apiServiceMock.post).toHaveBeenCalledWith('/api/v1/foster/requests/r1/close', {
      status: 'filled',
    });
    expect(result.status).toBe('filled');
  });

  it('counts the available, contactable fosters who match the pet and the day', async () => {
    apiServiceMock.get.mockResolvedValue({
      data: [
        { userId: 'f1', contactable: true },
        { userId: 'f2', contactable: false },
        { userId: 'f3', contactable: true },
      ],
    });

    const count = await fosterRequestService.countMatches('rescue-1', {
      species: 'dog',
      size: 'medium',
      neededBy: '2026-12-24',
    });

    expect(count).toBe(2);
    expect(apiServiceMock.get).toHaveBeenCalledWith('/api/v1/foster/profiles', {
      rescueId: 'rescue-1',
      status: 'available',
      species: 'dog',
      size: 'medium',
      windowStart: '2026-12-24',
      withCapacity: true,
    });
  });
});
