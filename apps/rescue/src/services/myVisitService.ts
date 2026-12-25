import type { HomeVisit } from '../types/applications';
import { apiService } from './libraryServices';
import type { VisitMode, VisitType } from './visitSlotService';

export type VisitOutcome = NonNullable<HomeVisit['outcome']>;

/** A visit assigned to the signed-in checker, with what they need to carry it out. */
export type MyVisit = {
  id: string;
  applicationId: string;
  scheduledDate: string;
  scheduledTime: string;
  scheduledAt?: string;
  status: HomeVisit['status'];
  visitType: VisitType;
  mode: VisitMode;
  videoLink?: string;
  notes?: string;
  outcome?: VisitOutcome;
  outcomeNotes?: string;
  completedAt?: string;
  applicantName?: string;
  applicantPhone?: string;
  address?: string;
  petType?: string;
  petBreed?: string;
};

export type RecordedOutcome = { outcome: VisitOutcome; outcomeNotes: string };

const visitUrl = ({ applicationId, id }: Pick<MyVisit, 'applicationId' | 'id'>): string =>
  `/api/v1/applications/${encodeURIComponent(applicationId)}/home-visits/${encodeURIComponent(id)}`;

/**
 * The visits assigned to the signed-in checker (#1929 backend, #1931 UI). A checker may start and
 * complete their own visits; everything else about a visit is for staff.
 */
export const myVisitService = {
  async list(): Promise<MyVisit[]> {
    const response = await apiService.get<{ visits: MyVisit[] }>('/api/v1/home-visits/mine');
    return response.visits;
  },

  async start(visit: MyVisit): Promise<void> {
    await apiService.put<unknown>(visitUrl(visit), { status: 'in_progress' });
  },

  async complete(visit: MyVisit, { outcome, outcomeNotes }: RecordedOutcome): Promise<void> {
    await apiService.put<unknown>(visitUrl(visit), {
      status: 'completed',
      outcome,
      outcome_notes: outcomeNotes,
      completed_at: new Date().toISOString(),
    });
  },
};
