// The chat slice of the staging demo purge (packages/events/src/demo-purge.ts).
// A purged rescue's chats go, and so does every chat a purged user took part
// in as the adopter ('user' role); participants, messages, reads and
// reactions cascade. A purged user's messages, reads, reactions and
// memberships in any other chat go too.

import type { PoolClient } from 'pg';

import type { DemoRescuesPurgedPayload, DemoUsersPurgedPayload } from '@adopt-dont-shop/events';

export async function purgeDemoUsers(
  client: PoolClient,
  { userIds }: DemoUsersPurgedPayload
): Promise<void> {
  await client.query(
    `DELETE FROM chats WHERE chat_id IN (
       SELECT chat_id FROM chat_participants
        WHERE role = 'user' AND participant_id = ANY($1::uuid[])
     )`,
    [userIds]
  );
  await client.query(`DELETE FROM message_reactions WHERE user_id = ANY($1::uuid[])`, [userIds]);
  await client.query(`DELETE FROM message_reads WHERE user_id = ANY($1::uuid[])`, [userIds]);
  await client.query(`DELETE FROM messages WHERE sender_id = ANY($1::uuid[])`, [userIds]);
  await client.query(`DELETE FROM chat_participants WHERE participant_id = ANY($1::uuid[])`, [
    userIds,
  ]);
}

export async function purgeDemoRescues(
  client: PoolClient,
  { rescueIds }: DemoRescuesPurgedPayload
): Promise<void> {
  await client.query(`DELETE FROM chats WHERE rescue_id = ANY($1::uuid[])`, [rescueIds]);
}
