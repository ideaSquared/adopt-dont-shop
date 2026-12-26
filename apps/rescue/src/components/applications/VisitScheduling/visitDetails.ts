import type { VisitMode } from '../../../services/visitSlotService';
import type { HomeVisit } from '../../../types/applications';
import { videoLinkError } from '../../../utils/visits';

/** How a visit happens and who does it: set when scheduling, and changeable afterwards. */
export type VisitDetails = {
  mode: VisitMode;
  videoLink: string;
  /** The checker's user id. */
  assignedStaff: string;
};

export const EMPTY_VISIT_DETAILS: VisitDetails = {
  mode: 'in_person',
  videoLink: '',
  assignedStaff: '',
};

export const visitDetailsOf = (visit: HomeVisit): VisitDetails => ({
  mode: visit.mode ?? 'in_person',
  videoLink: visit.videoLink ?? '',
  assignedStaff: visit.assignedStaff,
});

/** A video visit needs a link; the service refuses one without it. */
export const canSaveVisitDetails = ({ mode, videoLink, assignedStaff }: VisitDetails): boolean =>
  assignedStaff !== '' &&
  (mode === 'in_person' || (videoLink.trim() !== '' && videoLinkError(videoLink) === undefined));

/** A link typed before switching back to an in-person visit is not sent. */
export const toVisitDetailsData = ({ mode, videoLink, assignedStaff }: VisitDetails) => ({
  mode,
  ...(mode === 'video' ? { videoLink: videoLink.trim() } : {}),
  assignedStaff,
});
