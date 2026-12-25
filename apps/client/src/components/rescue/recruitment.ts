import type {
  RecruitmentApplication,
  RecruitmentKind,
  RecruitmentStatus,
} from '@/services/recruitmentService';

// Rollout gate for the foster and volunteer forms (#1921). Off, missing or
// before Statsig loads, the calls to action and the form are not shown.
// Remove once fully rolled out.
export const RECRUITMENT_FORMS_GATE = 'rescue_recruitment_forms';

export const RECRUITMENT_KINDS: ReadonlyArray<RecruitmentKind> = ['foster', 'volunteer'];

export const isRecruitmentKind = (value: string | undefined): value is RecruitmentKind =>
  RECRUITMENT_KINDS.some(kind => kind === value);

export const recruitmentApplyPath = (rescueId: string, kind: RecruitmentKind): string =>
  `/rescues/${encodeURIComponent(rescueId)}/apply/${kind}`;

export const fosterAvailabilityPath = (rescueId: string): string =>
  `/rescues/${encodeURIComponent(rescueId)}/foster/availability`;

// Must match the link services/notifications puts in placement request notifications.
export const fosterRequestPath = (requestId: string): string =>
  `/foster/requests/${encodeURIComponent(requestId)}`;

export const loginPathFor = (returnPath: string): string =>
  `/login?redirect=${encodeURIComponent(returnPath)}`;

// The rescue service allows one live (submitted or approved) application per
// person, rescue and kind; a declined or withdrawn one can be followed by a new one.
const LIVE_STATUSES: ReadonlyArray<RecruitmentStatus> = ['submitted', 'approved'];

export const findLiveApplication = (
  applications: ReadonlyArray<RecruitmentApplication> | undefined,
  kind: RecruitmentKind
): RecruitmentApplication | undefined =>
  applications?.find(
    application => application.kind === kind && LIVE_STATUSES.includes(application.status)
  );
