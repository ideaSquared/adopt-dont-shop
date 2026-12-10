import type { NatsConnection } from 'nats';
import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';

import type { HandlerDeps } from './adapter.js';
import { generateReferenceToken, hashReferenceToken } from './reference-request-tokens.js';
import { getReferenceRequest, submitReferenceResponse } from './reference-response-handlers.js';

const ANSWER = {
  knownForMonths: 30,
  relationship: 'Former neighbour',
  suitabilityRating: 4,
  concerns: 'Needs a secure garden',
  consentToContact: true,
};

const FUTURE = new Date(Date.now() + 60_000);
const PAST = new Date(Date.now() - 60_000);

const requestRow = (overrides: Record<string, unknown> = {}) => ({
  request_id: 'req-1',
  application_id: 'app-1',
  reference_id: 'ref-0',
  rescue_id: 'rsc-1',
  expires_at: FUTURE,
  responded_at: null,
  ...overrides,
});

// One scripted result for the pool (read) and one for the transaction's first query (the locked
// SELECT); the UPDATEs and the outbox insert get empty / fixed results.
function makeDeps(row: unknown | undefined) {
  const respondedAt = new Date('2026-07-01T10:00:00.000Z');
  const client = {
    query: vi.fn(async (sql: string, _params?: unknown[]) => {
      const op = sql.trim().split(/\s+/)[0].toUpperCase();
      if (op === 'SELECT') {
        return { rows: row === undefined ? [] : [row] };
      }
      if (sql.includes('RETURNING responded_at')) {
        return { rows: [{ responded_at: respondedAt }] };
      }
      return { rows: [] };
    }),
    release: vi.fn(),
  };
  const pool = {
    connect: vi.fn().mockResolvedValue(client),
    query: vi.fn(async () => ({ rows: row === undefined ? [] : [row] })),
  };
  const publish = vi.fn().mockResolvedValue({ seq: 1 });
  const nats = { publish, jetstream: () => ({ publish }) };
  const deps = { pool: pool as unknown as Pool, nats: nats as unknown as NatsConnection };
  return { deps: deps as HandlerDeps, pool, client, respondedAt };
}

describe('getReferenceRequest', () => {
  it('returns the expiry of an answerable token, looked up by hash', async () => {
    const token = generateReferenceToken();
    const { deps, pool } = makeDeps(requestRow());

    const res = await getReferenceRequest(deps, null, { token });

    expect(res.expiresAt).toBe(FUTURE.toISOString());
    expect(pool.query.mock.calls[0]).toEqual([expect.any(String), [hashReferenceToken(token)]]);
  });

  it.each([
    ['unknown', undefined, 'NOT_FOUND', 'reference_request_invalid'],
    [
      'answered',
      requestRow({ responded_at: PAST }),
      'ALREADY_EXISTS',
      'reference_request_already_used',
    ],
    [
      'expired',
      requestRow({ expires_at: PAST }),
      'FAILED_PRECONDITION',
      'reference_request_expired',
    ],
    [
      'answered and expired',
      requestRow({ responded_at: PAST, expires_at: PAST }),
      'ALREADY_EXISTS',
      'reference_request_already_used',
    ],
  ])('tells a %s token apart', async (_name, row, code, message) => {
    const { deps } = makeDeps(row);

    await expect(
      getReferenceRequest(deps, null, { token: generateReferenceToken() })
    ).rejects.toMatchObject({ code, message });
  });

  it('does not query the database for a malformed token', async () => {
    const { deps, pool } = makeDeps(requestRow());

    await expect(getReferenceRequest(deps, null, { token: 'nope' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(pool.query).not.toHaveBeenCalled();
  });
});

describe('submitReferenceResponse', () => {
  it('records the validated answers and completes the reference check', async () => {
    const { deps, client, respondedAt } = makeDeps(requestRow());

    const res = await submitReferenceResponse(deps, null, {
      token: generateReferenceToken(),
      ...ANSWER,
    });

    expect(res.respondedAt).toBe(respondedAt.toISOString());
    const sqls = client.query.mock.calls.map(([sql]) => sql as string);
    const update = client.query.mock.calls.find(([sql]) =>
      (sql as string).includes('RETURNING responded_at')
    );
    expect(JSON.parse((update?.[1] as string[])[1])).toEqual(ANSWER);
    expect(
      sqls.some(sql => /application_reference_checks/.test(sql) && /completed/.test(sql))
    ).toBe(true);
  });

  it('names only the invalid fields, never their values', async () => {
    const { deps, pool, client } = makeDeps(requestRow());

    const err = await submitReferenceResponse(deps, null, {
      token: generateReferenceToken(),
      ...ANSWER,
      relationship: '',
      suitabilityRating: 9,
      concerns: 'x'.repeat(2001),
    }).catch((e: unknown) => e);

    expect(err).toMatchObject({ code: 'INVALID_ARGUMENT' });
    const message = (err as Error).message;
    expect(message).toContain('relationship');
    expect(message).toContain('suitabilityRating');
    expect(message).not.toContain('xxxx');
    expect(pool.query).not.toHaveBeenCalled();
    expect(client.query).not.toHaveBeenCalled();
  });

  it.each([
    ['unknown', undefined, 'NOT_FOUND'],
    ['answered', requestRow({ responded_at: PAST }), 'ALREADY_EXISTS'],
    ['expired', requestRow({ expires_at: PAST }), 'FAILED_PRECONDITION'],
    ['withdrawn-application', requestRow({ application_status: 'withdrawn' }), 'NOT_FOUND'],
    ['rejected-application', requestRow({ application_status: 'rejected' }), 'NOT_FOUND'],
    ['failed-check', requestRow({ check_status: 'failed' }), 'NOT_FOUND'],
  ])('refuses a %s token without writing', async (_name, row, code) => {
    const { deps, client } = makeDeps(row);

    await expect(
      submitReferenceResponse(deps, null, { token: generateReferenceToken(), ...ANSWER })
    ).rejects.toMatchObject({ code });
    expect(client.query.mock.calls.some(([sql]) => /^\s*UPDATE/i.test(sql as string))).toBe(false);
  });
});
