import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@adopt-dont-shop/lib.auth';
import { myVisitService, type MyVisit, type RecordedOutcome } from '../services/myVisitService';

const MY_VISITS_KEY = ['my-visits'] as const;

/** The visits assigned to the signed-in user, soonest first. */
export const useMyVisits = () => {
  const { user } = useAuth();
  return useQuery({
    queryKey: [...MY_VISITS_KEY, user?.userId],
    queryFn: () => myVisitService.list(),
    enabled: Boolean(user?.userId),
    staleTime: 0,
  });
};

// Staff can reassign, cancel or finish a visit meanwhile. Reload either way so the page shows that.
const useReloadMyVisits = () => {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: MY_VISITS_KEY });
};

export const useStartVisit = () => {
  const reload = useReloadMyVisits();
  return useMutation({
    mutationFn: (visit: MyVisit) => myVisitService.start(visit),
    onSettled: reload,
  });
};

export const useCompleteVisit = () => {
  const reload = useReloadMyVisits();
  return useMutation({
    mutationFn: ({ visit, recorded }: { visit: MyVisit; recorded: RecordedOutcome }) =>
      myVisitService.complete(visit, recorded),
    onSettled: reload,
  });
};
