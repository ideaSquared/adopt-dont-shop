import { apiService } from './libraryServices';

export type FosterRequestStatus = 'open' | 'filled' | 'cancelled';
export type FosterRequestAnswer = 'can_take' | 'cannot';

export type FosterRequestReply = {
  requestId: string;
  userId: string;
  answer: FosterRequestAnswer;
  note?: string;
  respondedAt: string;
};

export type FosterRequest = {
  requestId: string;
  rescueId: string;
  petId: string;
  message: string;
  species: string;
  size: string;
  neededBy: string;
  status: FosterRequestStatus;
  createdBy: string;
  createdAt: string;
  closedAt?: string;
  recipientCount: number;
  /** Oldest first. */
  responses: FosterRequestReply[];
};

export type SendFosterRequestInput = {
  rescueId: string;
  petId: string;
  message: string;
  /** YYYY-MM-DD, today or later. */
  neededBy: string;
};

export type FosterMatchCriteria = {
  species: string;
  size: string;
  /** YYYY-MM-DD. */
  neededBy: string;
};

type FosterProfileSummary = {
  userId: string;
  contactable: boolean;
};

/**
 * Placement request broadcasts (#1925 backend, #1926 staff UI): ask the rescue's matching
 * fosters who can take an animal, read their replies and close the request.
 */
class FosterRequestServiceClient {
  async list(rescueId: string, status?: FosterRequestStatus): Promise<FosterRequest[]> {
    const response = await apiService.get<{ data: FosterRequest[] }>('/api/v1/foster/requests', {
      rescueId,
      ...(status ? { status } : {}),
    });
    return response.data;
  }

  async send(input: SendFosterRequestInput): Promise<FosterRequest> {
    const response = await apiService.post<{ data: FosterRequest }>(
      '/api/v1/foster/requests',
      input
    );
    return response.data;
  }

  async close(
    requestId: string,
    status: Exclude<FosterRequestStatus, 'open'>
  ): Promise<FosterRequest> {
    const response = await apiService.post<{ data: FosterRequest }>(
      `/api/v1/foster/requests/${encodeURIComponent(requestId)}/close`,
      { status }
    );
    return response.data;
  }

  /**
   * How many of the rescue's fosters match a request right now, using the same criteria the
   * rescue service applies when it sends (available, contactable, capacity above zero, the pet's
   * species and size, free on the day). Fosters already asked twice in the last 24 hours are
   * skipped on send, so the sent count can be lower.
   */
  async countMatches(rescueId: string, criteria: FosterMatchCriteria): Promise<number> {
    const response = await apiService.get<{ data: FosterProfileSummary[] }>(
      '/api/v1/foster/profiles',
      {
        rescueId,
        status: 'available',
        species: criteria.species,
        size: criteria.size,
        windowStart: criteria.neededBy,
        withCapacity: true,
      }
    );
    return response.data.filter(profile => profile.contactable).length;
  }
}

export const fosterRequestService = new FosterRequestServiceClient();
