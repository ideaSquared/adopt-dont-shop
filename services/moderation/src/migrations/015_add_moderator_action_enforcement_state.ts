import type { MigrationBuilder } from 'node-pg-migrate';

// Explicit enforcement state for ban/suspend actions (issue #1898).
//
// Since #1895 a user_banned / user_suspended action is recorded first and
// applied to the account later, by the moderation.sanctionRequested
// subscriber calling auth. The row alone no longer said whether the account
// was actually restricted, and a sanction auth refused for good was only
// visible as an inactive row with a free-text internal note.
//
//   enforcement_state            'not_applicable' for every other action type,
//                                otherwise 'pending' -> 'applied' | 'refused'
//   enforcement_refusal_reason   machine-readable code, set only when refused,
//                                derived from the gRPC status auth answered
//                                with (never parsed from free text at runtime)
//
// Varchar + CHECK rather than Postgres ENUMs, per the db-migration skill.
//
// BACKFILL. Rows that existed before this migration are classified once, here:
//   - refused: inactive ban/suspend rows carrying the exact note the
//     subscriber wrote on rejection ("User <kind> not applied: auth rejected
//     it (gRPC status N)."). This is the only place that note is parsed; the
//     status N becomes the reason code. A moderator who deactivated an action
//     by hand cannot match, because the note is the subscriber's wording.
//   - pending: active ban/suspend rows created after migration 014 shipped
//     with the outbox change (so they went through the async path) that have
//     no processed_events claim, meaning auth has not answered yet. Includes
//     one that is dead-lettered, which is truthfully "not applied".
//   - applied: every other ban/suspend row. Rows from before the async change
//     were applied synchronously (the RPC failed otherwise), and claimed rows
//     were accepted by auth.
// A row backfilled as 'applied' that was actually in flight is corrected when
// the subscriber processes it (it writes the final state itself).

const STATES = ['not_applicable', 'pending', 'applied', 'refused'];
const REFUSAL_REASONS = [
  'invalid_request',
  'not_permitted',
  'target_not_found',
  'target_state_conflict',
];
const quoted = (values: string[]): string => values.map(v => `'${v}'`).join(', ');

// The note recordRejection wrote (nats/sanction-requested.ts, before this
// migration), as a POSIX regex.
const REJECTION_NOTE = `'^User (ban|suspend) not applied: auth rejected it \\(gRPC status [0-9]+\\)\\.$'`;

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.addColumns('moderator_actions', {
    enforcement_state: { type: 'varchar(16)', notNull: true, default: 'not_applicable' },
    enforcement_refusal_reason: { type: 'varchar(32)' },
  });
  pgm.addConstraint('moderator_actions', 'moderator_actions_enforcement_state_check', {
    check: `enforcement_state IN (${quoted(STATES)})`,
  });
  pgm.addConstraint('moderator_actions', 'moderator_actions_enforcement_refusal_reason_check', {
    check: `enforcement_refusal_reason IS NULL OR (
      enforcement_state = 'refused'
      AND enforcement_refusal_reason IN (${quoted(REFUSAL_REASONS)})
    )`,
  });

  pgm.sql(`
    UPDATE moderator_actions AS a
       SET enforcement_state = CASE
             WHEN a.is_active = false AND a.internal_notes ~ ${REJECTION_NOTE}
               THEN 'refused'
             WHEN a.is_active = true
              AND a.created_at >= COALESCE(
                    (SELECT run_on FROM pgmigrations WHERE name LIKE '014_create_processed_events%'),
                    'infinity'::timestamptz)
              AND NOT EXISTS (
                    SELECT 1 FROM processed_events AS p
                     WHERE p.consumer = 'moderation-workers-moderation-sanctionRequested'
                       AND p.event_id = 'moderation.sanctionRequested.' || a.action_id::text)
               THEN 'pending'
             ELSE 'applied'
           END,
           enforcement_refusal_reason = CASE
             WHEN a.is_active = false AND a.internal_notes ~ ${REJECTION_NOTE}
               THEN CASE substring(a.internal_notes from 'status ([0-9]+)')::int
                      WHEN 3 THEN 'invalid_request'
                      WHEN 7 THEN 'not_permitted'
                      WHEN 5 THEN 'target_not_found'
                      ELSE 'target_state_conflict'
                    END
           END
     WHERE a.action_type IN ('user_suspended', 'user_banned')
  `);
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropConstraint('moderator_actions', 'moderator_actions_enforcement_refusal_reason_check');
  pgm.dropConstraint('moderator_actions', 'moderator_actions_enforcement_state_check');
  pgm.dropColumns('moderator_actions', ['enforcement_state', 'enforcement_refusal_reason']);
};
