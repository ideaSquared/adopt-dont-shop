import { apiService } from '@adopt-dont-shop/lib.api';
import type { PetType } from '@adopt-dont-shop/lib.types';

export type RecruitmentKind = 'foster' | 'volunteer';

export type RecruitmentStatus = 'submitted' | 'approved' | 'declined' | 'withdrawn';

/**
 * Everything a foster or volunteer application asks. It mirrors the rescue
 * service's strict answers schema (services/rescue/src/grpc/recruitment-answers.ts).
 */
export type RecruitmentAnswers = {
  reason: string;
  experience: string;
  hasOtherPets: boolean;
  hasChildren: boolean;
  speciesComfort: PetType[];
  availability: string;
};

export type RecruitmentApplication = {
  applicationId: string;
  rescueId: string;
  kind: RecruitmentKind;
  status: RecruitmentStatus;
  createdAt: string;
};

/**
 * The signed-in user's own foster and volunteer applications to one rescue,
 * from GET /api/v1/recruitment-applications/mine. The gateway only returns
 * the caller's own.
 */
export const listMyRecruitmentApplications = async (
  rescueId: string
): Promise<RecruitmentApplication[]> => {
  const { data } = await apiService.get<{ data: RecruitmentApplication[] }>(
    '/api/v1/recruitment-applications/mine',
    { rescueId }
  );
  return data;
};

/** Applies to foster or volunteer for a rescue. */
export const submitRecruitmentApplication = async (
  rescueId: string,
  kind: RecruitmentKind,
  answers: RecruitmentAnswers
): Promise<RecruitmentApplication> => {
  const { data } = await apiService.post<{ data: RecruitmentApplication }>(
    `/api/v1/rescues/${encodeURIComponent(rescueId)}/recruitment-applications`,
    { kind, answers }
  );
  return data;
};
