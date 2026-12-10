// gRPC handlers for foster profiles and availability (#1923).
//
//   - GetMyFosterProfile / UpdateMyFosterProfile are self-scoped: any signed-in
//     user, no permission, and the row is always keyed by the caller's id.
//   - A profile is created only when staff approve a foster application (see
//     createFosterProfileOnApproval, called from decideRecruitmentApplication),
//     so only approved fosters have one. Update never inserts.
//   - ListFosterProfiles is a staff read gated in the handler with
//     `foster.read` scoped to the rescue.
//   - Matching v1 reads species, size, capacity above zero and the date window.
//     No medical or behaviour matching.
//   - `notes` is free text from the foster: it never goes into the audit payload.

import { requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { withTransaction } from '@adopt-dont-shop/events';
import { FOSTER_READ, PET_SIZES, PET_TYPES, type RescueId } from '@adopt-dont-shop/lib.types';
import {
  RescueV1,
  type FosterProfile,
  type GetMyFosterProfileRequest,
  type GetMyFosterProfileResponse,
  type ListFosterProfilesRequest,
  type ListFosterProfilesResponse,
  type UpdateMyFosterProfileRequest,
  type UpdateMyFosterProfileResponse,
} from '@adopt-dont-shop/proto';
import type { PoolClient } from 'pg';
import { z } from 'zod';

import { rescueActionTaken } from './audit.js';
import { HandlerError, type HandlerDeps } from './handlers.js';

const LIST_LIMIT = 200;
const MAX_CAPACITY = 100;
const MAX_NOTES_LENGTH = 500;

type FosterProfileStatus = 'available' | 'paused';

type FosterProfileRow = {
  rescue_id: string;
  user_id: string;
  status: FosterProfileStatus;
  capacity: number;
  species: string[];
  sizes: string[];
  // Selected with to_char so a `date` never goes through a JS Date (no time-zone shift).
  available_from: string | null;
  available_until: string | null;
  notes: string | null;
  contactable: boolean;
  created_at: Date;
  updated_at: Date;
};

const SELECT_COLUMNS = `rescue_id, user_id, status, capacity, species, sizes,
  to_char(available_from, 'YYYY-MM-DD') AS available_from,
  to_char(available_until, 'YYYY-MM-DD') AS available_until,
  notes, contactable, created_at, updated_at`;

const STATUS_TO_PROTO: Record<FosterProfileStatus, RescueV1.FosterProfileStatus> = {
  available: RescueV1.FosterProfileStatus.FOSTER_PROFILE_STATUS_AVAILABLE,
  paused: RescueV1.FosterProfileStatus.FOSTER_PROFILE_STATUS_PAUSED,
};

const statusFromProto = (status: RescueV1.FosterProfileStatus): FosterProfileStatus | null => {
  switch (status) {
    case RescueV1.FosterProfileStatus.FOSTER_PROFILE_STATUS_AVAILABLE:
      return 'available';
    case RescueV1.FosterProfileStatus.FOSTER_PROFILE_STATUS_PAUSED:
      return 'paused';
    default:
      return null;
  }
};

const rowToProto = (row: FosterProfileRow): FosterProfile => ({
  rescueId: row.rescue_id,
  userId: row.user_id,
  status: STATUS_TO_PROTO[row.status],
  capacity: row.capacity,
  species: row.species,
  sizes: row.sizes,
  availableFrom: row.available_from ?? undefined,
  availableUntil: row.available_until ?? undefined,
  notes: row.notes ?? undefined,
  contactable: row.contactable,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

export const requireId = (value: string, field: string): string => {
  if (!z.guid().safeParse(value).success) {
    throw new HandlerError('INVALID_ARGUMENT', `${field} must be a valid id`);
  }
  return value;
};

// A real calendar day written YYYY-MM-DD; '2026-02-30' is rejected.
export const requireDay = (value: string, field: string): string => {
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new HandlerError('INVALID_ARGUMENT', `${field} must be a date written YYYY-MM-DD`);
  }
  return value;
};

const optionalDay = (value: string | undefined, field: string): string | null =>
  value ? requireDay(value, field) : null;

const requireOneOf = (
  values: readonly string[],
  allowed: readonly string[],
  field: string
): string[] => {
  const unknown = values.filter(v => !allowed.includes(v));
  if (unknown.length > 0 || new Set(values).size !== values.length) {
    throw new HandlerError('INVALID_ARGUMENT', `${field} must be unique, known values`);
  }
  return [...values];
};

// --- GetMyFosterProfile ----------------------------------------------

export async function getMyFosterProfile(
  deps: HandlerDeps,
  principal: Principal,
  req: GetMyFosterProfileRequest
): Promise<GetMyFosterProfileResponse> {
  const rescueId = requireId(req.rescueId, 'rescue_id');
  const res = await deps.pool.query<FosterProfileRow>(
    `SELECT ${SELECT_COLUMNS} FROM rescue.foster_profiles
      WHERE rescue_id = $1 AND user_id = $2`,
    [rescueId, principal.userId]
  );
  const row = res.rows[0];
  if (!row) {
    throw new HandlerError('NOT_FOUND', 'no foster profile at this rescue');
  }
  return { profile: rowToProto(row) };
}

// --- UpdateMyFosterProfile -------------------------------------------

export async function updateMyFosterProfile(
  deps: HandlerDeps,
  principal: Principal,
  req: UpdateMyFosterProfileRequest
): Promise<UpdateMyFosterProfileResponse> {
  const rescueId = requireId(req.rescueId, 'rescue_id');
  const status = statusFromProto(req.status);
  if (!status) {
    throw new HandlerError('INVALID_ARGUMENT', 'status must be available or paused');
  }
  if (!Number.isInteger(req.capacity) || req.capacity < 0 || req.capacity > MAX_CAPACITY) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      `capacity must be a whole number from 0 to ${MAX_CAPACITY}`
    );
  }
  const species = requireOneOf(req.species, PET_TYPES, 'species');
  const sizes = requireOneOf(req.sizes, PET_SIZES, 'sizes');
  const availableFrom = optionalDay(req.availableFrom, 'available_from');
  const availableUntil = optionalDay(req.availableUntil, 'available_until');
  if (availableFrom && availableUntil && availableUntil < availableFrom) {
    throw new HandlerError('INVALID_ARGUMENT', 'available_until must not be before available_from');
  }
  const notes = req.notes?.trim() || null;
  if (notes && notes.length > MAX_NOTES_LENGTH) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      `notes must be at most ${MAX_NOTES_LENGTH} characters`
    );
  }

  const row = await withTransaction(deps, async ({ client, publish }) => {
    const updated = await client.query<FosterProfileRow>(
      `UPDATE rescue.foster_profiles
          SET status = $3, capacity = $4, species = $5, sizes = $6,
              available_from = $7, available_until = $8, notes = $9, contactable = $10,
              updated_at = now()
        WHERE rescue_id = $1 AND user_id = $2
        RETURNING ${SELECT_COLUMNS}`,
      [
        rescueId,
        principal.userId,
        status,
        req.capacity,
        species,
        sizes,
        availableFrom,
        availableUntil,
        notes,
        req.contactable,
      ]
    );
    const saved = updated.rows[0];
    if (!saved) {
      throw new HandlerError('NOT_FOUND', 'no foster profile at this rescue');
    }

    // aggregate_id is a uuid column; the profile is keyed by (rescue, user), so the
    // foster's id is the aggregate and the rescue rides in the details.
    publish(
      rescueActionTaken(saved.updated_at.toISOString(), {
        aggregateType: 'foster_profile',
        aggregateId: principal.userId,
        action: 'update',
        actorUserId: principal.userId,
        details: {
          rescueId,
          status,
          capacity: req.capacity,
          contactable: req.contactable,
        },
      })
    );
    return saved;
  });

  return { profile: rowToProto(row) };
}

// --- ListFosterProfiles ----------------------------------------------

export async function listFosterProfiles(
  deps: HandlerDeps,
  principal: Principal,
  req: ListFosterProfilesRequest
): Promise<ListFosterProfilesResponse> {
  const rescueId = requireId(req.rescueId, 'rescue_id');
  if (!requirePermission(principal, FOSTER_READ, { rescueId: rescueId as RescueId })) {
    throw new HandlerError('PERMISSION_DENIED', `'${FOSTER_READ}' required for this rescue`);
  }

  const params: unknown[] = [rescueId];
  const conditions = ['rescue_id = $1'];
  const add = (condition: (placeholder: string) => string, value: unknown): void => {
    params.push(value);
    conditions.push(condition(`$${params.length}`));
  };

  const status = statusFromProto(req.statusFilter);
  if (status) {
    add(p => `status = ${p}`, status);
  }
  if (req.speciesFilter) {
    const [species] = requireOneOf([req.speciesFilter], PET_TYPES, 'species_filter');
    add(p => `${p} = ANY(species)`, species);
  }
  if (req.sizeFilter) {
    const [size] = requireOneOf([req.sizeFilter], PET_SIZES, 'size_filter');
    add(p => `${p} = ANY(sizes)`, size);
  }
  if (req.withCapacity) {
    conditions.push('capacity > 0');
  }

  const windowStart = optionalDay(req.windowStart, 'window_start');
  const windowEnd = optionalDay(req.windowEnd, 'window_end');
  const from = windowStart ?? windowEnd;
  const until = windowEnd ?? windowStart;
  if (from && until) {
    if (until < from) {
      throw new HandlerError('INVALID_ARGUMENT', 'window_end must not be before window_start');
    }
    // Free for the whole window; an open-ended side of the profile counts as free.
    add(p => `(available_from IS NULL OR available_from <= ${p}::date)`, from);
    add(p => `(available_until IS NULL OR available_until >= ${p}::date)`, until);
  }

  params.push(LIST_LIMIT);
  const res = await deps.pool.query<FosterProfileRow>(
    `SELECT ${SELECT_COLUMNS} FROM rescue.foster_profiles
      WHERE ${conditions.join(' AND ')}
      ORDER BY created_at, user_id
      LIMIT $${params.length}`,
    params
  );
  return { profiles: res.rows.map(rowToProto) };
}

// --- Creation on approval --------------------------------------------

const speciesComfortSchema = z.array(z.enum(PET_TYPES));

// Called inside DecideRecruitmentApplication's transaction when a foster
// application is approved. The profile starts paused with zero capacity: the
// foster has not said they are available yet, so matching skips them until
// they set it. Species are seeded from what they said they are comfortable
// with. Returns true when a row was created (false if one already existed).
export async function createFosterProfileOnApproval(
  client: Pick<PoolClient, 'query'>,
  application: { rescueId: string; userId: string; answers: Record<string, unknown> }
): Promise<boolean> {
  const species = speciesComfortSchema.safeParse(application.answers.speciesComfort);
  const inserted = await client.query<{ user_id: string }>(
    `INSERT INTO rescue.foster_profiles (rescue_id, user_id, status, capacity, species)
     VALUES ($1, $2, 'paused', 0, $3)
     ON CONFLICT (rescue_id, user_id) DO NOTHING
     RETURNING user_id`,
    [application.rescueId, application.userId, species.success ? species.data : []]
  );
  return inserted.rows.length > 0;
}
