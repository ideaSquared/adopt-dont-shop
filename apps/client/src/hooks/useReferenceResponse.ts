import { useMutation, useQuery } from '@tanstack/react-query';
import type { ReferenceResponse } from '@adopt-dont-shop/lib.validation';
import {
  getReferenceRequest,
  isConnectionFailure,
  submitReferenceResponse,
} from '@/services/referenceResponseService';

export const useReferenceRequest = (token: string) =>
  useQuery({
    queryKey: ['reference-response', token],
    queryFn: () => getReferenceRequest(token),
    // Each check counts towards the link's rate limit, and a later one could replace a half-filled
    // form. Sending the answers says whether the link still works.
    staleTime: Infinity,
    refetchOnReconnect: false,
    retry: (failures, error) => failures < 1 && isConnectionFailure(error),
    // Fail when offline, so the page can say so, instead of waiting for a connection.
    networkMode: 'always',
  });

export const useSubmitReferenceResponse = (token: string) =>
  useMutation({
    mutationFn: (answers: ReferenceResponse) => submitReferenceResponse(token, answers),
    networkMode: 'always',
    // The page reports failures itself, so skip the app's default toast.
    onError: () => undefined,
  });
