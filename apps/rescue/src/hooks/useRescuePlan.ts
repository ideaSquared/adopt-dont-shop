import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@adopt-dont-shop/lib.auth';
import { PLAN_LIMITS, resolveEffectivePlan, type RescuePlan } from '@adopt-dont-shop/lib.types';
import { petManagementService } from '@adopt-dont-shop/lib.pets';
import { apiService } from '../services/libraryServices';
import { staffService } from '../services/staffService';

type RescuePlanView = { plan?: string; plan_expires_at?: string | null };

export type RescuePlanState = {
  rescueId: string;
  plan: RescuePlan;
  /** When a paid plan ends, as an ISO timestamp. null = no end date. */
  expiresAt: string | null;
  activePets: number;
  staffSeats: number;
};

const fetchRescuePlan = async (): Promise<RescuePlanState | null> => {
  const rescueId = await staffService.getMyRescueId();
  if (!rescueId) {
    return null;
  }
  const [rescue, petStats, staff] = await Promise.all([
    apiService.get<{ data: RescuePlanView }>(`/api/v1/rescues/${rescueId}`),
    petManagementService.getPetStatistics(rescueId),
    staffService.getRescueStaff(),
  ]);
  const plan = resolveEffectivePlan(rescue.data.plan, rescue.data.plan_expires_at, new Date());
  return {
    rescueId,
    plan,
    expiresAt: plan === 'free' ? null : (rescue.data.plan_expires_at ?? null),
    // Matches the backend's count: adopted, deceased and not-available pets
    // do not use a slot.
    activePets:
      petStats.available +
      petStats.pending +
      petStats.foster +
      petStats.medicalHold +
      petStats.behavioralHold,
    staffSeats: staff.length,
  };
};

/**
 * The signed-in user's rescue plan and how much of it is used. `data` is null
 * for a user with no rescue.
 */
export const useRescuePlan = () => {
  const { user } = useAuth();
  const userId = user?.userId;
  const query = useQuery({
    queryKey: ['rescue', 'plan', userId],
    queryFn: fetchRescuePlan,
    enabled: Boolean(userId),
  });
  const state = query.data ?? null;
  const limits = state ? PLAN_LIMITS[state.plan] : null;
  return {
    state,
    isLoading: query.isPending,
    isError: query.isError,
    refetch: query.refetch,
    petLimitReached:
      state !== null &&
      limits !== null &&
      limits.maxActivePets !== null &&
      state.activePets >= limits.maxActivePets,
    staffLimitReached:
      state !== null &&
      limits !== null &&
      limits.maxStaffSeats !== null &&
      state.staffSeats >= limits.maxStaffSeats,
  };
};
