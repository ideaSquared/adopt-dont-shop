// gRPC handlers: GetAgreement and DownloadAgreement (issue #1953, step 3 of #1758), and
// GetAgreementStatus (issue #1958, step 8).
//
// Read access to the signed adoption agreement of an application: the owning adopter, rescue
// staff of the application's rescue holding APPLICATIONS_VIEW, and admins (requirePermission's
// own bypass). The check lives here, not at the gateway.
//
// Every refusal is NOT_FOUND, identical to "no such application" and "not signed yet", so a
// caller cannot probe which applications exist or carry an agreement. This is stricter than
// getApplication, which answers PERMISSION_DENIED.
//
// DownloadAgreement recomputes the SHA-256 of the stored bytes and fails with INTERNAL when it
// differs from the recorded pdf_sha256: a tampered row is never returned. Downloads are not
// audited in v1 (issue #1953).

import { createHash, timingSafeEqual } from 'node:crypto';

import { requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { APPLICATIONS_VIEW, type RescueId, type UserId } from '@adopt-dont-shop/lib.types';
import type {
  DownloadAgreementRequest,
  DownloadAgreementResponse,
  GetAgreementRequest,
  GetAgreementResponse,
  GetAgreementStatusRequest,
  GetAgreementStatusResponse,
  SignedAgreement,
} from '@adopt-dont-shop/proto';

import { isRenderableAgreementText } from '../domain/agreement-pdf.js';

import { HandlerError, type HandlerDeps } from './adapter.js';
import { isAgreementReady } from './agreement-ready.js';
import { readNames, type SignAgreementDeps } from './agreement-sign-handlers.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type AgreementRow = {
  agreement_id: string;
  application_id: string;
  rescue_id: string;
  signer_user_id: string;
  signed_at: Date;
  template_version_id: string;
  template_version_number: number;
  pdf_sha256: string;
  adopter_id: string;
};

const NOT_SIGNED = () => new HandlerError('NOT_FOUND', 'agreement not found');

function requireApplicationId(applicationId: string): void {
  if (!UUID_PATTERN.test(applicationId)) {
    throw new HandlerError('INVALID_ARGUMENT', 'application_id must be a UUID');
  }
}

// UserId / RescueId are branded strings with no runtime form; the values are the row's uuids,
// so a cast is the only way to scope the check.
function canRead(
  principal: Principal,
  row: Pick<AgreementRow, 'adopter_id' | 'rescue_id'>
): boolean {
  return (
    requirePermission(principal, APPLICATIONS_VIEW, { userId: row.adopter_id as UserId }) ||
    requirePermission(principal, APPLICATIONS_VIEW, { rescueId: row.rescue_id as RescueId })
  );
}

const COLUMNS = `g.agreement_id, g.application_id, g.rescue_id, g.signer_user_id, g.signed_at,
                 g.template_version_id, g.template_version_number, g.pdf_sha256,
                 a.user_id AS adopter_id`;

// Access is decided on the small metadata row alone; the PDF bytes are read only afterwards, so
// a refused caller costs the same read as a missing agreement (no timing oracle).
async function findAgreement(
  deps: HandlerDeps,
  applicationId: string
): Promise<AgreementRow | undefined> {
  const { rows } = await deps.pool.query<AgreementRow>(
    `SELECT ${COLUMNS}
       FROM adoption_agreements g
       JOIN applications a ON a.application_id = g.application_id
      WHERE g.application_id = $1 AND a.deleted_at IS NULL`,
    [applicationId]
  );
  return rows[0];
}

async function loadAgreement(
  deps: HandlerDeps,
  principal: Principal,
  applicationId: string
): Promise<AgreementRow> {
  requireApplicationId(applicationId);
  const row = await findAgreement(deps, applicationId);
  if (row === undefined || !canRead(principal, row)) {
    throw NOT_SIGNED();
  }
  return row;
}

function toProto(row: AgreementRow): SignedAgreement {
  return {
    agreementId: row.agreement_id,
    applicationId: row.application_id,
    rescueId: row.rescue_id,
    templateVersionId: row.template_version_id,
    templateVersionNumber: row.template_version_number,
    signedAt: row.signed_at.toISOString(),
    pdfSha256: row.pdf_sha256,
    signerUserId: row.signer_user_id,
  };
}

export async function getAgreement(
  deps: HandlerDeps,
  principal: Principal,
  req: GetAgreementRequest
): Promise<GetAgreementResponse> {
  const row = await loadAgreement(deps, principal, req.applicationId);
  return { agreement: toProto(row) };
}

type ApplicationRow = { adopter_id: string; pet_id: string; rescue_id: string; status: string };

const PRINTABLE = { petNameUnprintable: false, rescueNameUnprintable: false };

// SignAgreement refuses these names, but only once the adopter has read, typed and pressed Sign.
// Checking them here tells the rescue, who can fix them, before that.
async function findUnprintableNames(
  clients: SignAgreementDeps,
  application: ApplicationRow
): Promise<typeof PRINTABLE> {
  try {
    const { petName, rescueName } = await readNames(clients, application);
    return {
      petNameUnprintable: !isRenderableAgreementText(petName),
      rescueNameUnprintable: !isRenderableAgreementText(rescueName),
    };
  } catch (err) {
    // The names are a hint on top of the status. A pet that is gone, or a service that is down,
    // must not hide the status itself, and signing checks the names again.
    if (err instanceof HandlerError) {
      return PRINTABLE;
    }
    throw err;
  }
}

export function makeGetAgreementStatus(clients: SignAgreementDeps) {
  return async function getAgreementStatus(
    deps: HandlerDeps,
    principal: Principal,
    req: GetAgreementStatusRequest
  ): Promise<GetAgreementStatusResponse> {
    requireApplicationId(req.applicationId);
    // A draft is private to the adopter, so staff must not learn that it exists.
    const { rows } = await deps.pool.query<ApplicationRow>(
      `SELECT user_id AS adopter_id, pet_id, rescue_id, status
         FROM applications
        WHERE application_id = $1 AND deleted_at IS NULL AND status <> 'draft'`,
      [req.applicationId]
    );
    const application = rows[0];
    if (application === undefined || !canRead(principal, application)) {
      throw new HandlerError('NOT_FOUND', 'application not found');
    }

    const [enabled, signed] = await Promise.all([
      isAgreementReady(deps.pool, application.rescue_id),
      findAgreement(deps, req.applicationId),
    ]);
    const awaitingSignature = enabled && application.status === 'approved' && signed === undefined;
    const names = awaitingSignature ? await findUnprintableNames(clients, application) : PRINTABLE;
    return { enabled, awaitingSignature, agreement: signed && toProto(signed), ...names };
  };
}

function hashMatches(pdf: Buffer, expectedHex: string): boolean {
  const actual = createHash('sha256').update(pdf).digest();
  const expected = Buffer.from(expectedHex, 'hex');
  return expected.length === actual.length && timingSafeEqual(actual, expected);
}

export async function downloadAgreement(
  deps: HandlerDeps,
  principal: Principal,
  req: DownloadAgreementRequest
): Promise<DownloadAgreementResponse> {
  const row = await loadAgreement(deps, principal, req.applicationId);
  const { rows } = await deps.pool.query<{ pdf: Buffer }>(
    `SELECT pdf FROM adoption_agreements WHERE agreement_id = $1`,
    [row.agreement_id]
  );
  const pdf = rows[0]?.pdf;
  if (pdf === undefined) {
    throw NOT_SIGNED();
  }
  if (!hashMatches(pdf, row.pdf_sha256)) {
    throw new HandlerError('INTERNAL', 'stored agreement failed its integrity check');
  }
  return { pdf, pdfSha256: row.pdf_sha256 };
}
