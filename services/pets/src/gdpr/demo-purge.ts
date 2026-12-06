// The pets slice of the staging demo purge (packages/events/src/demo-purge.ts).
// A purged rescue's pets go, with their media, views, status history and
// favourites (cascade); a purged user's favourites, ratings and views go.

import type { PoolClient } from 'pg';

import type { DemoRescuesPurgedPayload, DemoUsersPurgedPayload } from '@adopt-dont-shop/events';

export async function purgeDemoUsers(
  client: PoolClient,
  { userIds }: DemoUsersPurgedPayload
): Promise<void> {
  await client.query(`DELETE FROM user_favorites WHERE user_id = ANY($1::uuid[])`, [userIds]);
  await client.query(`DELETE FROM ratings WHERE reviewer_id = ANY($1::uuid[])`, [userIds]);
  await client.query(`DELETE FROM pet_views WHERE viewer_id = ANY($1::uuid[])`, [userIds]);
}

export async function purgeDemoRescues(
  client: PoolClient,
  { rescueIds }: DemoRescuesPurgedPayload
): Promise<void> {
  await client.query(`DELETE FROM ratings WHERE rescue_id = ANY($1::uuid[])`, [rescueIds]);
  await client.query(`DELETE FROM pets WHERE rescue_id = ANY($1::uuid[])`, [rescueIds]);
}
