// Visit entries for the application timeline (#1934).
//
// Visits live in home_visits, not in the application event stream, so booking, reschedule,
// cancellation and outcome never reach buildTimeline. They are read here and merged in by
// getApplication.
//
// A visit entry is never a status change: from_status and to_status stay UNSPECIFIED and `kind`
// says what happened. A meet-and-greet in particular never moves the application's status.
//
// Only ids, times, the visit type and the outcome value leave this module. The adopter's cancel
// and reschedule reasons and the checker's notes are free text and are never selected.

import { ApplicationsV1, type TimelineEntry } from '@adopt-dont-shop/proto';

import type { Queryable } from './event-store.js';

const K = ApplicationsV1.TimelineEntryKind;
const UNSPECIFIED = ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_UNSPECIFIED;

const KINDS = {
  booked: K.TIMELINE_ENTRY_KIND_VISIT_BOOKED,
  rescheduled: K.TIMELINE_ENTRY_KIND_VISIT_RESCHEDULED,
  cancelled: K.TIMELINE_ENTRY_KIND_VISIT_CANCELLED,
  completed: K.TIMELINE_ENTRY_KIND_VISIT_COMPLETED,
  outcome: K.TIMELINE_ENTRY_KIND_VISIT_OUTCOME,
} as const;

type VisitEntryRow = {
  entry_id: string;
  visit_id: string;
  visit_type: string;
  kind: keyof typeof KINDS;
  occurred_at: Date;
  actor_user_id: string | null;
  scheduled_at: Date | null;
  outcome: string | null;
};

// Booking is the transition into 'scheduled' from nothing. A visit is booked for the time it
// first had, so a booking keeps its original slot time after later reschedules. Each outcome row
// is one write of a changed outcome, so it carries its own writer and time. Entries at the same
// instant sort by what happened first (a request that moves a visit and then cancels it), then
// by id so the order is stable.
const VISIT_ENTRIES_SQL = `
  SELECT entry_id, visit_id, visit_type, kind, occurred_at, actor_user_id, scheduled_at, outcome
    FROM (
      SELECT t.transition_id::text AS entry_id, v.visit_id, v.visit_type,
             CASE
               WHEN t.from_status IS NULL AND t.to_status = 'scheduled' THEN 'booked'
               WHEN t.to_status = 'cancelled' THEN 'cancelled'
               WHEN t.to_status = 'completed' THEN 'completed'
             END AS kind,
             t.transitioned_at AS occurred_at, t.transitioned_by AS actor_user_id,
             CASE
               WHEN t.from_status IS NULL AND t.to_status = 'scheduled'
                 THEN COALESCE(
                   (SELECT r.from_scheduled_at FROM home_visit_reschedules r
                     WHERE r.visit_id = v.visit_id
                     ORDER BY r.rescheduled_at, r.reschedule_id LIMIT 1),
                   v.scheduled_at)
               ELSE v.scheduled_at
             END AS scheduled_at,
             NULL::text AS outcome
        FROM home_visit_status_transitions t
        JOIN home_visits v ON v.visit_id = t.visit_id
       WHERE v.application_id = $1
      UNION ALL
      SELECT r.reschedule_id::text, v.visit_id, v.visit_type, 'rescheduled',
             r.rescheduled_at, r.rescheduled_by, r.to_scheduled_at, NULL
        FROM home_visit_reschedules r
        JOIN home_visits v ON v.visit_id = r.visit_id
       WHERE v.application_id = $1
      UNION ALL
      SELECT o.outcome_event_id::text, v.visit_id, v.visit_type, 'outcome',
             o.recorded_at, o.recorded_by, v.scheduled_at, o.outcome::text
        FROM home_visit_outcomes o
        JOIN home_visits v ON v.visit_id = o.visit_id
       WHERE v.application_id = $1 AND $2::boolean
    ) entries
   WHERE kind IS NOT NULL
   ORDER BY occurred_at,
            CASE kind WHEN 'booked' THEN 1 WHEN 'rescheduled' THEN 2 WHEN 'completed' THEN 3 WHEN 'outcome' THEN 4 ELSE 5 END,
            entry_id`;

function toEntry(applicationId: string, row: VisitEntryRow): TimelineEntry {
  const entry: TimelineEntry = {
    entryId: row.entry_id,
    applicationId,
    fromStatus: UNSPECIFIED,
    toStatus: UNSPECIFIED,
    actorUserId: row.actor_user_id ?? '',
    occurredAt: row.occurred_at.toISOString(),
    kind: KINDS[row.kind],
    visitId: row.visit_id,
    visitType: row.visit_type,
  };
  if (row.scheduled_at !== null) {
    entry.visitScheduledAt = row.scheduled_at.toISOString();
  }
  if (row.outcome !== null) {
    entry.visitOutcome = row.outcome;
  }
  return entry;
}

// The outcome is staff only. Anyone who can read the timeline sees that a visit was completed;
// outcome entries are read only when includeOutcomes is set, so an adopter's response never
// carries one.
export type VisitTimelineView = { includeOutcomes: boolean };

export async function loadVisitTimeline(
  db: Queryable,
  applicationId: string,
  view: VisitTimelineView
): Promise<TimelineEntry[]> {
  const { rows } = await db.query<VisitEntryRow>(VISIT_ENTRIES_SQL, [
    applicationId,
    view.includeOutcomes,
  ]);
  return rows.map(row => toEntry(applicationId, row));
}

// Oldest first. A status entry sorts ahead of a visit entry at the same instant; the sort is
// stable, so entries from one source keep their order.
export function mergeTimelines(
  statusEntries: ReadonlyArray<TimelineEntry>,
  visitEntries: ReadonlyArray<TimelineEntry>
): TimelineEntry[] {
  return [...statusEntries, ...visitEntries].sort(
    (a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt)
  );
}
