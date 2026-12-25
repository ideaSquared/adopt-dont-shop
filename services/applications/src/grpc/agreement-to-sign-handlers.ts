// gRPC handler: GetAgreementToSign (issue #1956, step 6 of #1758).
//
// The text the owning adopter is asked to sign, with the version id and content hash SignAgreement
// pins. The merge
// fields are returned unfilled beside the pet and rescue names, because {{adopter_name}} is the
// name the adopter types while signing.
//
// "Nothing to sign" is an ordinary answer, not an error: the response is empty when the
// application is not approved, is already signed, or the rescue has agreements off or none saved.
// SignAgreement re-checks all of it under a row lock, so this read is never the guard.
//
// Owner only, as signing is: anyone else, admins included, gets the same NOT_FOUND as a missing
// application.

import { requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { APPLICATIONS_VIEW, type UserId } from '@adopt-dont-shop/lib.types';
import type { GetAgreementToSignRequest, GetAgreementToSignResponse } from '@adopt-dont-shop/proto';

import { HandlerError, type HandlerDeps } from './adapter.js';
import {
  agreementContentSha256,
  readNames,
  type SignAgreementDeps,
} from './agreement-sign-handlers.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ApplicationRow = {
  user_id: string;
  pet_id: string;
  rescue_id: string;
  status: string;
};

type VersionRow = { version_id: string; title: string; body: string };

const isOwner = (principal: Principal, application: ApplicationRow): boolean =>
  principal.userId === application.user_id &&
  // UserId is a branded string with no runtime form; the value is the row's uuid, so a cast is the only way to scope the check.
  requirePermission(principal, APPLICATIONS_VIEW, { userId: application.user_id as UserId });

export function makeGetAgreementToSign(clients: SignAgreementDeps) {
  return async function getAgreementToSign(
    deps: HandlerDeps,
    principal: Principal,
    req: GetAgreementToSignRequest
  ): Promise<GetAgreementToSignResponse> {
    if (!UUID_PATTERN.test(req.applicationId)) {
      throw new HandlerError('INVALID_ARGUMENT', 'application_id must be a UUID');
    }

    const { rows: applications } = await deps.pool.query<ApplicationRow>(
      `SELECT user_id, pet_id, rescue_id, status
         FROM applications
        WHERE application_id = $1 AND deleted_at IS NULL`,
      [req.applicationId]
    );
    const application = applications[0];
    if (application === undefined || !isOwner(principal, application)) {
      throw new HandlerError('NOT_FOUND', 'application not found');
    }
    if (application.status !== 'approved') {
      return {};
    }

    const { rows: versions } = await deps.pool.query<VersionRow>(
      `SELECT v.version_id, v.title, v.body
         FROM rescue_agreement_settings s
         JOIN adoption_agreement_templates t ON t.rescue_id = s.rescue_id
         JOIN adoption_agreement_template_versions v ON v.template_id = t.template_id
        WHERE s.rescue_id = $1
          AND s.enabled
          AND NOT EXISTS (SELECT 1 FROM adoption_agreements WHERE application_id = $2)
        ORDER BY v.version_number DESC
        LIMIT 1`,
      [application.rescue_id, req.applicationId]
    );
    const version = versions[0];
    if (version === undefined) {
      return {};
    }

    const { petName, rescueName } = await readNames(clients, application);
    return {
      agreement: {
        templateVersionId: version.version_id,
        title: version.title,
        body: version.body,
        petName,
        rescueName,
        contentSha256: agreementContentSha256(version.version_id, { petName, rescueName }),
      },
    };
  };
}
