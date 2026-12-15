/**
 * Foster and volunteer applications (#1921): what the client sends to the
 * gateway and what it reads back.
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

import {
  listMyRecruitmentApplications,
  submitRecruitmentApplication,
  type RecruitmentAnswers,
  type RecruitmentApplication,
} from './recruitmentService';

const application: RecruitmentApplication = {
  applicationId: 'ra-1',
  rescueId: 'rescue-1',
  kind: 'foster',
  status: 'submitted',
  createdAt: '2026-12-15T09:00:00.000Z',
};

const answers: RecruitmentAnswers = {
  reason: 'I have a quiet home',
  experience: 'Fostered two cats',
  hasOtherPets: false,
  hasChildren: true,
  speciesComfort: ['cat'],
  availability: 'Weekends',
};

beforeEach(() => {
  vi.resetAllMocks();
});

describe('listMyRecruitmentApplications', () => {
  it("asks for the caller's own applications to one rescue", async () => {
    apiGet.mockResolvedValue({ success: true, data: [application] });

    await expect(listMyRecruitmentApplications('rescue-1')).resolves.toEqual([application]);
    expect(apiGet).toHaveBeenCalledWith('/api/v1/recruitment-applications/mine', {
      rescueId: 'rescue-1',
    });
  });
});

describe('submitRecruitmentApplication', () => {
  it('posts the kind and the answers to the rescue', async () => {
    apiPost.mockResolvedValue({ success: true, data: application });

    await expect(submitRecruitmentApplication('rescue-1', 'foster', answers)).resolves.toEqual(
      application
    );
    expect(apiPost).toHaveBeenCalledWith('/api/v1/rescues/rescue-1/recruitment-applications', {
      kind: 'foster',
      answers,
    });
  });

  it('passes a gateway failure to the caller', async () => {
    apiPost.mockRejectedValue(new Error('rate_limited'));

    await expect(submitRecruitmentApplication('rescue-1', 'volunteer', answers)).rejects.toThrow(
      'rate_limited'
    );
  });
});
