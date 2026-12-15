import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  listMyRecruitmentApplications,
  submitRecruitmentApplication,
  type RecruitmentAnswers,
  type RecruitmentKind,
} from '@/services/recruitmentService';

const myApplicationsKey = (rescueId: string) =>
  ['recruitment-applications', 'mine', rescueId] as const;

export const useMyRecruitmentApplications = (rescueId: string, enabled: boolean) =>
  useQuery({
    queryKey: myApplicationsKey(rescueId),
    queryFn: () => listMyRecruitmentApplications(rescueId),
    enabled: enabled && rescueId !== '',
  });

export const useSubmitRecruitmentApplication = (rescueId: string, kind: RecruitmentKind) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (answers: RecruitmentAnswers) =>
      submitRecruitmentApplication(rescueId, kind, answers),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: myApplicationsKey(rescueId) });
    },
  });
};
