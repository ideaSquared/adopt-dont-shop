import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SignAgreementRequest } from '@adopt-dont-shop/lib.applications';
import { applicationService } from '@/services';

const toSignKey = (applicationId: string) => ['applications', applicationId, 'agreement-to-sign'];
const signedKey = (applicationId: string) => ['applications', applicationId, 'signed-agreement'];

export const useAgreementToSign = (applicationId: string) =>
  useQuery({
    queryKey: toSignKey(applicationId),
    queryFn: () => applicationService.getAgreementToSign(applicationId),
    // The text must not change under someone who is reading it. Signing an old version is refused,
    // and that is when it is reloaded.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

export const useSignedAgreement = (applicationId: string, enabled: boolean) =>
  useQuery({
    queryKey: signedKey(applicationId),
    queryFn: () => applicationService.getSignedAgreement(applicationId),
    enabled,
  });

export const useSignAgreement = (applicationId: string, onSigned: () => void) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: SignAgreementRequest) =>
      applicationService.signAgreement(applicationId, request),
    // Not a mutate() callback: updating the cache unmounts the form, and those would not run.
    onSuccess: signed => {
      onSigned();
      queryClient.setQueryData(signedKey(applicationId), signed);
      queryClient.setQueryData(toSignKey(applicationId), null);
    },
    // The form shows the failure: the global mutation toast would be a second message.
    onError: () => undefined,
  });
};

export const useDownloadSignedAgreement = (applicationId: string) =>
  useMutation({
    mutationFn: () => applicationService.downloadSignedAgreement(applicationId),
    onError: () => undefined,
  });
