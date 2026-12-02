// Inviting the next waitlisted adopter when a pet's application slot opens (#1918, part of #1760).
//
// One routine, two callers: the reject / withdraw / approve handlers (a slot just opened) and
// the waitlist job (an invite expired, or a missed hook left a slot free). An invite reserves
// the slot for 48 hours: the entry goes `waiting` -> `invited`, application-capacity.ts counts
// open invites against everyone else, and `applications.waitlistInvited` tells the adopter.
// Everything is staged inside the caller's transaction, so the event fires only on commit.

import type { PoolClient } from 'pg';

import type { ServiceLogger } from '../logger.js';

import { waitlistActionTaken, type WaitlistAudit } from './audit.js';
import { countSlotUsage, lockPetCapacity, readPetCapacity } from './application-capacity.js';
import type { PublishEnvelope } from './command-runner.js';
import type { PetsClient } from './pets-client.js';

export const WAITLIST_INVITE_HOLD_HOURS = 48;

type Publish = (evt: PublishEnvelope) => void;

type InvitedRow = {
  entry_id: string;
  rescue_id: string;
  user_id: string;
  invite_expires_at: Date;
  created_at: Date;
};

// What the decision handlers need to hand a freed slot to the next adopter.
export type SlotFreedDeps = { petsClient: PetsClient; logger: ServiceLogger };

// Invites up to `limit` of the oldest waiting entries, never more than the pet has free slots
// (cap - open applications - open invites). Takes the per-pet capacity lock first, so two
// concurrent decisions can neither invite the same entry nor over-invite. Returns the number
// invited.
export async function inviteWaitingEntries(
  client: PoolClient,
  publish: Publish,
  petId: string,
  cap: number,
  limit: number
): Promise<number> {
  await lockPetCapacity(client, petId);
  const usage = await countSlotUsage(client, petId);
  const toInvite = Math.min(cap - usage.openApplications - usage.openInvites, limit);
  if (toInvite <= 0) {
    return 0;
  }

  const { rows } = await client.query<InvitedRow>(
    `UPDATE application_waitlist_entries
        SET status = 'invited', invited_at = now(),
            invite_expires_at = now() + make_interval(hours => $3)
      WHERE entry_id IN (
              SELECT entry_id FROM application_waitlist_entries
               WHERE pet_id = $1 AND status = 'waiting'
               ORDER BY created_at, entry_id
               LIMIT $2)
      RETURNING entry_id, rescue_id, user_id, invite_expires_at, created_at`,
    [petId, toInvite, WAITLIST_INVITE_HOLD_HOURS]
  );

  [...rows]
    .sort((a, b) => a.created_at.getTime() - b.created_at.getTime())
    .forEach(row => {
      const inviteExpiresAt = row.invite_expires_at.toISOString();
      publish({
        type: 'applications.waitlistInvited',
        id: `applications.waitlistInvited.${row.entry_id}`,
        payload: {
          entryId: row.entry_id,
          petId,
          rescueId: row.rescue_id,
          userId: row.user_id,
          inviteExpiresAt,
        },
      });
      publish(
        waitlistActionTaken(row.entry_id, {
          action: 'invite',
          details: { petId, rescueId: row.rescue_id, status: 'invited', inviteExpiresAt },
        })
      );
    });
  return rows.length;
}

export const expireAudit = (petId: string, rescueId: string): WaitlistAudit => ({
  action: 'expire',
  details: { petId, rescueId, status: 'expired' },
});

// Ends the waitlist of a pet nobody can apply for any more (adopted, not available, deceased or
// archived): every waiting entry and open invite is expired, so no adopter is invited to a pet
// they cannot see. Returns the number of entries expired.
export async function closeWaitlist(
  client: PoolClient,
  publish: Publish,
  petId: string
): Promise<number> {
  const { rows } = await client.query<{ entry_id: string; rescue_id: string }>(
    `UPDATE application_waitlist_entries SET status = 'expired'
      WHERE pet_id = $1 AND status IN ('waiting', 'invited')
      RETURNING entry_id, rescue_id`,
    [petId]
  );
  rows.forEach(row =>
    publish(waitlistActionTaken(row.entry_id, expireAudit(petId, row.rescue_id)))
  );
  return rows.length;
}

// The decision handlers' hook (reject, withdraw, approve): a slot may just have opened, so hand
// it to the oldest waiting adopter. Runs inside the decision's transaction.
//
// The pet's cap is read from service.pets, a network call, so it happens before the capacity
// lock is taken (as in SubmitDraft), and only when somebody is actually waiting. A failed
// lookup must never block the decision: it is logged and the waitlist job picks the slot up.
export async function inviteOnSlotFreed(
  deps: SlotFreedDeps,
  client: PoolClient,
  publish: Publish,
  petId: string
): Promise<void> {
  const { rows: waiting } = await client.query<{ one: number }>(
    `SELECT 1 AS one FROM application_waitlist_entries
      WHERE pet_id = $1 AND status = 'waiting' LIMIT 1`,
    [petId]
  );
  if (waiting.length === 0) {
    return;
  }

  const pet = await readPetCapacity(deps.petsClient, petId).catch((err: unknown) => {
    deps.logger.warn('waitlist invite skipped, pet cap lookup failed', { petId }, err);
    return undefined;
  });
  if (pet === undefined) {
    return;
  }
  if (pet.closed) {
    await closeWaitlist(client, publish, petId);
    return;
  }
  if (pet.maxOpenApplications === null) {
    return;
  }

  await inviteWaitingEntries(client, publish, petId, pet.maxOpenApplications, 1);
}
