import type { NatsConnection } from 'nats';
import type { Pool, PoolClient } from 'pg';
import { describe, expect, it, vi } from 'vitest';

import { DEMO_RESCUES_PURGED, DEMO_USERS_PURGED, registerDemoPurgeSubscribers } from './index.js';

// A JetStream fake holding one backlog message per subject. Each durable
// consumer replays the messages whose subject matches its filter.
function makeBus(backlog: Record<string, unknown>) {
  const consumersAdded: Array<{ durable_name?: string; filter_subject?: string }> = [];
  const jsm = {
    consumers: {
      add: vi.fn(
        async (_stream: string, cfg: { durable_name?: string; filter_subject?: string }) => {
          consumersAdded.push(cfg);
          return cfg;
        }
      ),
    },
  };
  const js = {
    consumers: {
      get: vi.fn(async (_stream: string, durable: string) => {
        const subject = consumersAdded.find(c => c.durable_name === durable)?.filter_subject ?? '';
        const messages =
          subject in backlog
            ? [
                {
                  subject,
                  data: new TextEncoder().encode(JSON.stringify({ payload: backlog[subject] })),
                  ack: vi.fn(),
                  nak: vi.fn(),
                  term: vi.fn(),
                  redelivered: false,
                },
              ]
            : [];
        return {
          consume: vi.fn(async () => ({
            async *[Symbol.asyncIterator]() {
              yield* messages;
            },
            close: vi.fn(async () => undefined),
          })),
        };
      }),
    },
  };
  // A structural fake of the two NatsConnection methods subscribe() calls.
  const nc = {
    jetstreamManager: vi.fn(async () => jsm),
    jetstream: vi.fn(() => js),
  } as unknown as NatsConnection;
  return { nc, consumersAdded };
}

function makePool(failOn?: string) {
  const queries: string[] = [];
  const client = {
    query: vi.fn(async (sql: string) => {
      queries.push(sql);
      if (failOn !== undefined && sql === failOn) throw new Error('boom');
      return { rows: [] };
    }),
    release: vi.fn(),
  };
  // A structural fake: the helper only calls connect() and the client's query/release.
  const pool = { connect: vi.fn().mockResolvedValue(client) } as unknown as Pool;
  return { pool, queries, client };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 50; i++) {
    await new Promise(r => setImmediate(r));
  }
};

describe('registerDemoPurgeSubscribers', () => {
  it('runs the user purge in a transaction with the ids and emails from the event', async () => {
    const bus = makeBus({ [DEMO_USERS_PURGED]: { userIds: ['u-1'], emails: ['e@x'] } });
    const { pool, queries } = makePool();
    const seen: unknown[] = [];

    registerDemoPurgeSubscribers({
      nats: bus.nc,
      pool,
      service: 'pets',
      purgeUsers: async (client: PoolClient, payload) => {
        seen.push(payload);
        await client.query('DELETE users');
      },
    });
    await flush();

    expect(seen).toEqual([{ userIds: ['u-1'], emails: ['e@x'] }]);
    expect(queries).toEqual(['BEGIN', 'DELETE users', 'COMMIT']);
    expect(bus.consumersAdded.map(c => c.durable_name)).toEqual(['pets-auth-demoUsersPurged']);
  });

  it('runs the rescue purge for rescue events', async () => {
    const bus = makeBus({ [DEMO_RESCUES_PURGED]: { rescueIds: ['r-1'] } });
    const { pool } = makePool();
    const seen: unknown[] = [];

    registerDemoPurgeSubscribers({
      nats: bus.nc,
      pool,
      service: 'pets',
      purgeUsers: async () => undefined,
      purgeRescues: async (_client, payload) => {
        seen.push(payload);
      },
    });
    await flush();

    expect(seen).toEqual([{ rescueIds: ['r-1'] }]);
    expect(bus.consumersAdded.map(c => c.durable_name)).toEqual([
      'pets-auth-demoUsersPurged',
      'pets-rescue-demoRescuesPurged',
    ]);
  });

  it('ignores an event with no ids', async () => {
    const bus = makeBus({ [DEMO_USERS_PURGED]: { userIds: [] } });
    const { pool, queries } = makePool();
    const purgeUsers = vi.fn(async () => undefined);

    registerDemoPurgeSubscribers({ nats: bus.nc, pool, service: 'pets', purgeUsers });
    await flush();

    expect(purgeUsers).not.toHaveBeenCalled();
    expect(queries).toEqual([]);
  });

  it('rolls back and reports the error when the purge fails', async () => {
    const bus = makeBus({ [DEMO_USERS_PURGED]: { userIds: ['u-1'] } });
    const { pool, queries } = makePool('DELETE users');
    const onError = vi.fn();

    registerDemoPurgeSubscribers({
      nats: bus.nc,
      pool,
      service: 'pets',
      purgeUsers: async client => {
        await client.query('DELETE users');
      },
      onError,
    });
    await flush();

    expect(queries).toEqual(['BEGIN', 'DELETE users', 'ROLLBACK']);
    expect(onError).toHaveBeenCalledWith(expect.any(Error), DEMO_USERS_PURGED);
  });
});
