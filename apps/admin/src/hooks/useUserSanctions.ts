import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { moderationService, type ModeratorAction } from '@adopt-dont-shop/lib.moderation';

// How often to ask again while a ban/suspend is still waiting for auth. A
// sanction normally lands within seconds; this is only the cadence for seeing
// it land (or be refused) without the moderator reloading.
export const PENDING_SANCTION_REFETCH_MS = 5_000;

const USER_SANCTIONS_KEY = ['user-sanctions'] as const;

export type UserSanctions = {
  // In force: pending or applied (and non-sanction actions such as warnings).
  active: ModeratorAction[];
  // Ban/suspend actions auth permanently refused: the account is NOT restricted.
  refused: ModeratorAction[];
};

const hasPending = (sanctions: UserSanctions | undefined): boolean =>
  sanctions?.active.some(action => action.enforcementState === 'pending') ?? false;

/**
 * The sanctions on one user, with their enforcement state, straight from the
 * server (so the state survives a reload). Refetches on an interval only while
 * a sanction is pending, and stops once none is.
 */
export const useUserSanctions = (userId: string) =>
  useQuery({
    queryKey: [...USER_SANCTIONS_KEY, userId],
    queryFn: async (): Promise<UserSanctions> => {
      const [active, refused] = await Promise.all([
        moderationService.getActiveActions(userId),
        moderationService.getRefusedSanctions(userId),
      ]);
      return { active, refused };
    },
    enabled: userId !== '',
    refetchInterval: query => (hasPending(query.state.data) ? PENDING_SANCTION_REFETCH_MS : false),
  });

/**
 * Returns a function that refetches every sanctions view in use. Call it after
 * recording an action so a new ban/suspend shows up (as pending) without a reload.
 */
export const useRefreshUserSanctions = () => {
  const queryClient = useQueryClient();
  return useCallback(
    () => queryClient.invalidateQueries({ queryKey: USER_SANCTIONS_KEY }),
    [queryClient]
  );
};
