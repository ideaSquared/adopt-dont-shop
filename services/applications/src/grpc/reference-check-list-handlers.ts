// gRPC handler — ListReferenceChecks (#1937).
//
// What rescue staff need before they send a reference request: each referee on the application with
// the status of their check, how many request emails they have had, and whether another can be sent.
// Same permission and rescue scope as the handlers that act on a check. The referee's email address
// is not returned; can_send_request says whether there is one.

import { requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { APPLICATIONS_PROCESS, type RescueId } from '@adopt-dont-shop/lib.types';
import type { ApplicationsV1 } from '@adopt-dont-shop/proto';

import { HandlerError, type HandlerDeps } from './adapter.js';
import {
  asString,
  storedReferences,
  type ApplicationRow,
  type StoredReference,
} from './reference-check-handlers.js';
import {
  MAX_REFERENCE_REQUEST_SENDS,
  REFERENCE_REQUEST_UNSENDABLE_STATUSES,
  referenceRequestRefusal,
  UUID_PATTERN,
  type SendApplicationRow,
} from './reference-request-send-handlers.js';

type TrackedCheck = {
  reference_id: string;
  name: string;
  email: string;
  relationship: string;
  status: string;
  sent: number;
};

// A referee nobody has acted on yet has no row: it reads as pending with nothing sent.
const untracked = (referenceId: string, reference: StoredReference): TrackedCheck => ({
  reference_id: referenceId,
  name: asString(reference.name),
  email: asString(reference.email),
  relationship: asString(reference.relationship),
  status: 'pending',
  sent: 0,
});

export async function listReferenceChecks(
  deps: HandlerDeps,
  principal: Principal,
  req: ApplicationsV1.ListReferenceChecksRequest
): Promise<ApplicationsV1.ListReferenceChecksResponse> {
  if (!UUID_PATTERN.test(req.applicationId)) {
    throw new HandlerError('INVALID_ARGUMENT', 'application_id must be a uuid');
  }

  const { rows: applications } = await deps.pool.query<
    ApplicationRow & Pick<SendApplicationRow, 'adopter_erased_at'>
  >(
    `SELECT rescue_id, documents, status::text AS status, adopter_erased_at
       FROM applications WHERE application_id = $1 AND deleted_at IS NULL`,
    [req.applicationId]
  );
  const application = applications[0];
  if (application === undefined) {
    throw new HandlerError('NOT_FOUND', 'application not found');
  }
  if (
    !requirePermission(principal, APPLICATIONS_PROCESS, {
      // A plain string from the read model; RescueId is a brand with no runtime form.
      rescueId: application.rescue_id as RescueId,
    })
  ) {
    throw new HandlerError('PERMISSION_DENIED', `'${APPLICATIONS_PROCESS}' required`);
  }
  if (application.status === 'draft') {
    throw new HandlerError('PERMISSION_DENIED', 'application is a draft');
  }

  const { rows: tracked } = await deps.pool.query<TrackedCheck>(
    `SELECT c.reference_id, c.name, c.email, c.relationship, c.status::text AS status,
            (SELECT count(*)::int FROM application_reference_requests r
              WHERE r.application_id = c.application_id
                AND r.reference_id = c.reference_id) AS sent
       FROM application_reference_checks c
      WHERE c.application_id = $1
      ORDER BY c.created_at, c.reference_id`,
    [req.applicationId]
  );

  // A tracked row wins over the application's answers: it is the person a send would go to, even
  // if the answers have changed since.
  const stored = storedReferences(application);
  const storedIds = new Set(stored.map(({ referenceId }) => referenceId));
  const checks = [
    ...stored.map(
      ({ referenceId, reference }) =>
        tracked.find(row => row.reference_id === referenceId) ?? untracked(referenceId, reference)
    ),
    ...tracked.filter(row => !storedIds.has(row.reference_id)),
  ];
  const isOpen =
    application.adopter_erased_at === null &&
    !REFERENCE_REQUEST_UNSENDABLE_STATUSES.includes(application.status);

  return {
    references: checks.map(check => ({
      referenceId: check.reference_id,
      name: check.name,
      relationship: check.relationship,
      status: check.status,
      sendCount: check.sent,
      canSendRequest:
        isOpen &&
        referenceRequestRefusal({
          status: check.status,
          email: check.email,
          sendCount: check.sent,
        }) === null,
    })),
    maxSends: MAX_REFERENCE_REQUEST_SENDS,
  };
}
