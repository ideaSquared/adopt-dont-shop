import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getCheckInSettings, updateCheckInSettings } from '../services/checkInSettingsService';

const checkInSettingsKey = (rescueId: string | undefined) => [
  'rescue',
  rescueId,
  'check-in-settings',
];

export const useCheckInSettings = (rescueId: string | undefined) =>
  useQuery({
    queryKey: checkInSettingsKey(rescueId),
    queryFn: () =>
      rescueId ? getCheckInSettings(rescueId) : Promise.reject(new Error('No rescue ID')),
    enabled: Boolean(rescueId),
  });

export const useUpdateCheckInSettings = (rescueId: string | undefined) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (settings: { enabled: boolean; offsetsDays?: number[] }) =>
      rescueId
        ? updateCheckInSettings(rescueId, settings)
        : Promise.reject(new Error('No rescue ID')),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: checkInSettingsKey(rescueId) }),
    // The policy form reports save failures itself.
    onError: () => undefined,
  });
};
