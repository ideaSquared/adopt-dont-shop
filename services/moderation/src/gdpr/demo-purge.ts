// The moderation slice of the staging demo purge
// (packages/events/src/demo-purge.ts). Reports filed by or about a purged
// user, or about a purged rescue, go with their status history (cascade) and
// evidence; so do a purged user's sanctions, support tickets and the
// moderator actions taken against them.

import type { PoolClient } from 'pg';

import type { DemoRescuesPurgedPayload, DemoUsersPurgedPayload } from '@adopt-dont-shop/events';

const deleteReportsWhere = async (
  client: PoolClient,
  where: string,
  ids: readonly string[]
): Promise<void> => {
  const { rows } = await client.query<{ report_id: string }>(
    `DELETE FROM reports WHERE ${where} RETURNING report_id`,
    [ids]
  );
  await client.query(`DELETE FROM moderation_evidence WHERE parent_id = ANY($1::uuid[])`, [
    rows.map(r => r.report_id),
  ]);
};

export async function purgeDemoUsers(
  client: PoolClient,
  { userIds }: DemoUsersPurgedPayload
): Promise<void> {
  await deleteReportsWhere(
    client,
    'reporter_id = ANY($1::uuid[]) OR reported_user_id = ANY($1::uuid[])',
    userIds
  );
  await client.query(`DELETE FROM moderator_actions WHERE target_user_id = ANY($1::uuid[])`, [
    userIds,
  ]);
  await client.query(`DELETE FROM user_sanctions WHERE user_id = ANY($1::uuid[])`, [userIds]);
  await client.query(`DELETE FROM support_tickets WHERE user_id = ANY($1::uuid[])`, [userIds]);
}

export async function purgeDemoRescues(
  client: PoolClient,
  { rescueIds }: DemoRescuesPurgedPayload
): Promise<void> {
  // reported_entity_id is text: it holds a user, pet, rescue or message id.
  await deleteReportsWhere(client, 'reported_entity_id = ANY($1::text[])', rescueIds);
}
