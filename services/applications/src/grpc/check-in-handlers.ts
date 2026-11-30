// gRPC handlers + helpers — post-adoption check-in schedule (#1906).
//
// Per-rescue settings (off by default) decide whether MarkAdopted creates
// due check-in rows. This step only stores settings and due rows: nothing
// is sent and there is no adopter-facing surface yet.
//
//   GetCheckInSettings / UpdateCheckInSettings  rescues.update scoped to the
//                                               target rescue.
//   createCheckInsForAdoption                   called by markAdopted inside
//                                               its transaction.

import { randomUUID } from 'node:crypto';

import { requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { withTransaction } from '@adopt-dont-shop/events';
import { RESCUE_SETTINGS_UPDATE, type RescueId } from '@adopt-dont-shop/lib.types';
import type {
  CheckInSettings,
  GetCheckInSettingsRequest,
  GetCheckInSettingsResponse,
  UpdateCheckInSettingsRequest,
  UpdateCheckInSettingsResponse,
} from '@adopt-dont-shop/proto';
import type { PoolClient } from 'pg';

import { HandlerError, type HandlerDeps } from './adapter.js';
import { checkInSettingsUpdated } from './audit.js';

export const DEFAULT_CHECK_IN_OFFSETS_DAYS: readonly number[] = [3, 21, 90];
export const MIN_CHECK_IN_OFFSET_DAYS = 1;
export const MAX_CHECK_IN_OFFSET_DAYS = 365;
export const MAX_CHECK_IN_OFFSETS = 5;

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type SettingsRow = {
  enabled: boolean;
  offsets_days: number[];
};

// Offsets must be integers within bounds, unique and ascending, and there
// are at most MAX_CHECK_IN_OFFSETS of them. Empty input is the caller's
// concern (it means "keep stored or default"), not an error.
export function validateOffsets(offsets: readonly number[]): readonly number[] {
  if (offsets.length > MAX_CHECK_IN_OFFSETS) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      `offsets_days allows at most ${MAX_CHECK_IN_OFFSETS} entries`
    );
  }
  const outOfRange = offsets.some(
    d => !Number.isInteger(d) || d < MIN_CHECK_IN_OFFSET_DAYS || d > MAX_CHECK_IN_OFFSET_DAYS
  );
  if (outOfRange) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      `offsets_days entries must be whole days from ${MIN_CHECK_IN_OFFSET_DAYS} to ${MAX_CHECK_IN_OFFSET_DAYS}`
    );
  }
  const strictlyAscending = offsets.every((d, i) => i === 0 || d > offsets[i - 1]);
  if (!strictlyAscending) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      'offsets_days must be unique and in ascending order'
    );
  }
  return offsets;
}

function requireSettingsPermission(principal: Principal, rescueId: string): void {
  if (!requirePermission(principal, RESCUE_SETTINGS_UPDATE, { rescueId: rescueId as RescueId })) {
    throw new HandlerError('PERMISSION_DENIED', `'${RESCUE_SETTINGS_UPDATE}' required`);
  }
}

function requireRescueId(rescueId: string): string {
  if (!UUID_PATTERN.test(rescueId)) {
    throw new HandlerError('INVALID_ARGUMENT', 'rescue_id must be a UUID');
  }
  return rescueId;
}

function toProto(rescueId: string, row: SettingsRow | undefined): CheckInSettings {
  return {
    rescueId,
    enabled: row?.enabled ?? false,
    offsetsDays: [...(row?.offsets_days ?? DEFAULT_CHECK_IN_OFFSETS_DAYS)],
  };
}

async function fetchSettings(
  db: Pick<PoolClient, 'query'>,
  rescueId: string
): Promise<SettingsRow | undefined> {
  const { rows } = await db.query<SettingsRow>(
    `SELECT enabled, offsets_days FROM adoption_check_in_settings WHERE rescue_id = $1`,
    [rescueId]
  );
  return rows[0];
}

export async function getCheckInSettings(
  deps: HandlerDeps,
  principal: Principal,
  req: GetCheckInSettingsRequest
): Promise<GetCheckInSettingsResponse> {
  requireSettingsPermission(principal, req.rescueId);
  const rescueId = requireRescueId(req.rescueId);

  return { settings: toProto(rescueId, await fetchSettings(deps.pool, rescueId)) };
}

export async function updateCheckInSettings(
  deps: HandlerDeps,
  principal: Principal,
  req: UpdateCheckInSettingsRequest
): Promise<UpdateCheckInSettingsResponse> {
  requireSettingsPermission(principal, req.rescueId);
  const rescueId = requireRescueId(req.rescueId);
  const requested = validateOffsets(req.offsetsDays);

  return withTransaction(deps, async ({ client, publish }) => {
    const stored = await fetchSettings(client, rescueId);
    const offsetsDays =
      requested.length > 0 ? requested : (stored?.offsets_days ?? DEFAULT_CHECK_IN_OFFSETS_DAYS);

    await client.query(
      `INSERT INTO adoption_check_in_settings (rescue_id, enabled, offsets_days, updated_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (rescue_id)
       DO UPDATE SET enabled = $2, offsets_days = $3, updated_at = now()`,
      [rescueId, req.enabled, offsetsDays]
    );

    publish(
      checkInSettingsUpdated(rescueId, randomUUID(), {
        actorUserId: principal.userId,
        details: {
          rescueId,
          enabled: req.enabled,
          offsetsDays,
          previousEnabled: stored?.enabled ?? false,
          previousOffsetsDays: stored?.offsets_days ?? DEFAULT_CHECK_IN_OFFSETS_DAYS,
        },
      })
    );

    return {
      settings: toProto(rescueId, { enabled: req.enabled, offsets_days: [...offsetsDays] }),
    };
  });
}

export type AdoptionForCheckIns = {
  applicationId: string;
  adopterId: string;
  rescueId: string;
  petId: string;
  // ISO timestamp the adoption was recorded; the check-in clock starts here.
  adoptedAt: string;
};

// Creates one due row per configured offset. Runs on the MarkAdopted
// transaction's client so the rows commit or roll back with the adoption.
// A rescue with no settings row, or check-ins off, gets no rows. Re-running
// for the same application is a no-op (unique application_id + offset_days).
export async function createCheckInsForAdoption(
  client: Pick<PoolClient, 'query'>,
  adoption: AdoptionForCheckIns
): Promise<number> {
  const settings = await fetchSettings(client, adoption.rescueId);
  if (settings === undefined || !settings.enabled) {
    return 0;
  }

  const adoptedAtMs = new Date(adoption.adoptedAt).getTime();
  const offsets = settings.offsets_days;
  const result = await client.query(
    `INSERT INTO adoption_check_ins
       (check_in_id, application_id, adopter_id, rescue_id, pet_id, offset_days, due_at)
     SELECT gen_random_uuid(), $1, $2, $3, $4, o.offset_days, o.due_at
       FROM unnest($5::int[], $6::timestamptz[]) AS o(offset_days, due_at)
     ON CONFLICT (application_id, offset_days) DO NOTHING`,
    [
      adoption.applicationId,
      adoption.adopterId,
      adoption.rescueId,
      adoption.petId,
      offsets,
      offsets.map(d => new Date(adoptedAtMs + d * MS_PER_DAY).toISOString()),
    ]
  );
  return result.rowCount ?? 0;
}
