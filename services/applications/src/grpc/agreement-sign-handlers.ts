// gRPC handler: SignAgreement (issue #1952, step 2 of #1758).
//
// The owning adopter signs the rescue's current agreement for an APPROVED application by typing a
// name and ticking consent. One transaction writes the immutable adoption_agreements row (signed
// PDF as bytea, SHA-256 of those exact bytes) and stages the `applications.actionTaken`
// (agreementSigned) audit event and the `applications.agreementSigned` domain event, so all of it
// commits or none of it does. `signed_at` is the server clock.
//
// Authz is checked here, not at the gateway: APPLICATIONS_UPDATE scoped to the application's
// owner, plus an explicit owner check, because super_admin passes requirePermission for any
// scope and nobody may sign on an adopter's behalf. Rescue staff are not the owner, so they are
// denied by the scope.
//
// The application row is locked FOR UPDATE inside the transaction, which serialises concurrent
// sign requests (and markAdopted racing a sign); the UNIQUE(application_id) constraint is the
// backstop and surfaces as ALREADY_EXISTS. Signing does not change the application's status.

import { createHash, randomUUID } from 'node:crypto';

import { requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { withTransaction } from '@adopt-dont-shop/events';
import { APPLICATIONS_UPDATE, type UserId } from '@adopt-dont-shop/lib.types';
import type { SignAgreementRequest, SignAgreementResponse } from '@adopt-dont-shop/proto';

import {
  isRenderableAgreementText,
  normalizeAgreementText,
  renderAgreementPdf,
  UnrenderableAgreementTextError,
} from '../domain/agreement-pdf.js';

import { HandlerError, type HandlerDeps } from './adapter.js';
import { agreementSigned } from './audit.js';
import type { PetsClient } from './pets-client.js';
import { principalToMetadata } from './principal.js';
import type { RescueClient } from './rescue-client.js';
import { SYSTEM_PRINCIPAL } from './system-principal.js';

export const TYPED_NAME_MIN_CHARS = 2;
export const TYPED_NAME_MAX_CHARS = 200;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PG_UNIQUE_VIOLATION = '23505';
const GRPC_NOT_FOUND = 5;

// Same C0/DEL control-character set the template validator rejects.
// eslint-disable-next-line no-control-regex -- the point of the pattern is to match control characters
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export type SignAgreementDeps = {
  petsClient: PetsClient;
  rescueClient: RescueClient;
};

type ApplicationRow = {
  application_id: string;
  user_id: string;
  pet_id: string;
  rescue_id: string;
  status: string;
};

type TemplateRow = {
  version_id: string;
  version_number: number;
  title: string;
  body: string;
  body_sha256: string;
};

type SignedRow = { agreement_id: string; signed_at: Date };

const codePointLength = (text: string): number => Array.from(text).length;

function validateRequest(req: SignAgreementRequest): string {
  if (!UUID_PATTERN.test(req.applicationId)) {
    throw new HandlerError('INVALID_ARGUMENT', 'application_id must be a UUID');
  }
  if (!UUID_PATTERN.test(req.templateVersionId)) {
    throw new HandlerError('INVALID_ARGUMENT', 'template_version_id must be a UUID');
  }
  if (!req.consent) {
    throw new HandlerError('INVALID_ARGUMENT', 'consent is required to sign');
  }
  // NFC so "Zoe" + combining diaeresis and a precomposed "Zoë" are one name, in the row and on the PDF.
  const typedName = normalizeAgreementText(req.typedName.trim());
  if (codePointLength(typedName) < TYPED_NAME_MIN_CHARS) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      `typed_name must be at least ${TYPED_NAME_MIN_CHARS} characters`
    );
  }
  if (codePointLength(typedName) > TYPED_NAME_MAX_CHARS) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      `typed_name must be at most ${TYPED_NAME_MAX_CHARS} characters`
    );
  }
  if (CONTROL_CHARS.test(typedName)) {
    throw new HandlerError('INVALID_ARGUMENT', 'typed_name must not contain control characters');
  }
  // The signed PDF is immutable, so a name its font cannot draw is refused, never stored altered.
  if (!isRenderableAgreementText(typedName)) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      'typed_name contains characters the signed agreement cannot display; use Latin, Greek or Cyrillic letters'
    );
  }
  return typedName;
}

async function readApplication(deps: HandlerDeps, applicationId: string): Promise<ApplicationRow> {
  const { rows } = await deps.pool.query<ApplicationRow>(
    `SELECT application_id, user_id, pet_id, rescue_id, status
       FROM applications
      WHERE application_id = $1 AND deleted_at IS NULL`,
    [applicationId]
  );
  if (rows[0] === undefined) {
    throw new HandlerError('NOT_FOUND', 'application not found');
  }
  return rows[0];
}

function requireOwner(principal: Principal, application: ApplicationRow): void {
  const allowed =
    principal.userId === application.user_id &&
    // UserId is a branded string with no runtime form; the value is the row's uuid, so a cast is the only way to scope the check.
    requirePermission(principal, APPLICATIONS_UPDATE, { userId: application.user_id as UserId });
  if (!allowed) {
    throw new HandlerError('PERMISSION_DENIED', 'only the adopter can sign their agreement');
  }
}

function requireApproved(status: string): void {
  if (status !== 'approved') {
    throw new HandlerError('FAILED_PRECONDITION', 'application must be approved to sign');
  }
}

// The names printed on the PDF come from the services that own them, read as this service's own
// identity: the adopter may not hold read access to every field, and the names are not secret.
export async function readNames(
  deps: SignAgreementDeps,
  application: Pick<ApplicationRow, 'pet_id' | 'rescue_id'>
): Promise<{ petName: string; rescueName: string }> {
  const metadata = principalToMetadata(SYSTEM_PRINCIPAL);
  const [pet, rescue] = await Promise.all([
    deps.petsClient.getPet({ petId: application.pet_id }, metadata),
    deps.rescueClient.getRescue({ rescueId: application.rescue_id }, metadata),
  ]).catch((err: unknown) => {
    // A gRPC client rejects with a ServiceError; `code` is the only field read and is checked below.
    const code = (err as { code?: number }).code;
    if (code === GRPC_NOT_FOUND) {
      throw new HandlerError('FAILED_PRECONDITION', 'pet or rescue is not available');
    }
    throw new HandlerError('UNAVAILABLE', 'could not read the pet and rescue details');
  });
  const petName = pet.pet?.name ?? '';
  const rescueName = rescue.rescue?.name ?? '';
  if (petName === '' || rescueName === '') {
    throw new HandlerError('FAILED_PRECONDITION', 'pet or rescue is not available');
  }
  return { petName, rescueName };
}

// Pins everything the adopter reads that can change under them: the template version (its text is
// immutable) and the names merged into it. JSON keeps the parts apart, so no two sets collide.
export const agreementContentSha256 = (
  templateVersionId: string,
  names: { petName: string; rescueName: string }
): string =>
  createHash('sha256')
    .update(JSON.stringify([templateVersionId, names.petName, names.rescueName]))
    .digest('hex');

export function makeSignAgreement(sign: SignAgreementDeps) {
  return async function signAgreement(
    deps: HandlerDeps,
    principal: Principal,
    req: SignAgreementRequest
  ): Promise<SignAgreementResponse> {
    const typedName = validateRequest(req);

    // Cheap rejections first, before the cross-service reads. Everything is re-checked under
    // the row lock below, so these are an optimisation, not the guard.
    const application = await readApplication(deps, req.applicationId);
    requireOwner(principal, application);
    requireApproved(application.status);
    const names = await readNames(sign, application);

    try {
      return await withTransaction(deps, async ({ client, publish }) => {
        const { rows: locked } = await client.query<{ status: string }>(
          `SELECT status FROM applications
            WHERE application_id = $1 AND deleted_at IS NULL
              FOR UPDATE`,
          [application.application_id]
        );
        if (locked[0] === undefined) {
          throw new HandlerError('NOT_FOUND', 'application not found');
        }
        requireApproved(locked[0].status);

        const { rows: existing } = await client.query(
          `SELECT 1 FROM adoption_agreements WHERE application_id = $1`,
          [application.application_id]
        );
        if (existing.length > 0) {
          throw new HandlerError('ALREADY_EXISTS', 'agreement already signed');
        }

        const { rows: settings } = await client.query<{ enabled: boolean }>(
          `SELECT enabled FROM rescue_agreement_settings WHERE rescue_id = $1`,
          [application.rescue_id]
        );
        if (settings[0]?.enabled !== true) {
          throw new HandlerError('FAILED_PRECONDITION', 'adoption agreements are not enabled');
        }

        const { rows: templates } = await client.query<TemplateRow>(
          `SELECT v.version_id, v.version_number, v.title, v.body, v.body_sha256
             FROM adoption_agreement_templates t
             JOIN adoption_agreement_template_versions v ON v.template_id = t.template_id
            WHERE t.rescue_id = $1
            ORDER BY v.version_number DESC
            LIMIT 1`,
          [application.rescue_id]
        );
        const template = templates[0];
        if (template === undefined) {
          throw new HandlerError('FAILED_PRECONDITION', 'the rescue has no agreement template');
        }
        if (template.version_id !== req.templateVersionId) {
          throw new HandlerError(
            'FAILED_PRECONDITION',
            'the agreement template has changed; review the current version'
          );
        }
        // A missing hash is refused too: a page that does not send it cannot say which names it showed.
        if (req.contentSha256 !== agreementContentSha256(template.version_id, names)) {
          throw new HandlerError(
            'FAILED_PRECONDITION',
            'the pet or rescue name has changed; review the current agreement'
          );
        }

        const { rows: approvals } = await client.query<{
          actor_user_id: string | null;
          occurred_at: Date;
        }>(
          `SELECT actor_user_id, occurred_at
             FROM application_events
            WHERE aggregate_id = $1 AND event_type = 'approved'
            ORDER BY version DESC
            LIMIT 1`,
          [application.application_id]
        );
        const approval = approvals[0];
        if (approval === undefined || approval.actor_user_id === null) {
          throw new HandlerError('FAILED_PRECONDITION', 'application approval is not recorded');
        }

        // The server clock is the signing time; it is stamped on the PDF and the row alike.
        const { rows: clock } = await client.query<{ now: Date }>(
          `SELECT clock_timestamp() AS now`
        );
        const signedAt = clock[0].now;

        let pdf: Uint8Array;
        try {
          pdf = renderAgreementPdf({
            rescueName: names.rescueName,
            petName: names.petName,
            typedName,
            title: template.title,
            body: template.body,
            versionNumber: template.version_number,
            approvedAt: approval.occurred_at,
            approvedBy: approval.actor_user_id,
            signedAt,
          });
        } catch (err) {
          if (err instanceof UnrenderableAgreementTextError) {
            // Nothing the adopter typed (checked up front): the rescue's template, pet or rescue
            // name has text the PDF font cannot draw. Nothing is stored.
            throw new HandlerError(
              'FAILED_PRECONDITION',
              'the rescue agreement text contains characters the signed PDF cannot display'
            );
          }
          throw err;
        }
        const pdfBytes = Buffer.from(pdf);
        const pdfSha256 = createHash('sha256').update(pdfBytes).digest('hex');

        const agreementId = randomUUID();
        const { rows: inserted } = await client.query<SignedRow>(
          `INSERT INTO adoption_agreements
             (agreement_id, application_id, rescue_id, signer_user_id, typed_name, signed_at,
              template_version_id, template_version_number, template_body_sha256, pdf, pdf_sha256)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           RETURNING agreement_id, signed_at`,
          [
            agreementId,
            application.application_id,
            application.rescue_id,
            principal.userId,
            typedName,
            signedAt,
            template.version_id,
            template.version_number,
            template.body_sha256,
            pdfBytes,
            pdfSha256,
          ]
        );

        publish(
          agreementSigned({
            agreementId,
            applicationId: application.application_id,
            rescueId: application.rescue_id,
            templateVersionId: template.version_id,
            pdfSha256,
            actorUserId: principal.userId,
          })
        );
        publish({
          type: 'applications.agreementSigned',
          id: `applications.agreementSigned.${agreementId}`,
          payload: {
            applicationId: application.application_id,
            agreementId,
            adopterId: application.user_id,
            rescueId: application.rescue_id,
            templateVersionId: template.version_id,
            pdfSha256,
          },
        });

        return {
          agreement: {
            agreementId,
            applicationId: application.application_id,
            rescueId: application.rescue_id,
            templateVersionId: template.version_id,
            templateVersionNumber: template.version_number,
            signedAt: inserted[0].signed_at.toISOString(),
            pdfSha256,
            signerUserId: principal.userId,
          },
        };
      });
    } catch (err) {
      // pg rejects with a DatabaseError; `code` is the SQLSTATE and the only field read.
      if ((err as { code?: string }).code === PG_UNIQUE_VIOLATION) {
        throw new HandlerError('ALREADY_EXISTS', 'agreement already signed');
      }
      throw err;
    }
  };
}
