import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getMyFosterProfile,
  updateMyFosterProfile,
  type FosterAvailability,
} from '@/services/fosterProfileService';

const myFosterProfileKey = (rescueId: string) => ['foster-profile', 'mine', rescueId] as const;

export const useMyFosterProfile = (rescueId: string) =>
  useQuery({
    queryKey: myFosterProfileKey(rescueId),
    queryFn: () => getMyFosterProfile(rescueId),
    enabled: rescueId !== '',
  });

export const useUpdateMyFosterProfile = (rescueId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (availability: FosterAvailability) => updateMyFosterProfile(rescueId, availability),
    onSuccess: profile => {
      queryClient.setQueryData(myFosterProfileKey(rescueId), profile);
    },
  });
};
