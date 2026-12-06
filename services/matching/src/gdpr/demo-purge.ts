// The matching slice of the staging demo purge
// (packages/events/src/demo-purge.ts): a purged user's match profile, swipe
// sessions and swipes.

import type { PoolClient } from 'pg';

import type { DemoUsersPurgedPayload } from '@adopt-dont-shop/events';

export async function purgeDemoUsers(
  client: PoolClient,
  { userIds }: DemoUsersPurgedPayload
): Promise<void> {
  for (const table of ['swipe_actions', 'swipe_sessions', 'adopter_match_profiles']) {
    await client.query(`DELETE FROM ${table} WHERE user_id = ANY($1::uuid[])`, [userIds]);
  }
}
