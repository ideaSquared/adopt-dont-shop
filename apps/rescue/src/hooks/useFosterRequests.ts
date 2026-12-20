import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fosterService } from '../services/fosterService';
import {
  fosterRequestService,
  type FosterMatchCriteria,
  type FosterRequest,
  type FosterRequestStatus,
  type SendFosterRequestInput,
} from '../services/fosterRequestService';

const REQUESTS_KEY = ['foster', 'requests'] as const;
const PLACEMENTS_KEY = ['foster', 'placements'] as const;
const EMPTY_CRITERIA: FosterMatchCriteria = { species: '', size: '', neededBy: '' };

/** The rescue's placement requests with their replies, newest first. Waits for the rescue id. */
export const useFosterRequests = (rescueId: string | null, status?: FosterRequestStatus) =>
  useQuery({
    queryKey: [...REQUESTS_KEY, rescueId, status ?? 'all'],
    queryFn: () => fosterRequestService.list(rescueId ?? '', status),
    enabled: rescueId !== null,
    staleTime: 0,
  });

/** How many fosters a request would go to. Waits until the rescue and the criteria are known. */
export const useFosterMatchCount = (
  rescueId: string | null,
  criteria: FosterMatchCriteria | null
) =>
  useQuery({
    queryKey: ['foster', 'match-count', rescueId, criteria],
    queryFn: () => fosterRequestService.countMatches(rescueId ?? '', criteria ?? EMPTY_CRITERIA),
    enabled: rescueId !== null && criteria !== null,
  });

export const useSendFosterRequest = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: SendFosterRequestInput) => fosterRequestService.send(input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: REQUESTS_KEY }),
  });
};

export const useCancelFosterRequest = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (requestId: string) => fosterRequestService.close(requestId, 'cancelled'),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: REQUESTS_KEY }),
  });
};

const stillOpenMessage = (cause: unknown): string =>
  `The foster placement was created, but the request is still open: ${
    cause instanceof Error ? cause.message : 'please close it as filled.'
  }`;

/**
 * Assign a foster who replied: create the placement through the existing placement path, then
 * mark the request filled. When the placement works but closing fails, the error says so, so
 * staff do not create a second placement.
 */
export const useAssignFoster = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      request,
      fosterUserId,
    }: {
      request: FosterRequest;
      fosterUserId: string;
    }) => {
      await fosterService.create({
        petId: request.petId,
        fosterUserId,
        rescueId: request.rescueId,
        startDate: new Date(`${request.neededBy}T00:00:00.000Z`).toISOString(),
      });
      try {
        return await fosterRequestService.close(request.requestId, 'filled');
      } catch (err) {
        throw new Error(stillOpenMessage(err));
      }
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: REQUESTS_KEY }),
        queryClient.invalidateQueries({ queryKey: PLACEMENTS_KEY }),
      ]),
  });
};
