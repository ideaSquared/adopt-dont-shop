import type { StaffMember } from '../services/staffService';
import type { VisitMode, VisitType } from '../services/visitSlotService';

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
