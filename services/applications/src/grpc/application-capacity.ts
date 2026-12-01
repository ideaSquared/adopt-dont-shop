// Application cap + waitlist capacity rules, shared by StartDraft, SubmitDraft and the
// waitlist handlers (#1915, #1916). One place so every caller means the same thing by
// "paused":
//
//   a pet with a cap is paused when (open applications + open invites) >= cap.
//
// An open application is one in a status listed below (drafts never count). An open invite
// is a waitlist entry in status `invited` whose invite has not yet expired; its slot is
// reserved for that adopter, so it counts against everyone else but not against the
// invitee themselves.

import type { PoolClient } from 'pg';

import { HandlerError } from './adapter.js';
import type { Queryable } from './event-store.js';
import type { PetsClient } from './pets-client.js';
import { principalToMetadata } from './principal.js';
import { SYSTEM_PRINCIPAL } from './system-principal.js';

export const OPEN_APPLICATION_STATUSES = [
  'submitted',
  'under_review',
  'home_visit_scheduled',
  'home_visit_completed',
] as const;

export const MAX_ACTIVE_WAITLIST_ENTRIES = 10;

const PETS_GRPC_NOT_FOUND = 5;

export type PetCapacityInfo = { rescueId: string; maxOpenApplications: number | null };

export type SlotUsage = { openApplications: number; openInvites: number };

// The cap lives on the pet and is internal: service.pets strips it from adopter and anonymous
// reads, so it is read with the service's own identity, not the caller's.
export async function readPetCapacity(
  petsClient: PetsClient,
  petId: string
): Promise<PetCapacityInfo> {
  let res;
  try {
    res = await petsClient.getPet({ petId }, principalToMetadata(SYSTEM_PRINCIPAL));
  } catch (err) {
    const code = (err as { code?: number }).code;
    if (code === PETS_GRPC_NOT_FOUND) {
      throw new HandlerError('NOT_FOUND', `pet ${petId} not found`);
    }
    throw new HandlerError('INTERNAL', 'failed to read the pet application cap');
  }
  return {
    rescueId: res.pet?.rescueId ?? '',
    maxOpenApplications: res.pet?.maxOpenApplications ?? null,
  };
}

// Serialises everything that spends or reserves a slot for one pet (submit, join, and the
// invite flow) for the rest of the transaction. Take it before counting.
export async function lockPetCapacity(client: PoolClient, petId: string): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
    `application-capacity:${petId}`,
  ]);
}

// `exceptUserId`: the adopter whose own open invite should not count against them.
export async function countSlotUsage(
  db: Queryable,
  petId: string,
  exceptUserId?: string
): Promise<SlotUsage> {
  const { rows } = await db.query<{ open_applications: number; open_invites: number }>(
    `SELECT
       (SELECT count(*)::int FROM applications
         WHERE pet_id = $1 AND deleted_at IS NULL
           AND status IN (${OPEN_APPLICATION_STATUSES.map(s => `'${s}'`).join(', ')})) AS open_applications,
       (SELECT count(*)::int FROM application_waitlist_entries
         WHERE pet_id = $1 AND status = 'invited' AND invite_expires_at > now()
           AND ($2::uuid IS NULL OR user_id <> $2::uuid)) AS open_invites`,
    [petId, exceptUserId ?? null]
  );
  return {
    openApplications: rows[0]?.open_applications ?? 0,
    openInvites: rows[0]?.open_invites ?? 0,
  };
}

export const isAtCapacity = (cap: number | null, usage: SlotUsage): boolean =>
  cap !== null && usage.openApplications + usage.openInvites >= cap;

// Refuses (FAILED_PRECONDITION) when the pet has no free slot for this adopter.
export async function assertSlotAvailable(
  db: Queryable,
  petId: string,
  adopterId: string,
  cap: number | null
): Promise<void> {
  if (cap === null) {
    return;
  }
  const usage = await countSlotUsage(db, petId, adopterId);
  if (isAtCapacity(cap, usage)) {
    throw new HandlerError(
      'FAILED_PRECONDITION',
      'this pet is not accepting applications right now'
    );
  }
}
