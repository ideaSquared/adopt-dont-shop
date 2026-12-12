import { apiService } from '@adopt-dont-shop/lib.api';

export type CheckInMood = 'going_well' | 'some_challenges' | 'struggling';

export type AdopterCheckIn = {
  checkInId: string;
  applicationId: string;
  rescueId: string;
  petId: string;
  offsetDays: number;
  dueAt: string;
  sentAt: string;
  respondedAt: string | null;
  mood: CheckInMood | null;
};

export type CheckInAnswer = {
  mood: CheckInMood;
  note?: string;
};

/**
 * The signed-in adopter's check-ins that are sent and not yet answered, from
 * GET /api/v1/check-ins. The gateway only returns the caller's own.
 */
export const listMyPendingCheckIns = async (): Promise<AdopterCheckIn[]> => {
  const { data } = await apiService.get<{ data: AdopterCheckIn[] }>('/api/v1/check-ins');
  return data;
};

/**
 * Answers one check-in. The note is optional and only the rescue's staff see
 * it; a blank note is not sent.
 */
export const respondToCheckIn = async (
  checkInId: string,
  { mood, note }: CheckInAnswer
): Promise<AdopterCheckIn | null> => {
  const trimmed = note?.trim();
  const { data } = await apiService.post<{ data: AdopterCheckIn | null }>(
    `/api/v1/check-ins/${encodeURIComponent(checkInId)}/response`,
    trimmed ? { mood, note: trimmed } : { mood }
  );
  return data;
};

/**
 * Opens (or reuses) the rescue chat for an adoption's application through the
 * gateway's POST /api/v1/chats (OpenChat). With no other user, the chat
 * service gives the adopter the chat staff already opened with them, or a
 * rescue-inbox chat every staff member of the rescue can answer. Returns the
 * chat id.
 */
export const openRescueChat = async (applicationId: string): Promise<string> => {
  const { chat } = await apiService.post<{ chat: { chatId: string } }>('/api/v1/chats', {
    applicationId,
  });
  return chat.chatId;
};
