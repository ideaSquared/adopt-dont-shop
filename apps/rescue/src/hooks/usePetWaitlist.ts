import { useQuery } from '@tanstack/react-query';
import { apiService } from '@adopt-dont-shop/lib.api';

export type PetWaitlistSummary = {
  open_application_count: number;
  max_open_applications: number | null;
  waitlist_length: number;
};

/**
 * Staff view of a pet's application capacity: the cap, how many applications
 * are open and how long the waitlist is. Idle while `enabled` is false so a
 * rescue without the feature (or a user without applications.read) never
 * fires the request.
 */
export const usePetWaitlist = (petId: string, enabled: boolean) =>
  useQuery({
    queryKey: ['pets', petId, 'waitlist'],
    queryFn: () => apiService.get<PetWaitlistSummary>(`/api/v1/pets/${petId}/waitlist`),
    enabled,
    retry: false,
  });
