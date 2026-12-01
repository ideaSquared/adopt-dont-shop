// gRPC handlers — application cap waitlist (#1916, part of #1760).
//
// A pet with a cap (pets.max_open_applications) stops accepting applications once that many
// are open. Adopters can then queue here, first come first served, up to 10 active
// (waiting or invited) entries per pet. Plain table + raw SQL, not event-sourced.
//
// Inviting the next adopter when a slot opens, expiring invites, and the notification are
// #1918 (waitlist-invites.ts); this file creates, leaves and reads entries, and leaving while
// holding an invite hands the slot on. Capacity maths is shared with StartDraft / SubmitDraft
// in application-capacity.ts.

import { randomUUID } from 'node:crypto';

import { Metadata } from '@grpc/grpc-js';

import { requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { withTransaction } from '@adopt-dont-shop/events';
import {
  APPLICATIONS_CREATE,
  APPLICATIONS_UPDATE,
  APPLICATIONS_VIEW,
  type RescueId,
} from '@adopt-dont-shop/lib.types';
import { ApplicationsV1 } from '@adopt-dont-shop/proto';

import { HandlerError, type HandlerDeps } from './adapter.js';
import {
  assertPetVisible,
  countSlotUsage,
  isAtCapacity,
  isPetPaused,
  lockPetCapacity,
  MAX_ACTIVE_WAITLIST_ENTRIES,
  OPEN_APPLICATION_STATUSES,
  readPetCapacity,
} from './application-capacity.js';
import { waitlistActionTaken } from './audit.js';
import type { Queryable } from './event-store.js';
import type { PetsClient } from './pets-client.js';
import { principalToMetadata } from './principal.js';
import { inviteOnSlotFreed } from './waitlist-invites.js';
import type { ServiceLogger } from '../logger.js';

const { WaitlistEntryStatus } = ApplicationsV1;

type EntryRow = {
  entry_id: string;
  pet_id: string;
  rescue_id: string;
  user_id: string;
  status: string;
  created_at: Date;
  invited_at: Date | null;
  invite_expires_at: Date | null;
  position: number;
};

const STATUS_TO_PROTO: Record<string, ApplicationsV1.WaitlistEntryStatus> = {
  waiting: WaitlistEntryStatus.WAITLIST_ENTRY_STATUS_WAITING,
  invited: WaitlistEntryStatus.WAITLIST_ENTRY_STATUS_INVITED,
  converted: WaitlistEntryStatus.WAITLIST_ENTRY_STATUS_CONVERTED,
  left: WaitlistEntryStatus.WAITLIST_ENTRY_STATUS_LEFT,
  expired: WaitlistEntryStatus.WAITLIST_ENTRY_STATUS_EXPIRED,
};

const rowToEntry = (row: EntryRow): ApplicationsV1.WaitlistEntry => ({
  entryId: row.entry_id,
  petId: row.pet_id,
  rescueId: row.rescue_id,
  userId: row.user_id,
  status: STATUS_TO_PROTO[row.status] ?? WaitlistEntryStatus.WAITLIST_ENTRY_STATUS_UNSPECIFIED,
  createdAt: row.created_at.toISOString(),
  ...(row.invited_at !== null ? { invitedAt: row.invited_at.toISOString() } : {}),
  ...(row.invite_expires_at !== null
    ? { inviteExpiresAt: row.invite_expires_at.toISOString() }
    : {}),
});

// Active (waiting or invited) entries for a pet in queue order, each with its 1-based position.
const ACTIVE_ENTRIES_SQL = `
  SELECT e.*, (row_number() OVER (ORDER BY e.created_at, e.entry_id))::int AS position
    FROM application_waitlist_entries e
   WHERE e.pet_id = $1 AND e.status IN ('waiting', 'invited')`;

async function findActiveEntry(
  db: Queryable,
  petId: string,
  userId: string
): Promise<EntryRow | undefined> {
  const { rows } = await db.query<EntryRow>(
    `SELECT * FROM (${ACTIVE_ENTRIES_SQL}) active WHERE user_id = $2`,
    [petId, userId]
  );
  return rows[0];
}

const requirePetId = (petId: string): void => {
  if (petId === '') {
    throw new HandlerError('INVALID_ARGUMENT', 'pet_id is required');
  }
};

export type WaitlistHandlers = {
  joinWaitlist: (
    deps: HandlerDeps,
    principal: Principal,
    req: ApplicationsV1.JoinWaitlistRequest
  ) => Promise<ApplicationsV1.JoinWaitlistResponse>;
  leaveWaitlist: (
    deps: HandlerDeps,
    principal: Principal,
    req: ApplicationsV1.LeaveWaitlistRequest
  ) => Promise<ApplicationsV1.LeaveWaitlistResponse>;
  getMyWaitlistPosition: (
    deps: HandlerDeps,
    principal: Principal,
    req: ApplicationsV1.GetMyWaitlistPositionRequest
  ) => Promise<ApplicationsV1.GetMyWaitlistPositionResponse>;
  listWaitlist: (
    deps: HandlerDeps,
    principal: Principal,
    req: ApplicationsV1.ListWaitlistRequest
  ) => Promise<ApplicationsV1.ListWaitlistResponse>;
  getPetApplicationCapacity: (
    deps: HandlerDeps,
    principal: Principal | null,
    req: ApplicationsV1.GetPetApplicationCapacityRequest
  ) => Promise<ApplicationsV1.GetPetApplicationCapacityResponse>;
};

// A factory closing over the PetsClient (the cap and the owning rescue live on the pet), like
// makeStartDraft, and the logger the invite routine needs.
export function makeWaitlistHandlers(
  petsClient: PetsClient,
  logger: ServiceLogger
): WaitlistHandlers {
  const joinWaitlist: WaitlistHandlers['joinWaitlist'] = async (deps, principal, req) => {
    if (!requirePermission(principal, APPLICATIONS_CREATE, { userId: principal.userId })) {
      throw new HandlerError('PERMISSION_DENIED', `'${APPLICATIONS_CREATE}' required`);
    }
    requirePetId(req.petId);

    // NOT_FOUND for a pet this adopter cannot see (archived, hidden); the cap itself is then
    // read with the service identity, which sees everything. StartDraft has no status check
    // beyond this visibility, so none is added here either.
    await assertPetVisible(petsClient, principalToMetadata(principal), req.petId);
    const pet = await readPetCapacity(petsClient, req.petId);

    return withTransaction(deps, async ({ client, publish }) => {
      // Same lock SubmitDraft takes, so joining cannot interleave with a slot being taken.
      await lockPetCapacity(client, req.petId);

      const existing = await findActiveEntry(client, req.petId, principal.userId);
      if (existing !== undefined) {
        return { entry: rowToEntry(existing), position: existing.position };
      }

      if (pet.maxOpenApplications === null) {
        throw new HandlerError('FAILED_PRECONDITION', 'this pet is not at its application cap');
      }
      if (!(await isPetPaused(client, req.petId, pet.maxOpenApplications))) {
        throw new HandlerError('FAILED_PRECONDITION', 'this pet is not at its application cap');
      }

      const { rows: open } = await client.query<{ one: number }>(
        `SELECT 1 AS one FROM applications
          WHERE pet_id = $1 AND user_id = $2 AND deleted_at IS NULL
            AND status IN (${OPEN_APPLICATION_STATUSES.map(s => `'${s}'`).join(', ')})
          LIMIT 1`,
        [req.petId, principal.userId]
      );
      if (open.length > 0) {
        throw new HandlerError('FAILED_PRECONDITION', 'you already have an open application');
      }

      const { rows: active } = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM application_waitlist_entries
          WHERE pet_id = $1 AND status IN ('waiting', 'invited')`,
        [req.petId]
      );
      if ((active[0]?.count ?? 0) >= MAX_ACTIVE_WAITLIST_ENTRIES) {
        throw new HandlerError('FAILED_PRECONDITION', 'the waitlist is full');
      }

      const entryId = randomUUID();
      await client.query(
        `INSERT INTO application_waitlist_entries (entry_id, pet_id, rescue_id, user_id)
         VALUES ($1, $2, $3, $4)`,
        [entryId, req.petId, pet.rescueId, principal.userId]
      );
      publish(
        waitlistActionTaken(entryId, {
          action: 'create',
          actorUserId: principal.userId,
          details: { petId: req.petId, rescueId: pet.rescueId, status: 'waiting' },
        })
      );

      const created = await findActiveEntry(client, req.petId, principal.userId);
      if (created === undefined) {
        throw new HandlerError('INTERNAL', 'waitlist entry missing after insert');
      }
      return { entry: rowToEntry(created), position: created.position };
    });
  };

  const leaveWaitlist: WaitlistHandlers['leaveWaitlist'] = async (deps, principal, req) => {
    if (!requirePermission(principal, APPLICATIONS_UPDATE, { userId: principal.userId })) {
      throw new HandlerError('PERMISSION_DENIED', `'${APPLICATIONS_UPDATE}' required`);
    }
    requirePetId(req.petId);

    await withTransaction(deps, async ({ client, publish }) => {
      const { rows } = await client.query<{
        entry_id: string;
        rescue_id: string;
        previous_status: string;
      }>(
        `UPDATE application_waitlist_entries e SET status = 'left'
           FROM (SELECT entry_id, status AS previous_status
                   FROM application_waitlist_entries
                  WHERE pet_id = $1 AND user_id = $2 AND status IN ('waiting', 'invited')
                    FOR UPDATE) prev
          WHERE e.entry_id = prev.entry_id
          RETURNING e.entry_id, e.rescue_id, prev.previous_status`,
        [req.petId, principal.userId]
      );
      // Idempotent: leaving when not on the list changes nothing and audits nothing.
      const left = rows[0];
      if (left === undefined) {
        return;
      }
      publish(
        waitlistActionTaken(left.entry_id, {
          action: 'update',
          actorUserId: principal.userId,
          details: { petId: req.petId, rescueId: left.rescue_id, status: 'left' },
        })
      );
      // An invite holds a slot, so giving it up frees one: hand it to the next in line now
      // rather than waiting for the job. Leaving while merely waiting frees nothing.
      if (left.previous_status === 'invited') {
        await inviteOnSlotFreed({ petsClient, logger }, client, publish, req.petId);
      }
    });

    return {};
  };

  const getMyWaitlistPosition: WaitlistHandlers['getMyWaitlistPosition'] = async (
    deps,
    principal,
    req
  ) => {
    if (!requirePermission(principal, APPLICATIONS_VIEW, { userId: principal.userId })) {
      throw new HandlerError('PERMISSION_DENIED', `'${APPLICATIONS_VIEW}' required`);
    }
    requirePetId(req.petId);

    const row = await findActiveEntry(deps.pool, req.petId, principal.userId);
    return row === undefined ? { position: 0 } : { entry: rowToEntry(row), position: row.position };
  };

  const listWaitlist: WaitlistHandlers['listWaitlist'] = async (deps, principal, req) => {
    requirePetId(req.petId);
    const pet = await readPetCapacity(petsClient, req.petId);
    // RescueId is a branded string; the pet's rescue id arrives as a plain proto string.
    if (!requirePermission(principal, APPLICATIONS_VIEW, { rescueId: pet.rescueId as RescueId })) {
      throw new HandlerError('PERMISSION_DENIED', `'${APPLICATIONS_VIEW}' required`);
    }

    const [{ rows }, usage] = await Promise.all([
      deps.pool.query<EntryRow>(`${ACTIVE_ENTRIES_SQL} ORDER BY position`, [req.petId]),
      countSlotUsage(deps.pool, req.petId),
    ]);
    return {
      entries: rows.map(rowToEntry),
      openApplicationCount: usage.openApplications,
      ...(pet.maxOpenApplications !== null ? { maxOpenApplications: pet.maxOpenApplications } : {}),
    };
  };

  // Public: no principal needed, and only the boolean leaves the service.
  const getPetApplicationCapacity: WaitlistHandlers['getPetApplicationCapacity'] = async (
    deps,
    principal,
    req
  ) => {
    requirePetId(req.petId);
    // The public sees only pets the public can see; an anonymous caller carries no identity.
    await assertPetVisible(
      petsClient,
      principal === null ? new Metadata() : principalToMetadata(principal),
      req.petId
    );
    const pet = await readPetCapacity(petsClient, req.petId);
    if (pet.maxOpenApplications === null) {
      return { applicationsPaused: false };
    }
    return {
      applicationsPaused: await isPetPaused(deps.pool, req.petId, pet.maxOpenApplications),
    };
  };

  return {
    joinWaitlist,
    leaveWaitlist,
    getMyWaitlistPosition,
    listWaitlist,
    getPetApplicationCapacity,
  };
}
