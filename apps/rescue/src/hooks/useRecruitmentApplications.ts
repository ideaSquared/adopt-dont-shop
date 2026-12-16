import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  recruitmentService,
  type RecruitmentDecision,
  type RecruitmentFilter,
} from '../services/recruitmentService';

const RECRUITMENT_KEY = ['recruitment', 'applications'] as const;

/** The rescue's foster and volunteer applications (#1922). Waits for the rescue id. */
export const useRecruitmentApplications = (rescueId: string | null, filter: RecruitmentFilter) =>
  useQuery({
    queryKey: [...RECRUITMENT_KEY, rescueId, filter],
    queryFn: () => recruitmentService.list(rescueId ?? '', filter),
    enabled: rescueId !== null,
    staleTime: 0,
  });

/** Approve or decline one application. Approving a foster also creates their foster profile. */
export const useDecideRecruitmentApplication = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      applicationId,
      decision,
    }: {
      applicationId: string;
      decision: RecruitmentDecision;
    }) => recruitmentService.decide(applicationId, decision),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: RECRUITMENT_KEY }),
  });
};
