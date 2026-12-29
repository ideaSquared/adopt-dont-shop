// gRPC handler — UpdateReferenceCheck (ADS-1140).
//
// Minimal-viable reference-check workflow: rescue staff record the
// contact outcome for a referee named on an application. The referees
// themselves stay event-sourced: Application.references_json (name /
// email / relationship — SaveDraftAnswers replaces it wholesale), or,
// for an application sent through the adopter form, its answers to the
// reference questions (#1937). This handler only tracks operational
// status ABOUT a referee (pending → contacted → completed | failed) in the plain
// application_reference_checks table, so it's a raw-SQL handler, not a
// domain command, per the applications service's architecture split.
//
// A row is seeded lazily from the application's stored referee the
// first time a given reference_id is touched — there is no separate
// "create" RPC. Runs OUTSIDE a transaction (straight off deps.pool),
// matching document-handlers.ts's precedent for auxiliary tables.

import { requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { APPLICATIONS_PROCESS, type RescueId } from '@adopt-dont-shop/lib.types';
import { EmailSchema } from '@adopt-dont-shop/lib.validation';
import type {
  ReferenceCheck,
  UpdateReferenceCheckRequest,
  UpdateReferenceCheckResponse,
} from '@adopt-dont-shop/proto';

import { HandlerError, type HandlerDeps } from './adapter.js';

const VALID_STATUSES = new Set(['pending', 'contacted', 'completed', 'failed']);

export type ApplicationRow = {
  rescue_id: string;
  documents: { answers?: unknown; references?: ReadonlyArray<StoredReference> } | null;
  status: string;
};

export type StoredReference = {
  name?: unknown;
  email?: unknown;
  relationship?: unknown;
};

export type CheckRow = {
  reference_id: string;
  application_id: string;
  name: string;
  email: string;
  relationship: string;
  status: string;
  notes: string | null;
  contacted_at: Date | null;
  contacted_by: string | null;
};

export function toReferenceCheck(row: CheckRow): ReferenceCheck {
  const check: ReferenceCheck = {
    referenceId: row.reference_id,
    applicationId: row.application_id,
    name: row.name,
    email: row.email,
    relationship: row.relationship,
    status: row.status,
  };
  if (row.notes !== null) {
    check.notes = row.notes;
  }
  if (row.contacted_at !== null) {
    check.contactedAt = row.contacted_at.toISOString();
  }
  if (row.contacted_by !== null) {
    check.contactedBy = row.contacted_by;
  }
  return check;
}

// The reference an adopter names in the application form. It has its own id, not "ref-0": that id
// means the first entry of the references list, and a check stored for it must never come to mean
// the person named in the form, or the other way round.
export const FORM_REFERENCE_ID = 'form-reference';

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};

// The contact question is free text ("Phone number or email address"). Only text that is exactly
// one email address counts; anything else is no address, never a guess at one.
function emailFromContact(contact: string): string {
  const parsed = EmailSchema.safeParse(contact);
  return parsed.success ? parsed.data : '';
}

// The form posts { petId, answers, referencesConsented }, and POST /api/v1/applications stores that
// body whole as the application's answers, so the form answers are one level down. The question
// keys are the core questions in service.rescue (migration 013).
function formReference(application: ApplicationRow): StoredReference | undefined {
  const submitted = asRecord(application.documents?.answers);
  const answers = asRecord(submitted.answers);
  const name = asString(answers.reference_name).trim();
  const contact = asString(answers.reference_contact).trim();
  if (name === '' && contact === '') {
    return undefined;
  }
  return {
    name,
    // The adopter ticks that their references agreed to be contacted. Without that, no address.
    email: submitted.referencesConsented === true ? emailFromContact(contact) : '',
    relationship: asString(answers.reference_relationship).trim(),
  };
}

// Every referee the application names, with the id the reference routes take. A references list is
// identified by array position; the frontend mints "ref-<index>" ids off that same position
// (RescueApplicationService.getReferenceChecks). The form's reference counts only when there is no
// such list, so an application with one keeps exactly the ids it had.
export function storedReferences(
  application: ApplicationRow
): ReadonlyArray<{ referenceId: string; reference: StoredReference }> {
  const listed = application.documents?.references ?? [];
  if (listed.length > 0) {
    return listed.map((reference, index) => ({ referenceId: `ref-${index}`, reference }));
  }
  const reference = formReference(application);
  return reference === undefined ? [] : [{ referenceId: FORM_REFERENCE_ID, reference }];
}

// The stored referee an id names, if any, to seed name/email/relationship on first touch.
export function findStoredReference(
  application: ApplicationRow,
  referenceId: string
): StoredReference | undefined {
  return storedReferences(application).find(stored => stored.referenceId === referenceId)
    ?.reference;
}

export function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export async function updateReferenceCheck(
  deps: HandlerDeps,
  principal: Principal,
  req: UpdateReferenceCheckRequest
): Promise<UpdateReferenceCheckResponse> {
  if (req.applicationId === undefined || req.applicationId === '') {
    throw new HandlerError('INVALID_ARGUMENT', 'application_id is required');
  }
  if (req.referenceId === undefined || req.referenceId === '') {
    throw new HandlerError('INVALID_ARGUMENT', 'reference_id is required');
  }
  if (req.status !== undefined && !VALID_STATUSES.has(req.status)) {
    throw new HandlerError('INVALID_ARGUMENT', `invalid status '${req.status}'`);
  }

  const { rows } = await deps.pool.query<ApplicationRow>(
    `SELECT rescue_id, documents, status FROM applications WHERE application_id = $1 AND deleted_at IS NULL`,
    [req.applicationId]
  );
  const application = rows[0];
  if (application === undefined) {
    throw new HandlerError('NOT_FOUND', 'application not found');
  }
  if (
    !requirePermission(principal, APPLICATIONS_PROCESS, {
      rescueId: application.rescue_id as RescueId,
    })
  ) {
    throw new HandlerError('PERMISSION_DENIED', `'${APPLICATIONS_PROCESS}' required`);
  }
  // ADS-1272 (defence-in-depth): a draft application is private to the owning
  // adopter, and reference checks are a post-submission staff action — refuse to
  // seed/update one while the application is still a draft (the upsert below would
  // otherwise let rescue staff inject a reference check onto a private draft).
  if (application.status === 'draft') {
    throw new HandlerError('PERMISSION_DENIED', 'application is a draft');
  }

  const stored = findStoredReference(application, req.referenceId);
  const name = asString(stored?.name);
  const email = asString(stored?.email);
  const relationship = asString(stored?.relationship);

  // The details were read before this statement, so an erasure may have run in between. The share
  // lock waits for one in progress, and an erased adopter's check is seeded without them.
  const { rows: upserted } = await deps.pool.query<CheckRow>(
    `INSERT INTO application_reference_checks
       (application_id, reference_id, name, email, relationship, status, notes, contacted_at, contacted_by, updated_at)
     SELECT $1::uuid, $2::text,
            CASE WHEN a.adopter_erased_at IS NULL THEN $3::text ELSE '' END,
            CASE WHEN a.adopter_erased_at IS NULL THEN $4::text ELSE '' END,
            CASE WHEN a.adopter_erased_at IS NULL THEN $5::text ELSE '' END,
            COALESCE($6::reference_check_status, 'pending'), $7::text, $8::timestamptz, $9::uuid, now()
       FROM (SELECT adopter_erased_at FROM applications WHERE application_id = $1::uuid FOR SHARE) a
     ON CONFLICT (application_id, reference_id) DO UPDATE SET
       status = COALESCE($6::reference_check_status, application_reference_checks.status),
       notes = COALESCE($7, application_reference_checks.notes),
       contacted_at = COALESCE($8, application_reference_checks.contacted_at),
       contacted_by = COALESCE($9, application_reference_checks.contacted_by),
       updated_at = now()
     RETURNING reference_id, application_id, name, email, relationship, status, notes, contacted_at, contacted_by`,
    [
      req.applicationId,
      req.referenceId,
      name,
      email,
      relationship,
      req.status ?? null,
      req.notes ?? null,
      req.contactedAt ?? null,
      principal.userId,
    ]
  );

  const check = upserted[0];
  if (check === undefined) {
    throw new HandlerError('NOT_FOUND', 'application not found');
  }
  return { reference: toReferenceCheck(check) };
}
