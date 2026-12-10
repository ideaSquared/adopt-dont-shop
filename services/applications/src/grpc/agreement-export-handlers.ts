// gRPC handler: ExportUserAgreements (issue #1954, GDPR Art. 15/20).
//
// The adopter's own signed agreements for the self-service data export: metadata, the typed name
// (their own personal data) and the stored PDF bytes. Self-only: an admin export is not served
// from here. Rows already purged by the retention job are simply absent.

import type { Principal } from '@adopt-dont-shop/authz';
import type {
  ExportedAgreement,
  ExportUserAgreementsRequest,
  ExportUserAgreementsResponse,
} from '@adopt-dont-shop/proto';

import { HandlerError, type HandlerDeps } from './adapter.js';

// Raw PDF bytes one export may carry. The gateway receives at most 4 MiB per gRPC message and
// the limits are not raised, so the budget leaves headroom for the metadata and typed names, and
// keeps the gateway's base64 JSON (about 4/3 of this) a reasonable size. Over budget, every row
// is returned without bytes and the adopter downloads each PDF from the agreement download route.
export const MAX_EXPORT_PDF_BYTES = 2 * 1024 * 1024;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ExportRow = {
  agreement_id: string;
  application_id: string;
  rescue_id: string;
  signer_user_id: string;
  typed_name: string;
  signed_at: Date;
  template_version_id: string;
  template_version_number: number;
  pdf: Buffer | null;
  pdf_sha256: string;
  pet_id: string;
};

function toExported(row: ExportRow): ExportedAgreement {
  return {
    agreement: {
      agreementId: row.agreement_id,
      applicationId: row.application_id,
      rescueId: row.rescue_id,
      templateVersionId: row.template_version_id,
      templateVersionNumber: row.template_version_number,
      signedAt: row.signed_at.toISOString(),
      pdfSha256: row.pdf_sha256,
      signerUserId: row.signer_user_id,
    },
    petId: row.pet_id,
    typedName: row.typed_name,
    pdf: row.pdf ?? Buffer.alloc(0),
    pdfOmitted: row.pdf === null,
  };
}

export async function exportUserAgreements(
  deps: HandlerDeps,
  principal: Principal,
  req: ExportUserAgreementsRequest
): Promise<ExportUserAgreementsResponse> {
  if (!UUID_PATTERN.test(req.userId)) {
    throw new HandlerError('INVALID_ARGUMENT', 'user_id must be a UUID');
  }
  if (req.userId !== principal.userId) {
    throw new HandlerError('PERMISSION_DENIED', 'agreements can only be exported by their signer');
  }
  const { rows: sizes } = await deps.pool.query<{ total: string }>(
    `SELECT COALESCE(sum(octet_length(pdf)), 0) AS total
       FROM adoption_agreements WHERE signer_user_id = $1`,
    [req.userId]
  );
  const withPdf = Number(sizes[0]?.total ?? 0) <= MAX_EXPORT_PDF_BYTES;
  // Deliberately not filtering a.deleted_at: an agreement still held is exported even when its
  // application was soft-deleted (Art. 15 covers data we still hold).
  const { rows } = await deps.pool.query<ExportRow>(
    `SELECT g.agreement_id, g.application_id, g.rescue_id, g.signer_user_id, g.typed_name,
            g.signed_at, g.template_version_id, g.template_version_number,
            CASE WHEN $2::boolean THEN g.pdf END AS pdf, g.pdf_sha256, a.pet_id
       FROM adoption_agreements g
       JOIN applications a ON a.application_id = g.application_id
      WHERE g.signer_user_id = $1
      ORDER BY g.signed_at, g.agreement_id`,
    [req.userId, withPdf]
  );
  return { agreements: rows.map(toExported) };
}
