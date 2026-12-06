// The notifications slice of the staging demo purge
// (packages/events/src/demo-purge.ts): a purged user's notifications, device
// tokens, preferences and emails. Emails are matched on the address as well,
// because some (verification, password reset) are queued without a user id.

import type { PoolClient } from 'pg';

import type { DemoUsersPurgedPayload } from '@adopt-dont-shop/events';

export async function purgeDemoUsers(
  client: PoolClient,
  { userIds, emails }: DemoUsersPurgedPayload
): Promise<void> {
  for (const table of [
    'notifications',
    'device_tokens',
    'email_preferences',
    'user_notification_prefs',
  ]) {
    await client.query(`DELETE FROM ${table} WHERE user_id = ANY($1::uuid[])`, [userIds]);
  }
  await client.query(
    `DELETE FROM email_queue WHERE user_id = ANY($1::uuid[]) OR to_email = ANY($2::text[])`,
    [userIds, emails]
  );
}
