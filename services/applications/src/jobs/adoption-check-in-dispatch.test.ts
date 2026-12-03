import type { NatsConnection } from 'nats';
import type { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { HandlerDeps } from '../grpc/adapter.js';
import { dispatchDueAdoptionCheckIns } from './adoption-check-in-dispatch.js';

// Same scripted-client pattern as application-staff-nudge.test.ts:
// BEGIN/COMMIT/ROLLBACK and the event_outbox INSERT are withTransaction's
// own infrastructure, not queries this job issues.
function makeMocks() {
  const clientScript: Array<{ rows: unknown[] }> = [];
  const client = {
    query: vi.fn(async (sql: string, _params?: unknown[]) => {
      const op = sql.trim().split(/\s+/)[0].toUpperCase();
      if (op === 'BEGIN' || op === 'COMMIT' || op === 'ROLLBACK') {
        return { rows: [] };
      }
      if (sql.includes('event_outbox')) {
        return { rows: [] };
      }
      const next = clientScript.shift();
      if (!next) {
        throw new Error(`client.query unscripted: ${sql.slice(0, 80)}`);
      }
      return next;
    }),
    release: vi.fn(),
  };
  const pool = {
    connect: vi.fn().mockResolvedValue(client),
    query: vi.fn(),
  };
  const natsPublish = vi.fn();
  const nats = { publish: natsPublish, jetstream: () => ({ publish: natsPublish }) };
  const deps: HandlerDeps = {
    pool: pool as unknown as Pool,
    nats: nats as unknown as NatsConnection,
  };
  return { deps, poolMock: pool, clientMock: client, natsMock: nats, clientScript };
}

const dueRow = (id: string) => ({
  check_in_id: id,
  application_id: 'app-1',
  adopter_id: 'user-1',
  rescue_id: 'rescue-1',
  pet_id: 'pet-1',
  offset_days: 3,
  due_at: '2026-12-01T09:00:00.000Z',
});

const decode = (data: Uint8Array) =>
  JSON.parse(new TextDecoder().decode(data)) as { id: string; payload: Record<string, unknown> };

describe('dispatchDueAdoptionCheckIns', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => vi.resetAllMocks());

  it('sends nothing when no check-in is due', async () => {
    mocks.clientScript.push({ rows: [] });

    const res = await dispatchDueAdoptionCheckIns(mocks.deps, { batchSize: 200 });

    expect(res.sentCount).toBe(0);
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('stamps sent_at and publishes one applications.checkInDue event per due check-in', async () => {
    mocks.clientScript.push({ rows: [dueRow('ci-1'), dueRow('ci-2')] });

    const res = await dispatchDueAdoptionCheckIns(mocks.deps, { batchSize: 200 });

    expect(res.sentCount).toBe(2);
    const [sql, params] = mocks.clientMock.query.mock.calls.find(([s]) =>
      s.includes('UPDATE adoption_check_ins')
    ) ?? ['', []];
    expect(sql).toContain('SET sent_at = now()');
    expect(params).toEqual([200]);
    expect(mocks.natsMock.publish).toHaveBeenCalledTimes(2);
    const [subject, data] = mocks.natsMock.publish.mock.calls[0] as [string, Uint8Array];
    expect(subject).toBe('applications.checkInDue');
    const envelope = decode(data);
    expect(envelope.id).toBe('applications.checkInDue.ci-1');
    // The notifications subscriber reads these fields.
    expect(envelope.payload).toEqual({
      checkInId: 'ci-1',
      applicationId: 'app-1',
      adopterId: 'user-1',
      rescueId: 'rescue-1',
      petId: 'pet-1',
      offsetDays: 3,
      dueAt: '2026-12-01T09:00:00.000Z',
    });
  });

  it('loops across bounded batches, each its own transaction, until a partial batch comes back', async () => {
    mocks.clientScript.push({ rows: [dueRow('ci-1'), dueRow('ci-2')] });
    mocks.clientScript.push({ rows: [dueRow('ci-3')] });

    const res = await dispatchDueAdoptionCheckIns(mocks.deps, { batchSize: 2 });

    expect(res.sentCount).toBe(3);
    expect(mocks.poolMock.connect).toHaveBeenCalledTimes(2);
    expect(mocks.natsMock.publish).toHaveBeenCalledTimes(3);
  });

  it('does not publish when the update throws', async () => {
    await expect(dispatchDueAdoptionCheckIns(mocks.deps, { batchSize: 200 })).rejects.toThrow();
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });
});
