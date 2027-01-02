import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, AuthorizationError, ConflictError } from '@adopt-dont-shop/lib.api';
import { toast } from '@adopt-dont-shop/lib.components';
import { applicationService } from '../services/applicationService';

// Under the application's details key, so saving a check by hand refreshes these too.
const summariesKey = (applicationId: string) =>
  ['applications', 'rescue-details', applicationId, 'reference-checks'] as const;

const sendErrorMessage = (error: unknown): string => {
  if (error instanceof ConflictError) {
    return "This request can't be sent any more. The details shown are now up to date.";
  }
  if (error instanceof AuthorizationError) {
    return 'The email was not sent. Reload the page, then try again.';
  }
  if (error instanceof ApiError && error.status === 429) {
    return 'Too many requests were sent. Wait a minute, then try again.';
  }
  return "We couldn't confirm that the email was sent. Check the number of emails sent before you try again.";
};

export const useReferenceCheckSummaries = (applicationId: string, enabled: boolean) =>
  useQuery({
    queryKey: summariesKey(applicationId),
    queryFn: () => applicationService.getReferenceCheckSummaries(applicationId),
    enabled,
    staleTime: 0,
  });

export const useSendReferenceRequest = (applicationId: string, referenceId: string) => {
  const queryClient = useQueryClient();
  const mutationKey = ['reference-request', applicationId, referenceId];
  const isSending = useIsMutating({ mutationKey, exact: true }) > 0;

  const { mutate } = useMutation({
    mutationKey,
    mutationFn: (_contactName: string) =>
      applicationService.sendReferenceRequest(applicationId, referenceId),
    onSuccess: (_data, contactName) => {
      toast.success(`Request email sent to ${contactName}`);
    },
    onError: error => {
      toast.error(sendErrorMessage(error));
    },
    // Awaited, so the button stays busy until the new count is on screen. After an error too: the
    // email may have gone even though the answer never arrived.
    onSettled: () => queryClient.invalidateQueries({ queryKey: summariesKey(applicationId) }),
  });

  const send = (contactName: string) => {
    // Read from the cache, not from isSending: a second click can land before the next render.
    if (queryClient.isMutating({ mutationKey, exact: true }) > 0) {
      return;
    }
    mutate(contactName);
  };

  return { send, isSending };
};
