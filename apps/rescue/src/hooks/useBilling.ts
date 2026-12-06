import { useMutation, useQuery } from '@tanstack/react-query';
import { apiService } from '../services/libraryServices';

// Where the rescue's paid subscription stands (GET /api/v1/rescues/:id/billing, #2364).
export type BillingStatus = {
  status: 'none' | 'active' | 'past_due' | 'canceled';
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  pendingPlan: string | null;
  /** When the paid plan stops applying: the end of the grace period while a payment is overdue. */
  planEndsAt: string | null;
};

/**
 * The subscription's status. Off until `enabled`: the route only exists with billing on, and only
 * a rescue admin may read it, so it is never asked for otherwise. A refusal reads as no status.
 */
export const useBillingStatus = (rescueId: string | undefined, enabled: boolean) =>
  useQuery({
    queryKey: ['rescue', 'billing', rescueId],
    queryFn: async (): Promise<BillingStatus> => {
      const response = await apiService.get<{ success: boolean; data: BillingStatus }>(
        `/api/v1/rescues/${rescueId}/billing`
      );
      return response.data;
    },
    enabled: enabled && Boolean(rescueId),
    retry: false,
  });

export type CheckoutRequest = {
  plan: string;
  promotionCode?: string;
  successUrl: string;
  cancelUrl: string;
};

export type CheckoutSession = { sessionId: string; url: string };

/** Starts a checkout for a paid plan; resolves with where to send the person to pay. */
export const useStartCheckout = (rescueId: string) =>
  useMutation({
    mutationFn: async (request: CheckoutRequest): Promise<CheckoutSession> => {
      const response = await apiService.post<{
        success: boolean;
        data: CheckoutSession;
      }>(`/api/v1/rescues/${rescueId}/billing/checkout-session`, request);
      if (!response.success) {
        throw new Error('Checkout could not be started');
      }
      return response.data;
    },
  });
