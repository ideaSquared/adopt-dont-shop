// gRPC handlers — application landlord consent (#1935, step 1 of #1754).
//
// An advisory record of where an adopter's landlord pet-consent stands:
// not_requested -> letter_generated -> consent_uploaded -> verified. It NEVER
// gates submission or approval — nothing else in the service reads it. The
// consent document itself is personal data and stays in application_documents
// (uploaded through the AV-scanned gateway route); this row only holds a soft
// pointer to it, and UpdateLandlordConsent checks application-side that the
// pointed-to document is a live landlord_consent document of THIS application.
//
// Plain non-aggregate data, so raw SQL rather than a domain command.
// GetLandlordConsent runs straight off deps.pool; UpdateLandlordConsent runs in
// withTransaction so the applications.actionTaken audit event fires on commit only.
//
// Authz (checked here, not at the gateway):
//   - get: APPLICATIONS_VIEW with the same draft-aware owner / rescue scope as
//     getApplication and listDocuments.
//   - letter_generated / consent_uploaded: the owning adopter only
//     (APPLICATIONS_UPDATE scoped to the owner).
//   - verified: staff with APPLICATIONS_PROCESS (applications.review) scoped to the
//     application's rescue, once the application has left draft.

import { randomUUID } from 'node:crypto';

import { requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { withTransaction } from '@adopt-dont-shop/events';
import {
  APPLICATIONS_PROCESS,
  APPLICATIONS_UPDATE,
  APPLICATIONS_VIEW,
  type RescueId,
  type UserId,
} from '@adopt-dont-shop/lib.types';
import type {
  GetLandlordConsentRequest,
  GetLandlordConsentResponse,
  LandlordConsent,
  UpdateLandlordConsentRequest,
  UpdateLandlordConsentResponse,
} from '@adopt-dont-shop/proto';

import { HandlerError, type HandlerDeps } from './adapter.js';
import { seesStaffDetail, toAdopterConsent } from './adopter-view.js';
import { landlordConsentActionTaken } from './audit.js';
import { requireDraftAwareReadScope } from './command-runner.js';

// The document `type` the gateway upload route records for a landlord consent file.
export const LANDLORD_CONSENT_DOCUMENT_TYPE = 'landlord_consent';

type ConsentStatus = 'not_requested' | 'letter_generated' | 'consent_uploaded' | 'verified';

// Statuses a caller may ask for; not_requested is only ever the absence of a record.
const SETTABLE_STATUSES = new Set<string>(['letter_generated', 'consent_uploaded', 'verified']);

type OwnerRow = {
  user_id: string;
  rescue_id: string;
  status: string;
};

type ConsentRow = {
  application_id: string;
  status: ConsentStatus;
  document_id: string | null;
  verified_at: Date | null;
  verified_by: string | null;
  updated_at: Date;
};

// The row as locked inside the update transaction, plus whether its document still exists.
type LockedConsentRow = ConsentRow & { document_live: boolean };

function toProto(row: ConsentRow): LandlordConsent {
  const consent: LandlordConsent = {
    applicationId: row.application_id,
    status: row.status,
    updatedAt: row.updated_at.toISOString(),
  };
  if (row.document_id !== null) {
    consent.documentId = row.document_id;
  }
  if (row.verified_at !== null) {
    consent.verifiedAt = row.verified_at.toISOString();
  }
  if (row.verified_by !== null) {
    consent.verifiedBy = row.verified_by;
  }
  return consent;
}

function consentFor(principal: Principal, rescueId: string, row: ConsentRow): LandlordConsent {
  const consent = toProto(row);
  return seesStaffDetail(principal, rescueId) ? consent : toAdopterConsent(consent);
}

async function loadOwnerOrThrow(deps: HandlerDeps, applicationId: string): Promise<OwnerRow> {
  const { rows } = await deps.pool.query<OwnerRow>(
    `SELECT user_id, rescue_id, status FROM applications WHERE application_id = $1 AND deleted_at IS NULL`,
    [applicationId]
  );
  if (rows.length === 0) {
    throw new HandlerError('NOT_FOUND', 'application not found');
  }
  return rows[0];
}

// --- GetLandlordConsent ----------------------------------------------

export async function getLandlordConsent(
  deps: HandlerDeps,
  principal: Principal,
  req: GetLandlordConsentRequest
): Promise<GetLandlordConsentResponse> {
  if (req.applicationId === '') {
    throw new HandlerError('INVALID_ARGUMENT', 'application_id is required');
  }
  const owner = await loadOwnerOrThrow(deps, req.applicationId);
  requireDraftAwareReadScope(principal, APPLICATIONS_VIEW, {
    status: owner.status,
    adopterId: owner.user_id,
    rescueId: owner.rescue_id,
  });

  // A soft-deleted document is reported as no document, so a removed upload never
  // looks like it is still on file.
  const { rows } = await deps.pool.query<ConsentRow>(
    `SELECT c.application_id, c.status,
            CASE WHEN d.deleted_at IS NULL THEN c.document_id END AS document_id,
            c.verified_at, c.verified_by, c.updated_at
       FROM application_landlord_consents c
       LEFT JOIN application_documents d ON d.document_id = c.document_id
      WHERE c.application_id = $1`,
    [req.applicationId]
  );
  if (rows.length === 0) {
    return {
      consent: { applicationId: req.applicationId, status: 'not_requested', updatedAt: '' },
    };
  }
  return { consent: consentFor(principal, owner.rescue_id, rows[0]) };
}

// --- UpdateLandlordConsent -------------------------------------------

function requireWriteScope(principal: Principal, target: string, owner: OwnerRow): void {
  if (target === 'verified') {
    // ADS-1225: a draft is private to the owning adopter; staff act only after submit.
    if (owner.status === 'draft') {
      throw new HandlerError('PERMISSION_DENIED', 'application is a draft');
    }
    if (
      !requirePermission(principal, APPLICATIONS_PROCESS, {
        rescueId: owner.rescue_id as RescueId,
      })
    ) {
      throw new HandlerError('PERMISSION_DENIED', `'${APPLICATIONS_PROCESS}' required`);
    }
    return;
  }
  if (!requirePermission(principal, APPLICATIONS_UPDATE, { userId: owner.user_id as UserId })) {
    throw new HandlerError('PERMISSION_DENIED', `'${APPLICATIONS_UPDATE}' required`);
  }
}

export async function updateLandlordConsent(
  deps: HandlerDeps,
  principal: Principal,
  req: UpdateLandlordConsentRequest
): Promise<UpdateLandlordConsentResponse> {
  if (req.applicationId === '') {
    throw new HandlerError('INVALID_ARGUMENT', 'application_id is required');
  }
  if (!SETTABLE_STATUSES.has(req.status)) {
    throw new HandlerError('INVALID_ARGUMENT', `invalid status '${req.status}'`);
  }
  const documentId = req.documentId === undefined || req.documentId === '' ? null : req.documentId;
  if (req.status === 'consent_uploaded' && documentId === null) {
    throw new HandlerError('INVALID_ARGUMENT', 'document_id is required for consent_uploaded');
  }
  if (req.status !== 'consent_uploaded' && documentId !== null) {
    throw new HandlerError('INVALID_ARGUMENT', 'document_id is only valid for consent_uploaded');
  }

  const owner = await loadOwnerOrThrow(deps, req.applicationId);
  requireWriteScope(principal, req.status, owner);

  const consent = await withTransaction(deps, async ({ client, publish }) => {
    const { rows: locked } = await client.query<LockedConsentRow>(
      `SELECT c.application_id, c.status, c.document_id, c.verified_at, c.verified_by, c.updated_at,
              (d.document_id IS NOT NULL AND d.deleted_at IS NULL) AS document_live
         FROM application_landlord_consents c
         LEFT JOIN application_documents d ON d.document_id = c.document_id
        WHERE c.application_id = $1
          FOR UPDATE OF c`,
      [req.applicationId]
    );
    const current: LockedConsentRow | undefined = locked[0];
    const currentStatus: ConsentStatus = current?.status ?? 'not_requested';

    if (req.status === 'letter_generated') {
      if (current !== undefined && currentStatus === 'letter_generated') {
        return current;
      }
      if (currentStatus !== 'not_requested') {
        throw new HandlerError('FAILED_PRECONDITION', `consent is already ${currentStatus}`);
      }
    }

    if (req.status === 'consent_uploaded') {
      // The pointer must be a live landlord_consent document of THIS application: a document
      // id from another application (or an ID photo) is reported as not found.
      const { rows: docs } = await client.query(
        `SELECT 1 FROM application_documents
          WHERE document_id = $1 AND application_id = $2 AND type = $3 AND deleted_at IS NULL`,
        [documentId, req.applicationId, LANDLORD_CONSENT_DOCUMENT_TYPE]
      );
      if (docs.length === 0) {
        throw new HandlerError('NOT_FOUND', 'consent document not found for this application');
      }
      // Re-sending the document already on file must not undo a verification.
      const alreadyOnFile = currentStatus === 'consent_uploaded' || currentStatus === 'verified';
      if (current !== undefined && alreadyOnFile && current.document_id === documentId) {
        return current;
      }
    }

    if (req.status === 'verified') {
      if (current !== undefined && currentStatus === 'verified') {
        return current;
      }
      if (currentStatus !== 'consent_uploaded' || current?.document_live !== true) {
        throw new HandlerError('FAILED_PRECONDITION', 'a consent document must be uploaded first');
      }
    }

    const verified = req.status === 'verified';
    const { rows } = await client.query<ConsentRow>(
      `INSERT INTO application_landlord_consents
         (application_id, status, document_id, verified_at, verified_by)
       VALUES ($1, $2, $3, CASE WHEN $4::boolean THEN now() END,
               CASE WHEN $4::boolean THEN $5::uuid END)
       ON CONFLICT (application_id) DO UPDATE SET
         status = EXCLUDED.status,
         document_id = COALESCE(EXCLUDED.document_id, application_landlord_consents.document_id),
         verified_at = EXCLUDED.verified_at,
         verified_by = EXCLUDED.verified_by,
         updated_at = now()
       RETURNING application_id, status, document_id, verified_at, verified_by, updated_at`,
      [req.applicationId, req.status, documentId, verified, principal.userId]
    );

    publish(
      landlordConsentActionTaken(req.applicationId, randomUUID(), {
        action: verified ? 'verify' : 'update',
        actorUserId: principal.userId,
        details: {
          rescueId: owner.rescue_id,
          from: currentStatus,
          to: req.status,
          ...(documentId === null ? {} : { documentId }),
        },
      })
    );

    return rows[0];
  });

  return { consent: consentFor(principal, owner.rescue_id, consent) };
}
