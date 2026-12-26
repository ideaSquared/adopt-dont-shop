// Real-Postgres coverage for the public reference-response handlers (#1936): the hashed token
// lookup, the once-only answer under concurrency, expiry, and the audit event on commit.
// GDPR erasure and the retention purge are covered in gdpr/erase.test.ts and
// jobs/reference-request-retention.integration.test.ts.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createTestDatabase, makeNatsDouble, type TestDatabase } from '@adopt-dont-shop/test-utils';

import type { HandlerDeps } from './adapter.js';
import { issueReferenceRequest, hashReferenceToken } from './reference-request-tokens.js';
import { getReferenceRequest, submitReferenceResponse } from './reference-response-handlers.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

const DB_OPTIONS = {
  schemaPrefix: 'applications',
  migrationsDir: MIGRATIONS_DIR,
  registerTsxLoader: true,
} as const;

const ANSWER = {
  knownForMonths: 30,
  relationship: 'Former neighbour',
  suitabilityRating: 4,
  concerns: 'Needs a secure garden',
  consentToContact: true,
};

describe.skipIf(!process.env.DATABASE_URL)('reference responses (real Postgres)', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase(DB_OPTIONS);
  }, 120_000);
  afterAll(async () => {
    await db.drop();
  });
  beforeEach(async () => {
    await db.pool.query(
      'TRUNCATE applications, application_reference_checks, event_outbox CASCADE'
    );
  });

  const depsFor = () => {
    const nats = makeNatsDouble();
    const deps: HandlerDeps = { pool: db.pool, nats: nats.connection };
    return { deps, nats };
  };

  // An application with one tracked referee and one issued request.
  const seedRequest = async (
    opts: { now?: Date; deleted?: boolean; applicationStatus?: string; checkStatus?: string } = {}
  ) => {
    const applicationId = randomUUID();
    const rescueId = randomUUID();
    await db.pool.query(
      `INSERT INTO applications (application_id, user_id, pet_id, rescue_id, status, deleted_at)
       VALUES ($1, $2, $3, $4, $6::application_status, CASE WHEN $5::boolean THEN now() END)`,
      [
        applicationId,
        randomUUID(),
        randomUUID(),
        rescueId,
        opts.deleted ?? false,
        opts.applicationStatus ?? 'submitted',
      ]
    );
    await db.pool.query(
      `INSERT INTO application_reference_checks (application_id, reference_id, name, email, status)
       VALUES ($1, 'ref-0', 'Pat Referee', 'pat@example.com', $2::reference_check_status)`,
      [applicationId, opts.checkStatus ?? 'contacted']
    );
    const client = await db.pool.connect();
    try {
      const issued = await issueReferenceRequest(client, {
        applicationId,
        referenceId: 'ref-0',
        ...(opts.now ? { now: opts.now } : {}),
      });
      return { applicationId, rescueId, ...issued };
    } finally {
      client.release();
    }
  };

  it('stores only the hash of the token', async () => {
    const { token, requestId } = await seedRequest();

    const { rows } = await db.pool.query<{ token_hash: string }>(
      `SELECT token_hash FROM application_reference_requests WHERE request_id = $1`,
      [requestId]
    );
    expect(rows[0].token_hash).toBe(hashReferenceToken(token));
    expect(rows[0].token_hash).not.toContain(token);
  });

  it('reports a fresh token as answerable', async () => {
    const { token, expiresAt } = await seedRequest();

    const res = await getReferenceRequest(depsFor().deps, null, { token });

    expect(res.expiresAt).toBe(expiresAt.toISOString());
  });

  it('records the answers, completes the reference check and audits on commit', async () => {
    const { token, applicationId, requestId, rescueId } = await seedRequest();
    const { deps, nats } = depsFor();

    const res = await submitReferenceResponse(deps, null, { token, ...ANSWER });

    expect(res.respondedAt).not.toBe('');
    const { rows } = await db.pool.query<{ response: unknown; responded_at: Date | null }>(
      `SELECT response, responded_at FROM application_reference_requests WHERE request_id = $1`,
      [requestId]
    );
    expect(rows[0].response).toEqual(ANSWER);
    expect(rows[0].responded_at).not.toBeNull();

    const checks = await db.pool.query<{ status: string }>(
      `SELECT status FROM application_reference_checks
        WHERE application_id = $1 AND reference_id = 'ref-0'`,
      [applicationId]
    );
    expect(checks.rows[0].status).toBe('completed');

    const published = nats.publishSpy.mock.calls.filter(
      ([subject]) => subject === 'applications.actionTaken'
    );
    expect(published).toHaveLength(1);
    const envelope = JSON.parse(new TextDecoder().decode(published[0][1] as Uint8Array));
    const payload = envelope.payload;
    expect(payload).toMatchObject({
      aggregateType: 'application_reference_request',
      aggregateId: requestId,
      action: 'respond',
      payload: { applicationId, referenceId: 'ref-0', rescueId },
    });
    expect(payload.actorUserId).toBeUndefined();
    // Ids only: no answers, no referee details, no token.
    const serialised = JSON.stringify(envelope);
    for (const secret of [token, 'pat@example.com', 'Pat Referee', 'secure garden']) {
      expect(serialised).not.toContain(secret);
    }
  });

  it('refuses a replay with a clear error and keeps the first answer', async () => {
    const { token, requestId } = await seedRequest();
    const { deps, nats } = depsFor();
    await submitReferenceResponse(deps, null, { token, ...ANSWER });

    await expect(
      submitReferenceResponse(deps, null, { token, ...ANSWER, relationship: 'Changed' })
    ).rejects.toMatchObject({ code: 'ALREADY_EXISTS', message: 'reference_request_already_used' });
    await expect(getReferenceRequest(deps, null, { token })).rejects.toMatchObject({
      code: 'ALREADY_EXISTS',
    });

    const { rows } = await db.pool.query<{ response: { relationship: string } }>(
      `SELECT response FROM application_reference_requests WHERE request_id = $1`,
      [requestId]
    );
    expect(rows[0].response.relationship).toBe(ANSWER.relationship);
    expect(
      nats.publishSpy.mock.calls.filter(([subject]) => subject === 'applications.actionTaken')
    ).toHaveLength(1);
  });

  it('lets exactly one of two simultaneous answers win', async () => {
    const { token } = await seedRequest();
    const { deps } = depsFor();

    const results = await Promise.allSettled([
      submitReferenceResponse(deps, null, { token, ...ANSWER }),
      submitReferenceResponse(deps, null, { token, ...ANSWER }),
    ]);

    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find(r => r.status === 'rejected');
    expect(rejected).toMatchObject({ reason: { code: 'ALREADY_EXISTS' } });
  });

  it('refuses an expired token, for both read and answer, and leaves the check alone', async () => {
    const { token, applicationId } = await seedRequest({
      now: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
    });
    const { deps } = depsFor();

    await expect(getReferenceRequest(deps, null, { token })).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
      message: 'reference_request_expired',
    });
    await expect(submitReferenceResponse(deps, null, { token, ...ANSWER })).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
      message: 'reference_request_expired',
    });
    const checks = await db.pool.query<{ status: string }>(
      `SELECT status FROM application_reference_checks WHERE application_id = $1`,
      [applicationId]
    );
    expect(checks.rows[0].status).toBe('contacted');
  });

  it('treats an unknown token and a deleted application the same way: invalid', async () => {
    const { token } = await seedRequest({ deleted: true });
    const { deps } = depsFor();
    const unknown = 'A'.repeat(43);

    for (const t of [token, unknown, 'short']) {
      await expect(getReferenceRequest(deps, null, { token: t })).rejects.toMatchObject({
        code: 'NOT_FOUND',
        message: 'reference_request_invalid',
      });
      await expect(
        submitReferenceResponse(deps, null, { token: t, ...ANSWER })
      ).rejects.toMatchObject({ code: 'NOT_FOUND', message: 'reference_request_invalid' });
    }
  });

  it('reads a request on a withdrawn or rejected application as invalid', async () => {
    const { deps } = depsFor();
    for (const applicationStatus of ['withdrawn', 'rejected']) {
      const { token } = await seedRequest({ applicationStatus });
      await expect(submitReferenceResponse(deps, null, { token, ...ANSWER })).rejects.toMatchObject(
        { code: 'NOT_FOUND', message: 'reference_request_invalid' }
      );
    }
  });

  it('does not overwrite a check staff have marked failed', async () => {
    const { token, applicationId } = await seedRequest({ checkStatus: 'failed' });

    await expect(
      submitReferenceResponse(depsFor().deps, null, { token, ...ANSWER })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const { rows } = await db.pool.query<{ status: string }>(
      `SELECT status FROM application_reference_checks WHERE application_id = $1`,
      [applicationId]
    );
    expect(rows[0].status).toBe('failed');
  });

  it('rejects invalid answers without consuming the token', async () => {
    const { token } = await seedRequest();
    const { deps } = depsFor();

    await expect(
      submitReferenceResponse(deps, null, { token, ...ANSWER, suitabilityRating: 9 })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });

    await expect(submitReferenceResponse(deps, null, { token, ...ANSWER })).resolves.toBeDefined();
  });
});
