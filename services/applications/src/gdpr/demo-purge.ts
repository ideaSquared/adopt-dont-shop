// The applications slice of the staging demo purge
// (packages/events/src/demo-purge.ts). Applications made by a purged user, or
// to a purged rescue, go with their check-ins, home visits, references, notes
// and status history (cascade), plus their documents and event-store rows,
// which have no foreign key. A purged rescue's agreement and check-in
// settings go too. Its agreement templates stay: their versions are
// append-only with no escape hatch, because a signed agreement must never
// change.

import type { PoolClient } from 'pg';

import type { DemoRescuesPurgedPayload, DemoUsersPurgedPayload } from '@adopt-dont-shop/events';

const deleteApplicationsWhere = async (
  client: PoolClient,
  where: string,
  ids: readonly string[]
): Promise<void> => {
  const { rows } = await client.query<{ application_id: string }>(
    `DELETE FROM applications WHERE ${where} RETURNING application_id`,
    [ids]
  );
  const applicationIds = rows.map(r => r.application_id);
  await client.query(`DELETE FROM application_documents WHERE application_id = ANY($1::uuid[])`, [
    applicationIds,
  ]);
  // application_events is append-only; this GUC is the per-transaction escape
  // hatch (migration 001), as GDPR erasure uses it.
  await client.query(`SET LOCAL applications.allow_event_mutation = 'on'`);
  await client.query(`DELETE FROM application_events WHERE aggregate_id = ANY($1::uuid[])`, [
    applicationIds,
  ]);
};

export async function purgeDemoUsers(
  client: PoolClient,
  { userIds }: DemoUsersPurgedPayload
): Promise<void> {
  await deleteApplicationsWhere(client, 'user_id = ANY($1::uuid[])', userIds);
  for (const table of [
    'application_drafts',
    'application_defaults',
    'application_preferences',
    'application_waitlist_entries',
  ]) {
    await client.query(`DELETE FROM ${table} WHERE user_id = ANY($1::uuid[])`, [userIds]);
  }
}

export async function purgeDemoRescues(
  client: PoolClient,
  { rescueIds }: DemoRescuesPurgedPayload
): Promise<void> {
  await deleteApplicationsWhere(client, 'rescue_id = ANY($1::uuid[])', rescueIds);
  for (const table of [
    'adoption_check_in_settings',
    'rescue_agreement_settings',
    'adoption_check_ins',
    'application_waitlist_entries',
  ]) {
    await client.query(`DELETE FROM ${table} WHERE rescue_id = ANY($1::uuid[])`, [rescueIds]);
  }
}
