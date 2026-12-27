// What an adopter may read about their own application (#1932).
//
// They see when and how a visit happens and whether it is done. Who the checker is, what staff
// wrote and what the visit concluded are the rescue's own assessment, so they are left out here
// rather than hidden by the app.

import { hasPermission, requirePermission, type Principal } from '@adopt-dont-shop/authz';
import {
  APPLICATIONS_VIEW,
  APPLICATIONS_VIEW_ANY,
  type RescueId,
} from '@adopt-dont-shop/lib.types';
import {
  ApplicationsV1,
  type Application,
  type HomeVisitRecord,
  type LandlordConsent,
  type TimelineEntry,
} from '@adopt-dont-shop/proto';

const S = ApplicationsV1.ApplicationStatus;

// The rescue's staff and platform callers. Everyone else who can read an application is its
// adopter.
export function seesStaffDetail(principal: Principal, rescueId: string): boolean {
  return (
    hasPermission(principal, APPLICATIONS_VIEW_ANY) ||
    // A plain string from the read model; RescueId is a brand with no runtime form.
    requirePermission(principal, APPLICATIONS_VIEW, { rescueId: rescueId as RescueId })
  );
}

// The reasons go too: one column holds whichever of the adopter and staff wrote last.
export function toAdopterVisit(visit: HomeVisitRecord): HomeVisitRecord {
  const {
    assignedStaff: _assignedStaff,
    notes: _notes,
    outcome: _outcome,
    outcomeNotes: _outcomeNotes,
    rescheduleReason: _rescheduleReason,
    cancelledReason: _cancelledReason,
    ...visible
  } = visit;
  return visible;
}

// Who decided is kept only when it was the adopter, by withdrawing.
export function toAdopterApplication(application: Application): Application {
  const {
    homeVisitOutcome: _homeVisitOutcome,
    homeVisitNotes: _homeVisitNotes,
    decidedBy,
    ...visible
  } = application;
  return decidedBy === application.adopterId ? { ...visible, decidedBy } : visible;
}

export function toAdopterConsent(consent: LandlordConsent): LandlordConsent {
  const { verifiedBy: _verifiedBy, ...visible } = consent;
  return visible;
}

// A decision's note is written to the adopter, and a withdrawal's reason by them. Notes on the
// steps in between are staff notes.
const ADOPTER_NOTE_STATUSES: ReadonlySet<ApplicationsV1.ApplicationStatus> = new Set([
  S.APPLICATION_STATUS_APPROVED,
  S.APPLICATION_STATUS_REJECTED,
  S.APPLICATION_STATUS_WITHDRAWN,
]);

// Entries keep the actor only where it is the adopter, so an app can say "you" and staff stay
// unnamed.
export function toAdopterTimeline(
  entries: ReadonlyArray<TimelineEntry>,
  adopterId: string
): TimelineEntry[] {
  return entries.map(entry => {
    const { note, ...rest } = entry;
    return {
      ...rest,
      actorUserId: entry.actorUserId === adopterId ? adopterId : '',
      ...(note !== undefined && ADOPTER_NOTE_STATUSES.has(entry.toStatus) ? { note } : {}),
    };
  });
}
