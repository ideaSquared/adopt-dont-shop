import type { NatsConnection } from 'nats';
import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';

import { purgeDeclinedRecruitmentApplications } from './recruitment-retention.js';

function makeDeps(batches: number[]) {
  const remaining = [...batches];
  const clientQuery = vi.fn().mockImplementation(async (sql: string) => {
    if (/DELETE FROM rescue\.recruitment_applications/.test(sql)) {
      const count = remaining.shift() ?? 0;
      return { rows: Array.from({ length: count }, (_, i) => ({ application_id: `app-${i}` })) };
    }
    return { rows: [] };
  });
  const client = { query: clientQuery, release: vi.fn() };
  const pool = {
    connect: vi.fn().mockResolvedValue(client),
    query: vi.fn().mockResolvedValue({ rows: [] }),
  };
  const publish = vi.fn();
  const nats = { publish, jetstream: () => ({ publish }) };
  return {
    deps: { pool: pool as unknown as Pool, nats: nats as unknown as NatsConnection },
    clientQuery,
    publish,
  };
}

const deleteCalls = (clientQuery: ReturnType<typeof vi.fn>) =>
  clientQuery.mock.calls.filter(([sql]) =>
    /DELETE FROM rescue\.recruitment_applications/.test(sql as string)
  ) as Array<[string, unknown[]]>;

describe('purgeDeclinedRecruitmentApplications', () => {
  it('deletes only declined applications decided more than 12 months ago', async () => {
    const { deps, clientQuery } = makeDeps([0]);

    await purgeDeclinedRecruitmentApplications(deps, { batchSize: 100 });

    const [sql, params] = deleteCalls(clientQuery)[0];
    expect(sql).toContain("status = 'declined'");
    expect(sql).toMatch(/decided_at < now\(\) - make_interval\(months => \$2\)/);
    expect(params).toEqual([100, 12]);
  });

  it('keeps going until a batch comes back short, then reports one audit summary', async () => {
    const { deps, clientQuery, publish } = makeDeps([2, 2, 1]);

    const result = await purgeDeclinedRecruitmentApplications(deps, { batchSize: 2 });

    expect(result).toEqual({ deletedCount: 5 });
    expect(deleteCalls(clientQuery)).toHaveLength(3);
    const published = publish.mock.calls.filter(([subject]) => subject === 'rescue.actionTaken');
    expect(published).toHaveLength(1);
    const envelope = JSON.parse(new TextDecoder().decode(published[0][1] as Uint8Array)) as {
      payload: Record<string, unknown>;
    };
    expect(envelope.payload).toMatchObject({
      aggregateType: 'recruitment_retention_run',
      action: 'retention_purge',
      payload: { deletedCount: 5, retentionMonths: 12 },
    });
    expect(envelope.payload.actorUserId).toBeUndefined();
  });

  it('publishes nothing when there was nothing to purge', async () => {
    const { deps, publish } = makeDeps([0]);

    const result = await purgeDeclinedRecruitmentApplications(deps, { batchSize: 10 });

    expect(result).toEqual({ deletedCount: 0 });
    expect(publish).not.toHaveBeenCalled();
  });
});
