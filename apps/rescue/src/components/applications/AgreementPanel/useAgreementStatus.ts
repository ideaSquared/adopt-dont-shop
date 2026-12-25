import { useMutation, useQuery } from '@tanstack/react-query';
import { libApplicationsService } from '../../../services/libraryServices';

export const useAgreementStatus = (applicationId: string, applicationStatus: string) =>
  useQuery({
    // Approving an application is what asks for the signature, so a status change refetches.
    queryKey: ['applications', applicationId, 'agreement-status', applicationStatus],
    queryFn: () => libApplicationsService.getAgreementStatus(applicationId),
  });

export const useDownloadAgreement = (applicationId: string) =>
  useMutation({
    mutationFn: () => libApplicationsService.downloadSignedAgreement(applicationId),
    // The panel shows the failure: the global mutation toast would be a second message.
    onError: () => undefined,
  });
