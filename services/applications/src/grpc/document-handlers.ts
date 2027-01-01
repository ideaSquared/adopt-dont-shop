// gRPC handlers — application document METADATA (read + write).
//
// Document rows reference a file already stored in object storage (the
// gateway owns the multipart upload + storage); this surface only
// persists / reads / soft-deletes the metadata row. Mirrors the SPA's
// Document shape.
//
// listDocuments / removeDocument run OUTSIDE a transaction (straight off
// deps.pool) — a single SELECT / UPDATE each. addDocument counts and inserts
// in one, under a per-application lock.
//
// Authz:
//   - addDocument / removeDocument: APPLICATIONS_UPDATE scoped to the
//     application's owner / rescue — read the application's user_id /
//     rescue_id from the read model first (404 if it doesn't exist), then
//     adopter-owns OR rescue-staff-of-this-rescue OR admin. A bare
//     permission check would let any rescue attach to / delete another
//     rescue's application documents.
//   - listDocuments: gate APPLICATIONS_VIEW with the SAME owner / rescue /
//     admin scoping as getApplication.

import { randomUUID } from 'node:crypto';

import { type Principal } from '@adopt-dont-shop/authz';
import { APPLICATIONS_UPDATE, APPLICATIONS_VIEW } from '@adopt-dont-shop/lib.types';
import type {
  AddDocumentRequest,
  AddDocumentResponse,
  Document,
  ListDocumentsRequest,
  ListDocumentsResponse,
  RemoveDocumentRequest,
  RemoveDocumentResponse,
} from '@adopt-dont-shop/proto';

import { withTransaction } from '@adopt-dont-shop/events';
import { isSafeImageUrl } from '@adopt-dont-shop/service-bootstrap';

import { HandlerError, type HandlerDeps } from './adapter.js';
import { requireDraftAwareReadScope, requireDraftAwareWriteScope } from './command-runner.js';

// A document metadata row as stored. size / mime_type / uploaded_by are
// nullable; created_at is the canonical upload timestamp.
type DocumentRow = {
  document_id: string;
  application_id: string;
  type: string;
  filename: string;
  url: string;
  size: number | null;
  mime_type: string | null;
  created_at: Date;
};

// The slice of the applications read model needed to scope a read.
type OwnerRow = {
  user_id: string;
  rescue_id: string;
  status: string;
};

function rowToProto(row: DocumentRow): Document {
  const doc: Document = {
    documentId: row.document_id,
    applicationId: row.application_id,
    type: row.type,
    filename: row.filename,
    url: row.url,
    uploadedAt: row.created_at.toISOString(),
  };
  if (row.size !== null) {
    doc.size = row.size;
  }
  if (row.mime_type !== null) {
    doc.mimeType = row.mime_type;
  }
  return doc;
}

// Load the application's owner / rescue, 404 if it doesn't exist. Shared by
// every document handler so a write can't target an application that isn't
// there (and can't skip the scope check below).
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

// Document URLs must reference either same-origin local storage (a
// relative path — how STORAGE_PROVIDER=local, the dev/CI default, serves
// uploads: packages/storage's local provider returns `${publicPath}/...`)
// or the platform's own storage / CDN host — never an arbitrary scheme
// (`javascript:`, `data:`, ...) or an attacker-controlled https host that
// would turn a "document link" in the reviewer UI into a phishing / XSS
// vector (ADS-930). The host allowlist tracks the same env vars
// packages/storage's S3 provider uses to build public URLs, so it stays
// correct as storage config changes without a second source of truth.
//
// The rule itself (control characters / backslashes rejected, relative paths
// must be a single-slash same-origin path, https only on an allowlisted host)
// is the shared isSafeImageUrl; documents have no file-type restriction here.
//
// The gateway stores new uploads as a storage key (`documents/<filename>`) and
// signs a URL from it on every read (ADS-1034), so exactly that shape is
// accepted too: one flat filename, no further path segments.
const DOCUMENT_STORAGE_KEY = /^documents\/[A-Za-z0-9_-][A-Za-z0-9._-]*$/;

function assertValidDocumentUrl(url: string): void {
  if (!DOCUMENT_STORAGE_KEY.test(url) && !isSafeImageUrl(url)) {
    throw new HandlerError('INVALID_ARGUMENT', 'url must be https or a platform-relative path');
  }
}

// --- AddDocument -----------------------------------------------------

// Removed documents count too: removal only hides the row, and the file stays in storage.
export const MAX_DOCUMENTS_PER_APPLICATION = 50;

export async function addDocument(
  deps: HandlerDeps,
  principal: Principal,
  req: AddDocumentRequest
): Promise<AddDocumentResponse> {
  if (req.applicationId === '') {
    throw new HandlerError('INVALID_ARGUMENT', 'application_id is required');
  }
  assertValidDocumentUrl(req.url);
  const owner = await loadOwnerOrThrow(deps, req.applicationId);
  // ADS-1272: while the application is a `draft` it is private to the owning
  // adopter; rescue staff may add/remove its documents only once it has left draft.
  requireDraftAwareWriteScope(principal, APPLICATIONS_UPDATE, {
    status: owner.status,
    adopterId: owner.user_id,
    rescueId: owner.rescue_id,
  });

  const sql = `
    INSERT INTO application_documents
      (document_id, application_id, type, filename, url, size, mime_type, uploaded_by)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    RETURNING document_id, application_id, type, filename, url, size, mime_type, created_at
  `;
  const params = [
    randomUUID(),
    req.applicationId,
    req.type,
    req.filename,
    req.url,
    req.size ?? null,
    req.mimeType ?? null,
    principal.userId,
  ];

  const row = await withTransaction(deps, async ({ client }) => {
    // Held until commit, so uploads arriving together cannot all see the last free place.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `application-documents:${req.applicationId}`,
    ]);
    const { rows: counted } = await client.query<{ total: number }>(
      `SELECT count(*)::int AS total FROM application_documents WHERE application_id = $1`,
      [req.applicationId]
    );
    if (counted[0].total >= MAX_DOCUMENTS_PER_APPLICATION) {
      throw new HandlerError('FAILED_PRECONDITION', 'this application has too many documents');
    }
    const { rows } = await client.query<DocumentRow>(sql, params);
    return rows[0];
  });

  return { document: rowToProto(row) };
}

// --- ListDocuments ---------------------------------------------------

// ADS-1323: ListDocumentsRequest has no pagination fields, so this is a
// hard cap rather than a page size — bounds worst-case memory/latency for
// an application with an unusually large document count.
const LIST_DOCUMENTS_LIMIT = 500;

export async function listDocuments(
  deps: HandlerDeps,
  principal: Principal,
  req: ListDocumentsRequest
): Promise<ListDocumentsResponse> {
  if (req.applicationId === '') {
    throw new HandlerError('INVALID_ARGUMENT', 'application_id is required');
  }

  // Scope from the application's owner / rescue — the read model row. ADS-1261:
  // while the application is a `draft` it is private to the owning adopter;
  // rescue staff may read its documents only once it has left draft.
  const owner = await loadOwnerOrThrow(deps, req.applicationId);
  requireDraftAwareReadScope(principal, APPLICATIONS_VIEW, {
    status: owner.status,
    adopterId: owner.user_id,
    rescueId: owner.rescue_id,
  });

  const { rows } = await deps.pool.query<DocumentRow>(
    `SELECT document_id, application_id, type, filename, url, size, mime_type, created_at
       FROM application_documents
      WHERE application_id = $1 AND deleted_at IS NULL
      ORDER BY created_at ASC
      LIMIT ${LIST_DOCUMENTS_LIMIT}`,
    [req.applicationId]
  );

  return { documents: rows.map(rowToProto) };
}

// --- RemoveDocument --------------------------------------------------

export async function removeDocument(
  deps: HandlerDeps,
  principal: Principal,
  req: RemoveDocumentRequest
): Promise<RemoveDocumentResponse> {
  if (req.applicationId === '') {
    throw new HandlerError('INVALID_ARGUMENT', 'application_id is required');
  }
  if (req.documentId === '') {
    throw new HandlerError('INVALID_ARGUMENT', 'document_id is required');
  }
  const owner = await loadOwnerOrThrow(deps, req.applicationId);
  // ADS-1272: while the application is a `draft` it is private to the owning
  // adopter; rescue staff may add/remove its documents only once it has left draft.
  requireDraftAwareWriteScope(principal, APPLICATIONS_UPDATE, {
    status: owner.status,
    adopterId: owner.user_id,
    rescueId: owner.rescue_id,
  });

  const { rowCount } = await deps.pool.query(
    `UPDATE application_documents
        SET deleted_at = now()
      WHERE document_id = $1 AND application_id = $2 AND deleted_at IS NULL`,
    [req.documentId, req.applicationId]
  );
  if (rowCount === 0) {
    throw new HandlerError('NOT_FOUND', 'document not found');
  }

  return {};
}
