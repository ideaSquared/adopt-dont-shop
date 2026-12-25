import type { StatusBadgeVariant } from '@adopt-dont-shop/lib.types';
import type { VisitOutcome } from '../services/myVisitService';
import type { StaffMember } from '../services/staffService';
import type { VisitMode, VisitType } from '../services/visitSlotService';
import type { HomeVisit } from '../types/applications';
import { humanise } from './humanise';

export const VISIT_TYPE_LABELS: Record<VisitType, string> = {
  home_check: 'Home check',
  meet_and_greet: 'Meet and greet',
};

export const VISIT_MODE_LABELS: Record<VisitMode, string> = {
  in_person: 'In person',
  video: 'Video call',
};

export const VISIT_MODE_OPTIONS: { value: VisitMode; label: string }[] = [
  { value: 'in_person', label: VISIT_MODE_LABELS.in_person },
  { value: 'video', label: VISIT_MODE_LABELS.video },
];

export const VISIT_STATUS_BADGES: Record<
  HomeVisit['status'],
  { variant: StatusBadgeVariant; label: string }
> = {
  scheduled: { variant: 'info', label: 'Scheduled' },
  in_progress: { variant: 'warning', label: 'In progress' },
  completed: { variant: 'success', label: 'Completed' },
  cancelled: { variant: 'error', label: 'Cancelled' },
};

const VISIT_OUTCOME_LABELS: Record<VisitType, Record<VisitOutcome, string>> = {
  home_check: {
    approved: 'Approved - Home is suitable',
    conditional: 'Conditional - Some concerns need addressing',
    rejected: 'Rejected - Home is not suitable',
  },
  meet_and_greet: {
    approved: 'Approved - A good match',
    conditional: 'Conditional - Some concerns need addressing',
    rejected: 'Rejected - Not a good match',
  },
};

const VISIT_OUTCOMES: VisitOutcome[] = ['approved', 'conditional', 'rejected'];

export const isVisitOutcome = (value: string): value is VisitOutcome =>
  VISIT_OUTCOMES.some(outcome => outcome === value);

export const visitOutcomeOptions = (
  visitType: VisitType = 'home_check'
): { value: VisitOutcome; label: string }[] =>
  VISIT_OUTCOMES.map(value => ({ value, label: VISIT_OUTCOME_LABELS[visitType][value] }));

/** What to show for a stored outcome. */
export const visitOutcomeLabel = (outcome: string, visitType: VisitType = 'home_check'): string =>
  isVisitOutcome(outcome) ? VISIT_OUTCOME_LABELS[visitType][outcome] : humanise(outcome);

export const VIDEO_LINK_MAX = 2048;

const isHttpsUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname !== '' && !/\s/.test(value);
  } catch {
    return false;
  }
};

/** What is wrong with a video call link someone typed. An empty link is not an error here. */
export const videoLinkError = (videoLink: string): string | undefined => {
  const link = videoLink.trim();
  if (link === '') {
    return undefined;
  }
  if (link.length > VIDEO_LINK_MAX) {
    return `Keep the link to ${VIDEO_LINK_MAX} characters`;
  }
  return isHttpsUrl(link) ? undefined : 'Enter a link that starts with https://';
};

export const staffName = (member: StaffMember): string =>
  `${member.firstName} ${member.lastName}`.trim() || member.email;

/** The name to show for a checker's user id. */
export const checkerName = (staff: ReadonlyArray<StaffMember>, userId: string): string => {
  const member = staff.find(s => s.userId === userId);
  return member ? staffName(member) : 'A former staff member';
};
