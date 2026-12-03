import type { PoolClient } from 'pg';

import {
  PLAN_LIMIT_REACHED,
  PLAN_LIMITS,
  isWithinPlanLimit,
  resolveEffectivePlan,
} from '@adopt-dont-shop/lib.types';

import { HandlerError } from './handlers.js';

type PlanRow = { plan: string; plan_expires_at: Date | null };
type SeatCountRow = { staff_count: number; pending_count?: number };

// Refuses to take one more staff seat when the rescue's plan is full. Existing
// staff over the limit are left alone: only additions are blocked.
//
// The rescue row lock serialises additions per rescue, so two concurrent ones
// cannot both read a count that is one below the limit.
//
// `invitingEmail` is set when sending an invitation: pending invitations to
// other people then count as taken seats, so a rescue cannot send more
// invitations than it has seats for the invitees to land in. A re-invite of the
// same email refreshes its existing invitation and does not count twice.
export async function assertStaffSeatAvailable(
  client: PoolClient,
  rescueId: string,
  invitingEmail?: string
): Promise<void> {
  const planRes = await client.query<PlanRow>(
    `SELECT plan, plan_expires_at FROM rescue.rescues WHERE rescue_id = $1 FOR UPDATE`,
    [rescueId]
  );
  const plan = resolveEffectivePlan(
    planRes.rows[0]?.plan,
    planRes.rows[0]?.plan_expires_at,
    new Date()
  );
  const limit = PLAN_LIMITS[plan].maxStaffSeats;
  if (limit === null) {
    return;
  }

  const countRes =
    invitingEmail === undefined
      ? await client.query<SeatCountRow>(
          `SELECT count(*)::int AS staff_count
             FROM rescue.staff_members
            WHERE rescue_id = $1 AND deleted_at IS NULL`,
          [rescueId]
        )
      : await client.query<SeatCountRow>(
          `SELECT
             (SELECT count(*) FROM rescue.staff_members
               WHERE rescue_id = $1 AND deleted_at IS NULL)::int AS staff_count,
             (SELECT count(*) FROM rescue.invitations
               WHERE rescue_id = $1 AND used = false AND expiration > now()
                 AND lower(email) <> lower($2))::int AS pending_count`,
          [rescueId, invitingEmail]
        );
  const used = (countRes.rows[0]?.staff_count ?? 0) + (countRes.rows[0]?.pending_count ?? 0);
  if (!isWithinPlanLimit(limit, used)) {
    throw new HandlerError('FAILED_PRECONDITION', PLAN_LIMIT_REACHED.staff_seats);
  }
}
