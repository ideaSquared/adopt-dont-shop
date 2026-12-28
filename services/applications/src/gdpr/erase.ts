// GDPR erasure for the applications schema. Strategy: anonymise the
// applicant's identifiable fields on every application they filed, but
// keep the row so rescue staff retain the operational record of past
// adoptions (legal retention period for rescue records often exceeds
// the user's own data-retention preference).

import type { PoolClient } from 'pg';

import type { GdprErasureRequestedPayload } from '@adopt-dont-shop/events';

export async function eraseApplications(
  client: PoolClient,
  payload: GdprErasureRequestedPayload
): Promise<number> {
  let total = 0;

  // The applications read model stores the user's answers + references
  // inside the JSONB `documents` column (the projector writes
  // { answers, references } there — there are no separate answers /
  // references columns). Scrub that blob alongside the free-text notes.
  //
  // adopter_erased_at stops any later reference request email, and stops the
  // referee's details coming back (migration 030). This statement runs first on
  // purpose: a send or a reminder in progress holds a share lock on the
  // application, so the erasure waits for it and then clears what it wrote.
  const appsRes = await client.query(
    `UPDATE applications.applications
        SET documents = '{"answers":{},"references":[]}'::jsonb,
            notes = NULL,
            interview_notes = NULL,
            home_visit_notes = NULL,
            applicant_name = NULL,
            applicant_email = NULL,
            adopter_erased_at = COALESCE(adopter_erased_at, now()),
            updated_at = now()
      WHERE user_id = $1`,
    [payload.userId]
  );
  total += appsRes.rowCount ?? 0;

  // The read path (Get/List/timeline) folds the EVENT STREAM, not the
  // read-model blob above — so scrubbing only `applications` leaves the
  // adopter's answers, references and free-text reason/notes in
  // application_events.event_data, where the next Get re-folds and
  // resurfaces them. We must anonymise the event payloads too.
  //
  // application_events is append-only (migration 001 installs a trigger
  // that rejects UPDATE/DELETE). The trigger honours one sanctioned
  // escape hatch: the `applications.allow_event_mutation` GUC. SET LOCAL
  // scopes it to THIS transaction only, so it can't leak across the
  // pooled connection. We strip the PII-bearing keys from each payload
  // (answers, references, notes, note, reason) while preserving the
  // forensic skeleton (type, ids, timestamps, status transitions, the
  // rescue actor who acted) so the timeline still reconstructs.
  await client.query(`SET LOCAL applications.allow_event_mutation = 'on'`);
  await client.query(
    `UPDATE applications.application_events e
        SET event_data = e.event_data
              - 'answers'
              - 'answersPatch'
              - 'references'
              - 'notes'
              - 'note'
              - 'reason'
       FROM applications.applications a
      WHERE e.aggregate_id = a.application_id
        AND a.user_id = $1`,
    [payload.userId]
  );

  // Home visits: clear the free-text fields and the pasted video-meeting link
  // (#1928), which can identify the adopter or carry a meeting passcode. The
  // visit row, its dates and its status stay as the operational record. Like
  // the event-store scrub above, this is anonymisation and is not counted in
  // the returned total.
  await client.query(
    `UPDATE applications.home_visits v
        SET notes = NULL,
            outcome_notes = NULL,
            reschedule_reason = NULL,
            cancelled_reason = NULL,
            video_link = NULL,
            updated_at = now()
       FROM applications.applications a
      WHERE v.application_id = a.application_id
        AND a.user_id = $1`,
    [payload.userId]
  );

  // Documents the user uploaded: hard-delete the metadata rows (the bytes
  // sitting in storage are erased by a separate retention sweep — see
  // gateway uploads route).
  const docsRes = await client.query(
    `DELETE FROM applications.application_documents
       USING applications.applications a
       WHERE applications.application_documents.application_id = a.application_id
         AND a.user_id = $1`,
    [payload.userId]
  );
  total += docsRes.rowCount ?? 0;

  // Post-adoption check-ins are adopter-linked and carry a free-text note
  // and mood about the adopter's home life. Unlike the application record
  // there is no retention need for them, so the rows are deleted outright.
  const checkInsRes = await client.query(
    `DELETE FROM applications.adoption_check_ins WHERE adopter_id = $1`,
    [payload.userId]
  );
  total += checkInsRes.rowCount ?? 0;
  // Landlord consent records (#1935): the row's status and its pointer to the consent
  // document (deleted just above) are the applicant's personal data, so the record goes
  // with it rather than being left dangling.
  const consentRes = await client.query(
    `DELETE FROM applications.application_landlord_consents
       USING applications.applications a
       WHERE applications.application_landlord_consents.application_id = a.application_id
         AND a.user_id = $1`,
    [payload.userId]
  );
  total += consentRes.rowCount ?? 0;

  // Reference requests (#1936) hold the referee's free-text answers about the applicant (and the
  // spent token hash). The application row stays as the operational record, but the answers are
  // the applicant's personal data, so they go with the erasure rather than outliving it. A link the
  // referee still holds then reads as invalid. Deleted before the checks below are cleared: an
  // answer being submitted locks its request and then its check, so this order cannot deadlock.
  const referenceRequestsRes = await client.query(
    `DELETE FROM applications.application_reference_requests
       USING applications.applications a
       WHERE applications.application_reference_requests.application_id = a.application_id
         AND a.user_id = $1`,
    [payload.userId]
  );
  total += referenceRequestsRes.rowCount ?? 0;

  // Referee name and email (#1937, part of #2500): third-party personal data the adopter supplied.
  // The check row, its status and the staff's work on it stay. Anonymisation, so not counted.
  await client.query(
    `UPDATE applications.application_reference_checks c
        SET name = '', email = '', updated_at = now()
       FROM applications.applications a
      WHERE c.application_id = a.application_id
        AND a.user_id = $1
        AND (c.name <> '' OR c.email <> '')`,
    [payload.userId]
  );
  // The same details in the adopter's saved draft forms. The contact answer is one free-text
  // field, so it goes whole.
  await client.query(
    `UPDATE applications.application_drafts
        SET answers = answers - 'reference_name' - 'reference_contact'
      WHERE user_id = $1
        AND jsonb_typeof(answers) = 'object'`,
    [payload.userId]
  );
  // And in the answers kept to pre-fill their next application. The gateway does not check the
  // shape of this blob, so an unexpected one is left alone rather than failing the erasure.
  await client.query(
    `UPDATE applications.application_defaults
        SET data = jsonb_set(data, '{references,personal}', (
              SELECT COALESCE(
                       jsonb_agg(
                         CASE WHEN jsonb_typeof(entry) = 'object'
                              THEN entry - 'name' - 'email' ELSE entry END
                         ORDER BY position),
                       '[]'::jsonb)
                FROM jsonb_array_elements(data #> '{references,personal}')
                     WITH ORDINALITY AS list(entry, position)))
      WHERE user_id = $1
        AND jsonb_typeof(data #> '{references,personal}') = 'array'`,
    [payload.userId]
  );

  // Waitlist entries (#1916) are the adopter's queue place for a pet: nothing to retain once
  // they ask to be erased, so the rows go outright.
  const waitlistRes = await client.query(
    `DELETE FROM applications.application_waitlist_entries WHERE user_id = $1`,
    [payload.userId]
  );
  total += waitlistRes.rowCount ?? 0;

  // Signed adoption agreements (#1952) are deliberately NOT touched here. Owner decision
  // (#1954): they are retained through erasure for AGREEMENT_RETENTION_YEARS after the
  // application's approval, UK GDPR Art 17(3)(e) (establishment, exercise or defence of legal
  // claims), the same period as the adopter-rescue contract row in docs/GDPR-ROPA.md. What is
  // kept is the minimum the claim needs: the typed name, signing time, template version and the
  // immutable PDF with its hash. The retention purge (jobs/agreement-retention.ts) deletes the
  // row and its PDF bytes once the period ends. adoption_agreements is append-only, so an
  // erasure that tried to scrub it would be rejected by its trigger anyway. Retained rows are
  // not counted in the total.
  //
  // Not erased by this function, existing behaviour that #1954 does not change:
  // applications.user_id, the rest of application_reference_checks (relationship and staff notes),
  // application_timeline_notes and application_status_transitions.
  return total;
}
