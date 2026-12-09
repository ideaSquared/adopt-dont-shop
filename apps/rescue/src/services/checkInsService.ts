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

/**
 * Opens (or reuses) the chat between the signed-in staff member and the
 * adopter, attached to the adoption's application, through the gateway's
 * POST /api/v1/chats (OpenChat). Returns the chat id.
 */
export const openAdopterChat = async ({
  applicationId,
  adopterId,
}: Pick<RescueCheckIn, 'applicationId' | 'adopterId'>): Promise<string> => {
  const { chat } = await apiService.post<{ chat: { chatId: string } }>('/api/v1/chats', {
    applicationId,
    otherUserId: adopterId,
  });
  return chat.chatId;
};
