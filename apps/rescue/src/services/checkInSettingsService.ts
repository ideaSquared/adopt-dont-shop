import { apiService } from '@adopt-dont-shop/lib.api';

export type CheckInSettings = {
  enabled: boolean;
  offsetsDays: number[];
};

type CheckInSettingsResponse = { data: CheckInSettings & { rescueId: string } };

/**
 * A rescue's post-adoption check-in schedule, from
 * GET /api/v1/rescues/:rescueId/check-in-settings.
 */
export const getCheckInSettings = async (rescueId: string): Promise<CheckInSettings> => {
  const { data } = await apiService.get<CheckInSettingsResponse>(
    `/api/v1/rescues/${rescueId}/check-in-settings`
  );
  return { enabled: data.enabled, offsetsDays: data.offsetsDays };
};

/**
 * Saves the schedule. Omitting `offsetsDays` keeps the stored offsets (or
 * the defaults when the rescue has none); the service requires them unique
 * and ascending.
 */
export const updateCheckInSettings = async (
  rescueId: string,
  settings: { enabled: boolean; offsetsDays?: number[] }
): Promise<CheckInSettings> => {
  const { data } = await apiService.put<CheckInSettingsResponse>(
    `/api/v1/rescues/${rescueId}/check-in-settings`,
    settings
  );
  return { enabled: data.enabled, offsetsDays: data.offsetsDays };
};
