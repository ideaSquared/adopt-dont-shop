// Token handling for reference requests (#1936). A reference request is answered by a referee
// with no account, through an emailed link, so the token is the whole credential: 256 random
// bits, shown once (in the email), and stored only as its SHA-256 hex.

import { createHash, randomBytes, randomUUID } from 'node:crypto';

import type { PoolClient } from 'pg';

// Days a freshly issued request stays answerable.
export const REFERENCE_REQUEST_TTL_DAYS = 14;

// 32 random bytes, base64url without padding.
export const REFERENCE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export const generateReferenceToken = (): string => randomBytes(32).toString('base64url');

export const hashReferenceToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

export type IssuedReferenceRequest = {
  requestId: string;
  // The raw token. Returned once so the caller can put it in the email; never persisted.
  token: string;
  expiresAt: Date;
};

// Mints a request for a referee already tracked in application_reference_checks. Callers own the
// transaction: the "send reference request" flow (#1937) issues the token and queues the email
// in one commit.
export async function issueReferenceRequest(
  client: PoolClient,
  args: { applicationId: string; referenceId: string; now?: Date }
): Promise<IssuedReferenceRequest> {
  const requestId = randomUUID();
  const token = generateReferenceToken();
  const sentAt = args.now ?? new Date();
  const expiresAt = new Date(sentAt.getTime() + REFERENCE_REQUEST_TTL_DAYS * 24 * 60 * 60 * 1000);
  await client.query(
    `INSERT INTO application_reference_requests
       (request_id, application_id, reference_id, token_hash, sent_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [requestId, args.applicationId, args.referenceId, hashReferenceToken(token), sentAt, expiresAt]
  );
  return { requestId, token, expiresAt };
}
