import { useQuery } from '@tanstack/react-query';
import { apiService, createGatewayClient, type GatewayResponse } from '@adopt-dont-shop/lib.api';

const gateway = createGatewayClient(apiService);

// The staff waitlist response as the gateway publishes it: the cap, open
// application count and waitlist length, plus the entries themselves.
export type PetWaitlistSummary = GatewayResponse<'/api/v1/pets/{id}/waitlist', 'get'>;

/**
 * Staff view of a pet's application capacity: the cap, how many applications
 * are open and how long the waitlist is. Idle while `enabled` is false so a
 * rescue without the feature (or a user without applications.read) never
 * fires the request.
 */
export const usePetWaitlist = (petId: string, enabled: boolean) =>
  useQuery({
    queryKey: ['pets', petId, 'waitlist'],
    queryFn: () => gateway.get('/api/v1/pets/{id}/waitlist', { path: { id: petId } }),
    enabled,
    retry: false,
  });
