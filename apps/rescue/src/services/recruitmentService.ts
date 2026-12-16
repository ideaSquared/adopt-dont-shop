import type { PetType } from '@adopt-dont-shop/lib.types';
import { apiService } from './libraryServices';

export type RecruitmentKind = 'foster' | 'volunteer';
export type RecruitmentStatus = 'submitted' | 'approved' | 'declined' | 'withdrawn';
export type RecruitmentDecision = 'approved' | 'declined';

/** Mirrors the rescue service's strict answers schema (recruitment-answers.ts). */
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
  userId: string;
  kind: RecruitmentKind;
  status: RecruitmentStatus;
  answers: RecruitmentAnswers;
  decidedAt?: string;
  createdAt: string;
};

export type RecruitmentFilter = {
  kind?: RecruitmentKind;
  status?: RecruitmentStatus;
};

class RecruitmentServiceClient {
  async list(rescueId: string, filter: RecruitmentFilter = {}): Promise<RecruitmentApplication[]> {
    const response = await apiService.get<{ data: RecruitmentApplication[] }>(
      `/api/v1/rescues/${encodeURIComponent(rescueId)}/recruitment-applications`,
      filter
    );
    return response.data;
  }

  async decide(
    applicationId: string,
    decision: RecruitmentDecision
  ): Promise<RecruitmentApplication> {
    const response = await apiService.post<{ data: RecruitmentApplication }>(
      `/api/v1/recruitment-applications/${encodeURIComponent(applicationId)}/decision`,
      { decision }
    );
    return response.data;
  }
}

export const recruitmentService = new RecruitmentServiceClient();
