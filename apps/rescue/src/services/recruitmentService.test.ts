import { describe, it, expect, vi, beforeEach } from 'vitest';

const apiServiceMock = vi.hoisted(() => ({
  get: vi.fn<(url: string, params?: unknown) => Promise<unknown>>(),
  post: vi.fn<(url: string, body: unknown) => Promise<unknown>>(),
}));

vi.mock('./libraryServices', () => ({
  apiService: apiServiceMock,
}));

import { recruitmentService } from './recruitmentService';

/**
 * Staff review of foster and volunteer applications (#1922): the rescue lists
 * its applications, filtered by kind and status, and approves or declines one.
 */
describe('recruitmentService', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  describe('list', () => {
    it("lists a rescue's applications without filters", async () => {
      apiServiceMock.get.mockResolvedValue({ data: [{ applicationId: 'a1' }] });

      const result = await recruitmentService.list('rescue-1');

      expect(apiServiceMock.get).toHaveBeenCalledWith(
        '/api/v1/rescues/rescue-1/recruitment-applications',
        {}
      );
      expect(result).toEqual([{ applicationId: 'a1' }]);
    });

    it('forwards the kind and status filters', async () => {
      apiServiceMock.get.mockResolvedValue({ data: [] });

      await recruitmentService.list('rescue-1', { kind: 'foster', status: 'submitted' });

      expect(apiServiceMock.get).toHaveBeenCalledWith(
        '/api/v1/rescues/rescue-1/recruitment-applications',
        { kind: 'foster', status: 'submitted' }
      );
    });
  });

  describe('decide', () => {
    it('posts the decision and returns the updated application', async () => {
      apiServiceMock.post.mockResolvedValue({ data: { applicationId: 'a1', status: 'approved' } });

      const result = await recruitmentService.decide('a1', 'approved');

      expect(apiServiceMock.post).toHaveBeenCalledWith(
        '/api/v1/recruitment-applications/a1/decision',
        { decision: 'approved' }
      );
      expect(result).toEqual({ applicationId: 'a1', status: 'approved' });
    });
  });
});
