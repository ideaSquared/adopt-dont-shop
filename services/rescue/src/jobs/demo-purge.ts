// Staging-only purge of old demo data (see packages/events/src/demo-purge.ts).
//
// purgeExpiredDemoRescues runs once a day: it hard-deletes demo rescues (made
// by the ops demo commands, so their email is a generated
// demo-xxxxxxxxxx@example.com address) older than DEMO_RETENTION_DAYS. Staff,
// invitations, settings, questions, placements and billing rows cascade or are
// deleted with them, then `rescue.demoRescuesPurged` tells pets, applications,
// chat and moderation to delete theirs.
//
// purgeDemoUsers is this service's slice of `auth.demoUsersPurged`: the purged
// users' memberships, invitations and applications in any rescue.

import { createHash } from 'node:crypto';

import type { NatsConnection } from 'nats';
import type { Pool, PoolClient } from 'pg';

import {
  DEMO_EMAIL_REGEX,
  DEMO_RESCUES_PURGED,
  DEMO_RETENTION_DAYS,
  withTransaction,
  type DemoRescuesPurgedPayload,
  type DemoUsersPurgedPayload,
} from '@adopt-dont-shop/events';

// Bounds one run; a larger backlog drains over the following days.
const DEMO_PURGE_BATCH = 500;
export const DEMO_PURGE_INTERVAL_MS = 24 * 60 * 60 * 1000;

const eventIdFor = (rescueIds: readonly string[]): string =>
  `${DEMO_RESCUES_PURGED}.${createHash('sha256')
    .update([...rescueIds].sort().join(','))
    .digest('hex')}`;

export async function purgeExpiredDemoRescues(deps: {
  pool: Pool;
  nats: NatsConnection;
}): Promise<number> {
  return withTransaction(deps, async ({ client, publish }) => {
    const { rows } = await client.query<{ rescue_id: string }>(
      `DELETE FROM rescues
        WHERE rescue_id IN (
          SELECT rescue_id FROM rescues
           WHERE email ~ $1
             AND created_at < now() - make_interval(days => $2)
           ORDER BY created_at
           LIMIT $3
        )
       RETURNING rescue_id`,
      [DEMO_EMAIL_REGEX, DEMO_RETENTION_DAYS, DEMO_PURGE_BATCH]
    );
    if (rows.length === 0) return 0;

    const rescueIds = rows.map(r => r.rescue_id);
    // billing_events has no foreign key to cascade from.
    await client.query(`DELETE FROM billing_events WHERE rescue_id = ANY($1::uuid[])`, [rescueIds]);

    const payload: DemoRescuesPurgedPayload = { rescueIds };
    publish({ id: eventIdFor(rescueIds), type: DEMO_RESCUES_PURGED, payload });
    return rows.length;
  });
}

export async function purgeDemoUsers(
  client: PoolClient,
  { userIds, emails }: DemoUsersPurgedPayload
): Promise<void> {
  await client.query(`DELETE FROM staff_members WHERE user_id = ANY($1::uuid[])`, [userIds]);
  await client.query(
    `DELETE FROM invitations WHERE user_id = ANY($1::uuid[]) OR email = ANY($2::text[])`,
    [userIds, emails]
  );
  await client.query(`DELETE FROM recruitment_applications WHERE user_id = ANY($1::uuid[])`, [
    userIds,
  ]);
  await client.query(`DELETE FROM foster_profiles WHERE user_id = ANY($1::uuid[])`, [userIds]);
  await client.query(`DELETE FROM foster_request_recipients WHERE user_id = ANY($1::uuid[])`, [
    userIds,
  ]);
  await client.query(
    `UPDATE foster_requests SET created_by = NULL WHERE created_by = ANY($1::uuid[])`,
    [userIds]
  );
  await client.query(`DELETE FROM foster_placements WHERE foster_user_id = ANY($1::uuid[])`, [
    userIds,
  ]);
}
