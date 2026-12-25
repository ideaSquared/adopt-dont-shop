import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { EmbedSettingsUpdate } from '@adopt-dont-shop/lib.rescue';
import { rescueService } from '../services/libraryServices';

const embedSettingsKey = (rescueId: string) => ['rescue', rescueId, 'embed-settings'] as const;

export const useEmbedSettings = (rescueId: string) =>
  useQuery({
    queryKey: embedSettingsKey(rescueId),
    queryFn: () => rescueService.getEmbedSettings(rescueId),
  });

export const useUpdateEmbedSettings = (rescueId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (changes: EmbedSettingsUpdate) =>
      rescueService.updateEmbedSettings(rescueId, changes),
    onSuccess: settings => {
      queryClient.setQueryData(embedSettingsKey(rescueId), settings);
    },
    // The form reports save failures itself.
    onError: () => undefined,
  });
};
