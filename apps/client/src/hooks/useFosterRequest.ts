import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ConflictError, NotFoundError } from '@adopt-dont-shop/lib.api';
import {
  getFosterRequest,
  respondToFosterRequest,
  type FosterRequest,
  type FosterRequestReplyInput,
} from '@/services/fosterRequestService';

const fosterRequestKey = (requestId: string) => ['foster-requests', requestId] as const;

export const useFosterRequest = (requestId: string) =>
  useQuery({
    queryKey: fosterRequestKey(requestId),
    queryFn: () => getFosterRequest(requestId),
    enabled: requestId !== '',
    // The rescue can close a request at any moment, so every visit checks again.
    staleTime: 0,
  });

export const useRespondToFosterRequest = (requestId: string) => {
  const queryClient = useQueryClient();
  const queryKey = fosterRequestKey(requestId);
  return useMutation({
    mutationFn: (reply: FosterRequestReplyInput) => respondToFosterRequest(requestId, reply),
    onSuccess: saved => {
      queryClient.setQueryData<FosterRequest | null>(
        queryKey,
        request =>
          request && {
            ...request,
            responses: [...request.responses.filter(r => r.userId !== saved.userId), saved],
          }
      );
    },
    // The page reports failures itself. A refusal means the request changed since it was loaded
    // (closed, or no longer sent to this person), so load it again and show what is true now.
    onError: async error => {
      if (error instanceof ConflictError || error instanceof NotFoundError) {
        await queryClient.invalidateQueries({ queryKey });
      }
    },
  });
};
