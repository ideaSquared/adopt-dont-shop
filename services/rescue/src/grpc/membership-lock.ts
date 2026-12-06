import type { PoolClient } from 'pg';

// Serialise every path that puts a user on a rescue (add staff, accept an
// invitation, create a rescue with an owner). The membership table has no
// unique constraint across rescues, so the lock is what stops two concurrent
// writers both passing their checks. Transaction-scoped: released on commit.
export async function lockUserMembership(client: PoolClient, userId: string): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [userId]);
}

// Serialise everything that changes who a rescue's admins are (promote, demote, remove), so
// the "a rescue keeps at least one admin" check cannot be passed by two concurrent writers.
// Transaction-scoped: released on commit.
export async function lockRescueAdmins(client: PoolClient, rescueId: string): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`rescue-admins:${rescueId}`]);
}
