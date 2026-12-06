// Staging demo-data purge. The ops demo commands make throwaway accounts
// (demo-xxxxxxxxxx@example.com) and rescues on staging; nothing removed them,
// so they piled up. Once a day, on staging only:
//
//   * service.auth hard-deletes demo users older than the retention window and
//     publishes `auth.demoUsersPurged` with their ids and emails.
//   * service.rescue hard-deletes demo rescues older than the window and
//     publishes `rescue.demoRescuesPurged` with their ids.
//
// Every other service holding user- or rescue-keyed rows subscribes through
// registerDemoPurgeSubscribers and deletes its own slice. Deletes are
// idempotent, so a redelivered event is a no-op.

import type { NatsConnection } from 'nats';
import type { Pool, PoolClient } from 'pg';

import { subscribe, type SubscriptionHandle } from './subscribe.js';

export const DEMO_USERS_PURGED = 'auth.demoUsersPurged';
export const DEMO_RESCUES_PURGED = 'rescue.demoRescuesPurged';

// Demo data older than this is purged.
export const DEMO_RETENTION_DAYS = 30;

// The address shape every ops demo command generates. Kept in step with
// DEMO_EMAIL_PATTERN in services/ops/src/demo-rescue.ts.
export const DEMO_EMAIL_REGEX = '^demo-[a-z0-9]{10}@example\\.com$';

export type DemoUsersPurgedPayload = {
  userIds: string[];
  emails: string[];
};

export type DemoRescuesPurgedPayload = {
  rescueIds: string[];
};

const stringArray = (value: unknown): string[] | null =>
  Array.isArray(value) && value.every(v => typeof v === 'string') ? value : null;

const fieldsOf = (payload: unknown): Record<string, unknown> =>
  typeof payload === 'object' && payload !== null
    ? Object.fromEntries(Object.entries(payload))
    : {};

export const parseDemoUsersPurged = (payload: unknown): DemoUsersPurgedPayload | null => {
  const fields = fieldsOf(payload);
  const userIds = stringArray(fields.userIds);
  if (userIds === null || userIds.length === 0) return null;
  return { userIds, emails: stringArray(fields.emails) ?? [] };
};

export const parseDemoRescuesPurged = (payload: unknown): DemoRescuesPurgedPayload | null => {
  const rescueIds = stringArray(fieldsOf(payload).rescueIds);
  if (rescueIds === null || rescueIds.length === 0) return null;
  return { rescueIds };
};

// A purge callback deletes this service's slice inside an open transaction.
export type DemoPurgeFn<T> = (client: PoolClient, payload: T) => Promise<void>;

export type RegisterDemoPurgeSubscribersOptions = {
  nats: NatsConnection;
  pool: Pool;
  service: string;
  purgeUsers?: DemoPurgeFn<DemoUsersPurgedPayload>;
  purgeRescues?: DemoPurgeFn<DemoRescuesPurgedPayload>;
  onError?: (err: unknown, subject: string) => void;
};

const inTransaction = async <T>(pool: Pool, purge: DemoPurgeFn<T>, payload: T): Promise<void> => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await purge(client, payload);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};

const durableFor = (service: string, subject: string): string =>
  `${service}-${subject.replaceAll('.', '-')}`;

export function registerDemoPurgeSubscribers(
  opts: RegisterDemoPurgeSubscribersOptions
): SubscriptionHandle[] {
  const { nats, pool, service, purgeUsers, purgeRescues } = opts;
  const onError = opts.onError
    ? (err: unknown, ctx: { subject: string }) => opts.onError?.(err, ctx.subject)
    : undefined;

  const users =
    purgeUsers === undefined
      ? []
      : [
          subscribe<unknown>(
            nats,
            {
              subject: DEMO_USERS_PURGED,
              durable: durableFor(service, DEMO_USERS_PURGED),
              onError,
            },
            async raw => {
              const payload = parseDemoUsersPurged(raw);
              if (payload !== null) await inTransaction(pool, purgeUsers, payload);
            }
          ),
        ];

  const rescues =
    purgeRescues === undefined
      ? []
      : [
          subscribe<unknown>(
            nats,
            {
              subject: DEMO_RESCUES_PURGED,
              durable: durableFor(service, DEMO_RESCUES_PURGED),
              onError,
            },
            async raw => {
              const payload = parseDemoRescuesPurged(raw);
              if (payload !== null) await inTransaction(pool, purgeRescues, payload);
            }
          ),
        ];

  return [...users, ...rescues];
}
