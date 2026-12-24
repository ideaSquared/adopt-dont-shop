import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AgreementSettings, AgreementTemplateForm } from '@adopt-dont-shop/lib.rescue';
import { rescueService } from '../services/libraryServices';

const agreementKey = (rescueId: string, part: 'template' | 'versions' | 'settings') =>
  ['rescue', rescueId, 'adoption-agreement', part] as const;

export const useAgreementTemplate = (rescueId: string) =>
  useQuery({
    queryKey: agreementKey(rescueId, 'template'),
    queryFn: () => rescueService.getAgreementTemplate(rescueId),
  });

export const useAgreementVersions = (rescueId: string) =>
  useQuery({
    queryKey: agreementKey(rescueId, 'versions'),
    queryFn: () => rescueService.listAgreementTemplateVersions(rescueId),
  });

export const useAgreementSettings = (rescueId: string) =>
  useQuery({
    queryKey: agreementKey(rescueId, 'settings'),
    queryFn: () => rescueService.getAgreementSettings(rescueId),
  });

export const useSaveAgreementTemplate = (rescueId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (template: AgreementTemplateForm) =>
      rescueService.saveAgreementTemplateVersion(rescueId, template),
    onSuccess: version => {
      // Show the text that was saved even if a refetch would fail: the editor drops its draft now.
      queryClient.setQueryData(agreementKey(rescueId, 'template'), version);
      void queryClient.invalidateQueries({ queryKey: agreementKey(rescueId, 'versions') });
    },
    // The form reports save failures itself.
    onError: () => undefined,
  });
};

export const useUpdateAgreementSettings = (rescueId: string) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (settings: AgreementSettings) =>
      rescueService.updateAgreementSettings(rescueId, settings),
    onSuccess: settings => {
      queryClient.setQueryData(agreementKey(rescueId, 'settings'), settings);
    },
    // The form reports save failures itself.
    onError: () => undefined,
  });
};
