import { apiService } from '@adopt-dont-shop/lib.api';

export type CheckInMood = 'going_well' | 'some_challenges' | 'struggling';

export type RescueCheckIn = {
  checkInId: string;
  applicationId: string;
  adopterId: string;
  petId: string;
  offsetDays: number;
  dueAt: string;
  sentAt: string;
  respondedAt: string | null;
  mood: CheckInMood | null;
  note: string | null;
};

export type CheckInsPage = {
  checkIns: RescueCheckIn[];
  page: number;
  totalPages: number;
  total: number;
};

export type CheckInsFilters = {
  needsAttention: boolean;
  page: number;
};

type CheckInsResponse = {
  data: RescueCheckIn[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
};

const PAGE_SIZE = 20;

/**
 * One page of a rescue's post-adoption check-ins, most recent activity first,
 * from GET /api/v1/rescues/:rescueId/check-ins. `needsAttention` narrows the
 * list to answers of "struggling".
 */
export const listCheckIns = async (
  rescueId: string,
  { needsAttention, page }: CheckInsFilters
): Promise<CheckInsPage> => {
  const { data, pagination } = await apiService.get<CheckInsResponse>(
    `/api/v1/rescues/${rescueId}/check-ins`,
    {
      page,
      limit: PAGE_SIZE,
      ...(needsAttention ? { needsAttention: true } : {}),
    }
  );
  return {
    checkIns: data,
    page: pagination.page,
    totalPages: pagination.totalPages,
    total: pagination.total,
  };
};
