import { apiService } from '@/services';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

export type WaitlistEntryStatus = 'waiting' | 'invited' | 'converted' | 'left' | 'expired';

export type WaitlistEntry = {
  entry_id: string;
  pet_id: string;
  status: WaitlistEntryStatus;
  created_at: string;
  invited_at: string | null;
  invite_expires_at: string | null;
};

type MyWaitlistPosition = { entry: WaitlistEntry | null; position: number };

/** Whether the pet is paused. The public view carries no counts. */
export const useApplicationCapacity = (petId: string | undefined, enabled: boolean) =>
  useQuery({
    queryKey: ['pets', petId, 'application-capacity'],
    queryFn: () =>
      apiService.get<{ applications_paused: boolean }>(
        `/api/v1/pets/${petId}/application-capacity`
      ),
    enabled: enabled && !!petId,
  });

/** The signed-in adopter's waitlist entry for the pet, with their position. */
export const useMyWaitlistEntry = (petId: string | undefined, enabled: boolean) =>
  useQuery({
    queryKey: ['pets', petId, 'waitlist', 'me'],
    queryFn: () => apiService.get<MyWaitlistPosition>(`/api/v1/pets/${petId}/waitlist/me`),
    enabled: enabled && !!petId,
  });

const useWaitlistMutation = (petId: string, request: () => Promise<unknown>) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['pets', petId, 'waitlist'] }),
        queryClient.invalidateQueries({ queryKey: ['pets', petId, 'application-capacity'] }),
      ]),
    // The caller shows the server's message (e.g. a 409 refusal); opt out of the app-wide generic toast.
    onError: () => undefined,
  });
};

export const useJoinWaitlist = (petId: string) =>
  useWaitlistMutation(petId, () => apiService.post(`/api/v1/pets/${petId}/waitlist`));

export const useLeaveWaitlist = (petId: string) =>
  useWaitlistMutation(petId, () => apiService.delete(`/api/v1/pets/${petId}/waitlist`));
