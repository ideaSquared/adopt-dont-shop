// Waitlist invite expiry and safety net (#1918, part of #1760).
//
// The reject / withdraw / approve handlers invite the next waitlisted adopter the moment a slot
// opens. This job covers what they cannot:
//   1. an invite nobody took within its 48 hours is marked `expired`, and
//   2. a pet nobody can apply for any more (adopted, not available, deceased, archived) has its
//      waitlist closed: waiting entries and open invites are expired, and nobody is invited, and
//   3. every capped pet that still has free slots and waiting adopters gets them invited, which
//      passes an expired invite on to the next person and also catches a slot a handler missed
//      (for example when service.pets was unreachable at decline time).
// Both reuse the handlers' routine (inviteWaitingEntries), so the invite, its event and its
// audit record are identical however they were triggered. Cross-instance claimed via
// scheduled_job_runs in index.ts, like the staff nudge.

import { withTransaction } from '@adopt-dont-shop/events';

import type { HandlerDeps } from '../grpc/adapter.js';
import { readPetCapacity } from '../grpc/application-capacity.js';
import { waitlistActionTaken } from '../grpc/audit.js';
import type { PetsClient } from '../grpc/pets-client.js';
import { closeWaitlist, expireAudit, inviteWaitingEntries } from '../grpc/waitlist-invites.js';
import type { ServiceLogger } from '../logger.js';

export type WaitlistInviteResult = {
  expiredCount: number;
  invitedCount: number;
};

type ExpiredRow = { entry_id: string; pet_id: string; rescue_id: string };

async function expireStaleInvites(deps: HandlerDeps): Promise<number> {
  return withTransaction(deps, async ({ client, publish }) => {
    const { rows } = await client.query<ExpiredRow>(
      `UPDATE application_waitlist_entries SET status = 'expired'
        WHERE status = 'invited' AND invite_expires_at <= now()
        RETURNING entry_id, pet_id, rescue_id`
    );
    rows.forEach(row =>
      publish(waitlistActionTaken(row.entry_id, expireAudit(row.pet_id, row.rescue_id)))
    );
    return rows.length;
  });
}

export async function processWaitlistInvites(
  deps: HandlerDeps,
  petsClient: PetsClient,
  logger: ServiceLogger
): Promise<WaitlistInviteResult> {
  const expiredCount = await expireStaleInvites(deps);

  const { rows: pets } = await deps.pool.query<{ pet_id: string }>(
    `SELECT DISTINCT pet_id FROM application_waitlist_entries WHERE status = 'waiting'`
  );

  let invitedCount = 0;
  let closedCount = 0;
  for (const { pet_id: petId } of pets) {
    // The cap lives on service.pets, so it is read before the transaction (and the per-pet lock
    // inside it). One unreachable or deleted pet must not stop the rest of the run.
    const pet = await readPetCapacity(petsClient, petId).catch((err: unknown) => {
      logger.warn('waitlist invite skipped, pet cap lookup failed', { petId }, err);
      return undefined;
    });
    if (pet?.closed) {
      closedCount += await withTransaction(deps, ({ client, publish }) =>
        closeWaitlist(client, publish, petId)
      );
      continue;
    }
    const cap = pet?.maxOpenApplications ?? null;
    if (cap === null) {
      continue;
    }
    invitedCount += await withTransaction(deps, ({ client, publish }) =>
      inviteWaitingEntries(client, publish, petId, cap, cap)
    );
  }

  return { expiredCount: expiredCount + closedCount, invitedCount };
}
