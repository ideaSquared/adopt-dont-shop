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

import { status, type Metadata } from '@grpc/grpc-js';
import type { PoolClient } from 'pg';

import { PetsV1 } from '@adopt-dont-shop/proto';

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

const isNotFound = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && 'code' in err && err.code === status.NOT_FOUND;

const petReadError = (err: unknown, internalMessage: string): HandlerError =>
  isNotFound(err)
    ? new HandlerError('NOT_FOUND', 'pet not found')
    : new HandlerError('INTERNAL', internalMessage);

// A pet in one of these statuses, or archived, is gone from public view (service.pets hides it),
// so nobody can apply for it and its waitlist is over.
const CLOSED_PET_STATUSES: ReadonlySet<PetsV1.PetStatus> = new Set([
  PetsV1.PetStatus.PET_STATUS_ADOPTED,
  PetsV1.PetStatus.PET_STATUS_NOT_AVAILABLE,
  PetsV1.PetStatus.PET_STATUS_DECEASED,
]);

export type PetCapacityInfo = {
  rescueId: string;
  maxOpenApplications: number | null;
  closed: boolean;
};

export type SlotUsage = { openApplications: number; openInvites: number };

// Confirms the pet is visible to the caller, using the caller's own identity (an empty
// Metadata for an anonymous caller). service.pets hides archived and hidden pets from the
// public, and reading the cap with the system principal would bypass that, so every
// adopter-facing entry point checks this first. NOT_FOUND when the pet is not visible.
export async function assertPetVisible(
  petsClient: PetsClient,
  metadata: Metadata,
  petId: string
): Promise<void> {
  await petsClient.getPet({ petId }, metadata).catch((err: unknown) => {
    throw petReadError(err, 'failed to read the pet');
  });
}

// The cap lives on the pet and is internal: service.pets strips it from adopter and anonymous
// reads, so it is read with the service's own identity, not the caller's.
export async function readPetCapacity(
  petsClient: PetsClient,
  petId: string
): Promise<PetCapacityInfo> {
  const res = await petsClient
    .getPet({ petId }, principalToMetadata(SYSTEM_PRINCIPAL))
    .catch((err: unknown) => {
      throw petReadError(err, 'failed to read the pet application cap');
    });
  return {
    rescueId: res.pet?.rescueId ?? '',
    maxOpenApplications: res.pet?.maxOpenApplications ?? null,
    closed:
      res.pet?.archived === true ||
      CLOSED_PET_STATUSES.has(res.pet?.status ?? PetsV1.PetStatus.PET_STATUS_UNSPECIFIED),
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

export type QueueState = { hasWaiting: boolean; holdsInvite: boolean };

// Whether anyone is waiting for the pet (not yet invited), and whether `userId` holds an open
// invite. `userId` is null for an anonymous reader, who holds nothing.
export async function readQueueState(
  db: Queryable,
  petId: string,
  userId: string | null
): Promise<QueueState> {
  const { rows } = await db.query<{ has_waiting: boolean; holds_invite: boolean }>(
    `SELECT
       EXISTS (SELECT 1 FROM application_waitlist_entries
                WHERE pet_id = $1 AND status = 'waiting') AS has_waiting,
       EXISTS (SELECT 1 FROM application_waitlist_entries
                WHERE pet_id = $1 AND status = 'invited' AND invite_expires_at > now()
                  AND $2::uuid IS NOT NULL AND user_id = $2::uuid) AS holds_invite`,
    [petId, userId]
  );
  return {
    hasWaiting: rows[0]?.has_waiting ?? false,
    holdsInvite: rows[0]?.holds_invite ?? false,
  };
}

export const isAtCapacity = (cap: number | null, usage: SlotUsage): boolean =>
  cap !== null && usage.openApplications + usage.openInvites >= cap;

// The public meaning of "paused": no free slot, or a free slot that the queue is entitled to
// (first come, first served). Only meaningful for a capped pet.
export async function isPetPaused(db: Queryable, petId: string, cap: number): Promise<boolean> {
  if (isAtCapacity(cap, await countSlotUsage(db, petId))) {
    return true;
  }
  return (await readQueueState(db, petId, null)).hasWaiting;
}

// Refuses (FAILED_PRECONDITION) when the pet has no free slot for this adopter, or when it has
// one but somebody is waiting and this adopter holds no open invite: the queue goes first.
export async function assertSlotAvailable(
  db: Queryable,
  petId: string,
  adopterId: string,
  cap: number | null
): Promise<void> {
  if (cap === null) {
    return;
  }
  const refuse = () =>
    new HandlerError('FAILED_PRECONDITION', 'this pet is not accepting applications right now');
  if (isAtCapacity(cap, await countSlotUsage(db, petId, adopterId))) {
    throw refuse();
  }
  const queue = await readQueueState(db, petId, adopterId);
  if (queue.hasWaiting && !queue.holdsInvite) {
    throw refuse();
  }
}
