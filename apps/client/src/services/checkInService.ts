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
