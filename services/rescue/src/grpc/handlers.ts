// gRPC handler implementations for RescueService.{Create, Get, List,
// Update, Verify, InviteStaff}. Plain async functions over
// (deps, principal, request); the adapter (Phase 4.3c) wraps them in
// `(call, callback)` and maps HandlerError → grpc.status. Same
// pure-handler-plus-thin-adapter shape as service.pets / service.auth.
//
// Discipline:
//   - State-changing handlers run their DB write + NATS event inside
//     @adopt-dont-shop/events.withTransaction so events only fire after
//     commit (publish-after-commit).
//   - Verify is the status-machine command: it validates the transition
//     against the pure status-machine + denormalises verified_at /
//     verification_source / failure_reason in ONE transaction and
//     publishes rescue.verified (or rescue.rejected, etc.) after commit.
//   - InviteStaff mints a high-entropy token, persists the row, and
//     publishes rescue.staffInvited. The token is returned ONCE and
//     never read back through Get/List (the monolith contract). The same
//     raw token also rides the internal event so service.notifications can
//     email the invitee their accept link (same precedent as
//     auth.passwordResetRequested).
//   - Permission gating uses @adopt-dont-shop/authz.requirePermission
//     scoped to the rescue (rescue staff can only mutate their own
//     rescue; super_admin bypasses).

import { createHash, randomBytes, randomUUID } from 'node:crypto';

import {
  fieldMask,
  fieldWriteGuard,
  hasPermission,
  requirePermission,
  resolveFieldAccessMap,
  type FieldAccessMap,
  type Principal,
} from '@adopt-dont-shop/authz';
import { withTransaction, type WithTransactionDeps } from '@adopt-dont-shop/events';
import {
  ADMIN_SECURITY_MANAGE,
  RESCUE_SETTINGS_UPDATE as RESCUES_UPDATE,
  RESCUE_SETTINGS_VIEW as RESCUES_READ,
  STAFF_CREATE,
  type Permission,
  type PlanCatalogueEntry,
  type RescueId,
} from '@adopt-dont-shop/lib.types';
import {
  RescueV1,
  type CountRescuesRequest,
  type CountRescuesResponse,
  type CreateRescueRequest,
  type CreateRescueResponse,
  type DeleteRescueRequest,
  type DeleteRescueResponse,
  type GetRescueNamesRequest,
  type GetRescueNamesResponse,
  type GetRescueRequest,
  type GetRescueResponse,
  type GetRescueLocationsRequest,
  type GetRescueLocationsResponse,
  type GetRescueStatisticsRequest,
  type GetRescueStatisticsResponse,
  type InviteStaffRequest,
  type InviteStaffResponse,
  type Invitation,
  type ListRescuesRequest,
  type ListRescuesResponse,
  type RegisterRescueRequest,
  type RegisterRescueResponse,
  type Rescue,
  type SendRescueEmailRequest,
  type SendRescueEmailResponse,
  type ClearRescuePlanOverrideRequest,
  type ClearRescuePlanOverrideResponse,
  type UpdateRescuePlanRequest,
  type UpdateRescuePlanResponse,
  type UpdateRescueRequest,
  type UpdateRescueResponse,
  type VerifyRescueRequest,
  type VerifyRescueResponse,
} from '@adopt-dont-shop/proto';

import {
  statusFromDb,
  statusToDb,
  verificationSourceFromDb,
  verificationSourceToDb,
  type RescueStatusDb,
  type RescueVerificationSourceDb,
} from './enum-map.js';
import { rescueActionTaken } from './audit.js';
import { planExpiry } from './billing-plan.js';
import { DONATION_URL_MAX_LENGTH, isValidDonationUrl } from './donation-url.js';
import { lockUserMembership } from './membership-lock.js';
import { assertStaffSeatAvailable } from './plan-limit.js';
import { staffRoleFromDb, staffRoleToDb } from './staff-role.js';
import { isLegalTransition } from './status-machine.js';
import type { Coordinates, Geocoder } from '../geocode.js';

export type HandlerDeps = WithTransactionDeps & {
  // Optional: postcode → coordinates for new/updated rescues. Omitted in
  // tests and wherever geocoding isn't wired; rescues then have no coordinates.
  geocode?: Geocoder;
  // The backend half of the billing double gate (BILLING_ENABLED). Off or unset: checkout is refused.
  billingEnabled?: boolean;
  // Lifecycle and prices of each plan. Defaults to PLAN_CATALOGUE; tests pass their own.
  planCatalogue?: ReadonlyArray<PlanCatalogueEntry>;
};

// postcodes.io only knows UK postcodes, so other countries skip geocoding.
// Never throws: a missing geocoder or a failed lookup yields undefined.
async function geocodeRescue(
  deps: HandlerDeps,
  postcode: string,
  country: string | undefined
): Promise<Coordinates | undefined> {
  if (!deps.geocode || (country && country !== 'GB')) {
    return undefined;
  }
  return deps.geocode(postcode);
}

export type HandlerErrorCode =
  | 'INVALID_ARGUMENT'
  | 'UNAUTHENTICATED'
  | 'PERMISSION_DENIED'
  | 'NOT_FOUND'
  | 'ALREADY_EXISTS'
  | 'FAILED_PRECONDITION'
  // Retryable downstream failure (e.g. a downstream service UNAVAILABLE /
  // DEADLINE_EXCEEDED). Mapped to
  // grpc.status.UNAVAILABLE by the shared CODE_TO_GRPC table.
  | 'UNAVAILABLE'
  | 'INTERNAL';

export class HandlerError extends Error {
  constructor(
    public readonly code: HandlerErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'HandlerError';
  }
}

// --- Row shape -------------------------------------------------------

type RescueRow = {
  rescue_id: string;
  name: string;
  email: string;
  phone: string | null;
  address: string;
  city: string;
  state: string | null;
  zip_code: string;
  country: string;
  website: string | null;
  donation_url: string | null;
  description: string | null;
  mission: string | null;
  companies_house_number: string | null;
  charity_registration_number: string | null;
  contact_person: string;
  contact_title: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  status: RescueStatusDb;
  verified_at: Date | null;
  verified_by: string | null;
  verification_source: RescueVerificationSourceDb | null;
  verification_failure_reason: string | null;
  settings: Record<string, unknown> | null;
  plan: string;
  plan_expires_at: Date | null;
  plan_override: boolean;
  accepts_foster_applications: boolean;
  accepts_volunteer_applications: boolean;
  version: number;
  created_at: Date;
  updated_at: Date;
};

type InvitationRow = {
  invitation_id: string;
  email: string;
  rescue_id: string;
  user_id: string | null;
  title: string | null;
  invited_by: string | null;
  expiration: Date;
  used: boolean;
  created_at: Date;
  role: string;
};

function rowToProto(row: RescueRow): Rescue {
  return {
    rescueId: row.rescue_id,
    name: row.name,
    email: row.email,
    phone: row.phone ?? undefined,
    address: row.address,
    city: row.city,
    county: row.state ?? undefined,
    postcode: row.zip_code,
    country: row.country,
    website: row.website ?? undefined,
    donationUrl: row.donation_url ?? undefined,
    description: row.description ?? undefined,
    mission: row.mission ?? undefined,
    companiesHouseNumber: row.companies_house_number ?? undefined,
    charityRegistrationNumber: row.charity_registration_number ?? undefined,
    contactPerson: row.contact_person,
    contactTitle: row.contact_title ?? undefined,
    contactEmail: row.contact_email ?? undefined,
    contactPhone: row.contact_phone ?? undefined,
    status: statusFromDb(row.status),
    verifiedAt: row.verified_at?.toISOString(),
    verifiedBy: row.verified_by ?? undefined,
    verificationSource: row.verification_source
      ? verificationSourceFromDb(row.verification_source)
      : undefined,
    verificationFailureReason: row.verification_failure_reason ?? undefined,
    settingsJson: JSON.stringify(row.settings ?? {}),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    plan: row.plan,
    planExpiresAt: row.plan_expires_at?.toISOString(),
    planOverride: row.plan_override,
    acceptsFosterApplications: row.accepts_foster_applications,
    acceptsVolunteerApplications: row.accepts_volunteer_applications,
    version: row.version,
  };
}

// --- Field-level read masking (ADS-1037) ------------------------------
//
// Every non-optional Rescue proto field, at its safe "hidden" zero value.
// `fieldMask` returns a Partial<Rescue> (it omits whatever the caller's
// role can't read); spreading that over ZERO_RESCUE keeps the result a
// fully-typed Rescue — masked-out required fields read as their zero
// value (e.g. an empty settingsJson) rather than being absent, since
// proto3 scalars have no "missing" representation. Masked-out optional
// fields are simply left undefined, matching their proto `optional` type.
const ZERO_RESCUE: Rescue = {
  rescueId: '',
  name: '',
  email: '',
  address: '',
  city: '',
  postcode: '',
  country: '',
  contactPerson: '',
  status: RescueV1.RescueStatus.RESCUE_STATUS_UNSPECIFIED,
  settingsJson: '',
  createdAt: '',
  updatedAt: '',
  plan: '',
  planOverride: false,
};

// Applied at the owning service's serialisation boundary (this handler
// file), not the gateway, so a direct gRPC caller can't bypass it.
//
// Takes an already-resolved access map rather than a principal so a
// caller masking more than one row (listRescues) — or masking a
// response after already resolving the map for a write guard
// (updateRescue) — resolves it once and reuses it, instead of
// recomputing the same per-role lookup on every call.
function maskRescueWithAccessMap(rescue: Rescue, accessMap: FieldAccessMap): Rescue {
  return { ...ZERO_RESCUE, ...fieldMask(rescue, accessMap) };
}

function maskRescue(rescue: Rescue, principal: Principal): Rescue {
  return maskRescueWithAccessMap(rescue, resolveFieldAccessMap('rescues', principal.roles));
}

// Field access for anonymous (logged-out) visitors (ADS-1168). No role map
// applies without a principal, so this is an explicit READ allowlist of the
// basic, non-sensitive fields a public browse should expose. Everything not
// listed here is zeroed by maskRescueWithAccessMap — in particular email,
// phone, address, postcode, contact_* and the Companies House / charity
// registration numbers stay hidden until a visitor registers (converts).
const PUBLIC_RESCUE_ACCESS_MAP: FieldAccessMap = {
  rescueId: 'read',
  name: 'read',
  city: 'read',
  county: 'read',
  country: 'read',
  website: 'read',
  donationUrl: 'read',
  description: 'read',
  mission: 'read',
  status: 'read',
  createdAt: 'read',
  acceptsFosterApplications: 'read',
  acceptsVolunteerApplications: 'read',
};

// The access map to mask a rescue with for a given caller: their role map when
// authenticated, or the anonymous public allowlist when not.
function rescueAccessMapFor(principal: Principal | null): FieldAccessMap {
  return principal === null
    ? PUBLIC_RESCUE_ACCESS_MAP
    : resolveFieldAccessMap('rescues', principal.roles);
}

function invitationRowToProto(row: InvitationRow): Invitation {
  return {
    invitationId: row.invitation_id,
    email: row.email,
    rescueId: row.rescue_id,
    userId: row.user_id ?? undefined,
    title: row.title ?? undefined,
    invitedBy: row.invited_by ?? undefined,
    expiration: row.expiration.toISOString(),
    used: row.used,
    createdAt: row.created_at.toISOString(),
    role: staffRoleFromDb(row.role),
  };
}

const RESCUES_SELECT = `
  rescue_id, name, email, phone, address, city, state, zip_code, country,
  website, donation_url, description, mission, companies_house_number, charity_registration_number,
  contact_person, contact_title, contact_email, contact_phone,
  status, verified_at, verified_by, verification_source, verification_failure_reason,
  settings, plan, plan_expires_at, plan_override, accepts_foster_applications,
  accepts_volunteer_applications, version, created_at, updated_at
`;

const RESCUES_CREATE: Permission = 'rescues.create';

const DEFAULT_INVITATION_TTL_SECONDS = 7 * 24 * 60 * 60;

// --- Create ----------------------------------------------------------

// rescues.country is char(2): reject anything else up front instead of
// letting Postgres fail with an opaque "value too long" internal error.
const ISO_COUNTRY_CODE = /^[A-Z]{2}$/;

function assertValidCountry(country: string | undefined): void {
  if (country && !ISO_COUNTRY_CODE.test(country)) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      'country must be a two-letter ISO 3166-1 alpha-2 code (e.g. GB)'
    );
  }
}

function assertValidCreateRequest(req: CreateRescueRequest): void {
  if (!req.name) {
    throw new HandlerError('INVALID_ARGUMENT', 'name is required');
  }
  if (!req.email) {
    throw new HandlerError('INVALID_ARGUMENT', 'email is required');
  }
  if (!req.address || !req.city || !req.postcode) {
    throw new HandlerError('INVALID_ARGUMENT', 'address, city, postcode are required');
  }
  if (!req.contactPerson) {
    throw new HandlerError('INVALID_ARGUMENT', 'contact_person is required');
  }
  assertValidCountry(req.country);
}

export async function createRescue(
  deps: HandlerDeps,
  principal: Principal,
  req: CreateRescueRequest
): Promise<CreateRescueResponse> {
  assertValidCreateRequest(req);
  if (!hasPermission(principal, RESCUES_CREATE)) {
    throw new HandlerError('PERMISSION_DENIED', `'${RESCUES_CREATE}' required`);
  }
  return insertPendingRescue(deps, req, principal.userId);
}

// Public sign-up: no principal, no permission. The gateway only exposes it
// behind the rate-limited POST /api/v1/rescues/register, after the owner
// account exists. The rescue is always created 'pending' (admin approval).
//
// Idempotent on owner_user_id (ADS-1474): a resumed sign-up retry reuses the
// same still-unverified owner account, so if that owner is already attached
// to a rescue (e.g. a prior attempt succeeded but the caller retried before
// verifying their email) this returns the existing rescue instead of
// creating a second one for them.
export async function registerRescue(
  deps: HandlerDeps,
  _principal: Principal | null,
  req: RegisterRescueRequest
): Promise<RegisterRescueResponse> {
  void _principal;
  if (!req.rescue) {
    throw new HandlerError('INVALID_ARGUMENT', 'rescue is required');
  }
  assertValidCreateRequest(req.rescue);
  if (!req.ownerUserId) {
    throw new HandlerError('INVALID_ARGUMENT', 'owner_user_id is required');
  }

  const existing = await findOwnersRescue(deps, req.ownerUserId);
  if (existing) {
    return { rescue: rowToProto(existing) };
  }

  try {
    return await insertPendingRescue(deps, req.rescue, req.ownerUserId, req.ownerUserId);
  } catch (err) {
    if (!(err instanceof HandlerError && err.code === 'ALREADY_EXISTS')) {
      throw err;
    }
    // A concurrent call for the same owner won the insert: answer with its rescue.
    const winner = await findOwnersRescue(deps, req.ownerUserId);
    if (winner) {
      return { rescue: rowToProto(winner) };
    }
    // Another rescue already holds this name, email or registration number.
    // ALREADY_EXISTS tells the gateway nothing was created for this owner.
    throw err;
  }
}

// Postgres' default names for the UNIQUE columns in migration 001.
const RESCUE_UNIQUE_FIELDS: Readonly<Record<string, string>> = {
  rescues_name_key: 'name',
  rescues_email_key: 'email',
  rescues_companies_house_number_key: 'companies house number',
  rescues_charity_registration_number_key: 'charity registration number',
};

// A duplicate name, email or registration number is a caller mistake, not a
// server fault: answer ALREADY_EXISTS (409) naming the taken field.
function toRescueConflict(err: unknown): unknown {
  // pg's DatabaseError carries the SQLSTATE and constraint name as plain fields.
  const { code, constraint } = err as { code?: string; constraint?: string };
  if (code !== '23505') {
    return err;
  }
  const field = constraint ? RESCUE_UNIQUE_FIELDS[constraint] : undefined;
  return new HandlerError(
    'ALREADY_EXISTS',
    field
      ? `a rescue with this ${field} already exists`
      : 'a rescue with these details already exists'
  );
}

async function findOwnersRescue(
  deps: HandlerDeps,
  ownerUserId: string
): Promise<RescueRow | undefined> {
  const { rows } = await deps.pool.query<RescueRow>(
    `
    SELECT ${RESCUES_SELECT}
    FROM rescue.rescues
    WHERE deleted_at IS NULL
      AND rescue_id = (
        SELECT rescue_id FROM rescue.staff_members
        WHERE user_id = $1 AND deleted_at IS NULL
        ORDER BY added_at ASC
        LIMIT 1
      )
    `,
    [ownerUserId]
  );
  return rows[0];
}

// Inserts the rescue as 'pending' and, when an owner is given, attaches them
// as its first verified staff member in the same transaction.
async function insertPendingRescue(
  deps: HandlerDeps,
  req: CreateRescueRequest,
  createdBy: string,
  ownerUserId?: string
): Promise<CreateRescueResponse> {
  const rescueId = randomUUID();
  let inserted: RescueRow | undefined;
  // Outside the transaction: a slow geocoder must not hold a connection open.
  const coordinates = await geocodeRescue(deps, req.postcode, req.country);

  await withTransaction(deps, async ({ client, publish }) => {
    if (ownerUserId) {
      // Same per-user lock as addStaffMember, so owner creation cannot race an add.
      await lockUserMembership(client, ownerUserId);
    }

    const result = await client.query<RescueRow>(
      `
      INSERT INTO rescue.rescues (
        rescue_id, name, email, phone, address, city, state, zip_code, country,
        website, description, mission, companies_house_number, charity_registration_number,
        contact_person, contact_title, contact_email, contact_phone,
        status, settings, created_by, latitude, longitude, version, created_at, updated_at
      )
      VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9,
        $10, $11, $12, $13, $14,
        $15, $16, $17, $18,
        'pending', '{}'::jsonb, $19, $20, $21, 0, now(), now()
      )
      RETURNING ${RESCUES_SELECT}
      `,
      [
        rescueId,
        req.name,
        req.email,
        req.phone ?? null,
        req.address,
        req.city,
        req.county ?? null,
        req.postcode,
        req.country || 'GB',
        req.website ?? null,
        req.description ?? null,
        req.mission ?? null,
        req.companiesHouseNumber ?? null,
        req.charityRegistrationNumber ?? null,
        req.contactPerson,
        req.contactTitle ?? null,
        req.contactEmail ?? null,
        req.contactPhone ?? null,
        createdBy,
        coordinates?.latitude ?? null,
        coordinates?.longitude ?? null,
      ]
    );
    inserted = result.rows[0];

    if (ownerUserId) {
      await client.query(
        `
        INSERT INTO rescue.staff_members (
          staff_member_id, rescue_id, user_id, title,
          is_verified, verified_by, verified_at,
          added_by, added_at, created_by, version, created_at, updated_at, is_admin
        )
        VALUES ($1, $2, $3, 'Owner', true, $3, now(), $3, now(), $3, 0, now(), now(), true)
        `,
        [randomUUID(), rescueId, ownerUserId]
      );
    }

    publish({
      type: 'rescue.created',
      id: `rescue.created.${rescueId}`,
      payload: { rescueId, name: req.name, createdBy },
    });
  }).catch((err: unknown) => {
    throw toRescueConflict(err);
  });

  if (!inserted) {
    throw new HandlerError('INTERNAL', 'insert returned no rows');
  }
  return { rescue: rowToProto(inserted) };
}

// --- Get -------------------------------------------------------------

export async function getRescue(
  deps: HandlerDeps,
  principal: Principal | null,
  req: GetRescueRequest
): Promise<GetRescueResponse> {
  if (!req.rescueId) {
    throw new HandlerError('INVALID_ARGUMENT', 'rescue_id is required');
  }

  // Status visibility (ADS-1168). A caller WITH rescues.read (rescue staff,
  // moderator, admin) may fetch a rescue in any status. A caller WITHOUT it
  // (anonymous public browsing / adopter) may only see a VERIFIED rescue; a
  // non-verified rescue reads as NOT_FOUND so its existence isn't leaked.
  // Either way the response is field-masked — anonymous gets the public
  // allowlist, an adopter their role map, both of which redact the sensitive
  // contact/registration fields.
  const canReadAnyStatus = principal !== null && hasPermission(principal, RESCUES_READ);

  const row = await fetchRescue(deps, req.rescueId);
  if (!row || (!canReadAnyStatus && row.status !== 'verified')) {
    throw new HandlerError('NOT_FOUND', `rescue ${req.rescueId} not found`);
  }
  return { rescue: maskRescueWithAccessMap(rowToProto(row), rescueAccessMapFor(principal)) };
}

// --- GetRescueNames ---------------------------------------------------

const MAX_RESCUE_NAME_IDS = 100;

// Batch id -> name for decorating lists with rescue names in one query.
// Same visibility rule as getRescue (ADS-1168): only a caller WITH
// rescues.read may resolve a rescue in any status; everyone else (adopters,
// anonymous) resolves verified rescues only. Ids that don't resolve — unknown,
// soft-deleted or hidden — are simply absent, so existence isn't leaked.
// Only the name is returned, which is in the public allowlist.
export async function getRescueNames(
  deps: HandlerDeps,
  principal: Principal | null,
  req: GetRescueNamesRequest
): Promise<GetRescueNamesResponse> {
  const rescueIds = [...new Set(req.rescueIds)];
  if (rescueIds.length > MAX_RESCUE_NAME_IDS) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      `at most ${MAX_RESCUE_NAME_IDS} rescue_ids per request`
    );
  }
  if (rescueIds.length === 0) {
    return { names: [] };
  }

  const canReadAnyStatus = principal !== null && requirePermission(principal, RESCUES_READ);
  const { rows } = await deps.pool.query<{ rescue_id: string; name: string }>(
    `SELECT rescue_id, name FROM rescue.rescues
     WHERE rescue_id::text = ANY($1::text[]) AND deleted_at IS NULL${
       canReadAnyStatus ? '' : " AND status = 'verified'"
     }`,
    [rescueIds]
  );
  return { names: rows.map(row => ({ rescueId: row.rescue_id, name: row.name })) };
}

// --- GetRescueLocations ----------------------------------------------

const MAX_LOCATION_IDS = 100;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Same visibility as getRescue/getRescueNames (ADS-1168): the query below
// only ever resolves verified, geocoded rescues, so there's no privileged
// branch to gate — any authenticated caller (including adopters, who lack
// rescues.read) may resolve locations for the pets they're browsing.
export async function getRescueLocations(
  deps: HandlerDeps,
  _principal: Principal,
  req: GetRescueLocationsRequest
): Promise<GetRescueLocationsResponse> {
  const rescueIds = [...new Set(req.rescueIds)];
  if (rescueIds.length > MAX_LOCATION_IDS) {
    throw new HandlerError('INVALID_ARGUMENT', `at most ${MAX_LOCATION_IDS} rescue_ids`);
  }
  const validIds = rescueIds.filter(id => UUID_PATTERN.test(id));
  if (validIds.length === 0) {
    return { locations: [] };
  }

  // Verified only (same visibility as the public Get) and only rows that
  // were successfully geocoded.
  const { rows } = await deps.pool.query<{
    rescue_id: string;
    latitude: number;
    longitude: number;
  }>(
    `SELECT rescue_id, latitude, longitude
       FROM rescue.rescues
      WHERE rescue_id = ANY($1::uuid[])
        AND status = 'verified'
        AND deleted_at IS NULL
        AND latitude IS NOT NULL
        AND longitude IS NOT NULL`,
    [validIds]
  );
  return {
    locations: rows.map(r => ({
      rescueId: r.rescue_id,
      latitude: r.latitude,
      longitude: r.longitude,
    })),
  };
}

// --- List ------------------------------------------------------------

type ListCursor = { createdAt: string; rescueId: string };

const DEFAULT_LIST_LIMIT = 20;
const MAX_LIST_LIMIT = 100;

export async function listRescues(
  deps: HandlerDeps,
  principal: Principal | null,
  req: ListRescuesRequest
): Promise<ListRescuesResponse> {
  const limit = clampLimit(req.limit);
  const cursor = req.cursor ? parseCursor(req.cursor) : undefined;

  const where: string[] = ['deleted_at IS NULL'];
  const params: unknown[] = [];
  let n = 1;

  const pushStatus = (dbStatus: RescueStatusDb): void => {
    where.push(`status = $${n}`);
    params.push(dbStatus);
    n++;
  };

  // Status visibility — one coherent scheme covering ADS-1157 + ADS-1168:
  //   - Callers WITHOUT rescues.read (adopters / public browsing, ADS-1168)
  //     are served VERIFIED rescues only. The requested status_filter /
  //     all_statuses is ignored and forced to verified — a public browse
  //     can never enumerate unverified orgs. Rows are still field-masked by
  //     role (the adopter map redacts contact/registration fields).
  //   - all_statuses is the admin datatable's "show everything" scope: it
  //     drops the status predicate entirely and is gated on the platform-
  //     admin permission (defence-in-depth; the gateway gates /admin too).
  //   - UNSPECIFIED (the public default) and an explicit VERIFIED filter
  //     both resolve to verified-only — any rescues.read holder may use them.
  //   - A concrete NON-verified filter (pending/suspended/rejected/inactive)
  //     exposes unverified orgs' unmasked registration/contact fields, so it
  //     is a platform-admin scope too and mirrors the all_statuses gate
  //     (ADS-1157 — previously any rescues.read holder could enumerate every
  //     non-verified rescue platform-wide).
  // Anonymous (null principal) has no permissions → falls into the
  // verified-only public branch below, exactly like an adopter.
  const canReadAnyStatus = principal !== null && hasPermission(principal, RESCUES_READ);
  const canReadAllStatuses = principal !== null && hasPermission(principal, ADMIN_SECURITY_MANAGE);

  if (!canReadAnyStatus) {
    pushStatus('verified');
  } else if (req.allStatuses) {
    if (!canReadAllStatuses) {
      throw new HandlerError('PERMISSION_DENIED', `'${ADMIN_SECURITY_MANAGE}' required`);
    }
  } else if (
    req.statusFilter === RescueV1.RescueStatus.RESCUE_STATUS_UNSPECIFIED ||
    req.statusFilter === RescueV1.RescueStatus.RESCUE_STATUS_VERIFIED
  ) {
    pushStatus('verified');
  } else {
    if (!canReadAllStatuses) {
      throw new HandlerError('PERMISSION_DENIED', `'${ADMIN_SECURITY_MANAGE}' required`);
    }
    pushStatus(statusToDb(req.statusFilter));
  }

  // Free-text name search (case-insensitive substring). Escape LIKE
  // wildcards so the search box can't be used for enumeration via % / _.
  if (req.nameSearch !== undefined && req.nameSearch !== '') {
    where.push(`name ILIKE $${n}`);
    params.push(`%${req.nameSearch.replace(/[\\%_]/g, c => `\\${c}`)}%`);
    n++;
  }

  // "Nearby" — the rescue.rescues schema doesn't carry lat/lng columns
  // today (postcode + city only). Accept the filter at the API boundary
  // so the SPA's /rescues/nearby route is wired, but return an empty
  // result-shape signal by forcing an impossible predicate. A future
  // migration can replace this with a real geo filter (PostGIS, or
  // lat/lng columns + earth_distance) without changing the wire shape.
  if (
    req.latitude !== undefined &&
    req.longitude !== undefined &&
    req.radiusKm !== undefined &&
    req.radiusKm > 0
  ) {
    where.push('FALSE');
  }

  // Keyset cursor is only meaningful in the default (created_at DESC)
  // ordering; randomize bypasses it.
  const useRandom = req.randomize === true;
  if (cursor && !useRandom) {
    where.push(`(created_at, rescue_id) < ($${n}, $${n + 1})`);
    params.push(new Date(cursor.createdAt));
    params.push(cursor.rescueId);
    n += 2;
  }

  const orderBy = useRandom ? 'random()' : 'created_at DESC, rescue_id DESC';

  // Offset mode: admin datatables pass `page` and need a real total so the
  // shared DataTable can render "Page X of Y" and gate Next. Keyset cursors
  // can't cheaply produce a count, so this path issues a COUNT(*) over the
  // same filter. Offset callers never send a cursor, so no cursor predicate
  // is present in `where`.
  if (req.page !== undefined && req.page > 0) {
    const offset = (req.page - 1) * limit;
    const pageResult = await deps.pool.query<RescueRow>(
      `
      SELECT ${RESCUES_SELECT} FROM rescue.rescues
      WHERE ${where.join(' AND ')}
      ORDER BY ${orderBy}
      LIMIT $${n} OFFSET $${n + 1}
      `,
      [...params, limit, offset]
    );
    const countResult = await deps.pool.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM rescue.rescues WHERE ${where.join(' AND ')}`,
      params
    );
    const accessMap = rescueAccessMapFor(principal);
    return {
      rescues: pageResult.rows.map(row => maskRescueWithAccessMap(rowToProto(row), accessMap)),
      total: Number(countResult.rows[0]?.total ?? 0),
    };
  }

  const result = await deps.pool.query<RescueRow>(
    `
    SELECT ${RESCUES_SELECT} FROM rescue.rescues
    WHERE ${where.join(' AND ')}
    ORDER BY ${orderBy}
    LIMIT $${n}
    `,
    [...params, limit + 1]
  );

  const hasMore = result.rows.length > limit;
  const page = hasMore ? result.rows.slice(0, limit) : result.rows;
  const last = page[page.length - 1];
  const nextCursor =
    hasMore && last
      ? encodeCursor({ createdAt: last.created_at.toISOString(), rescueId: last.rescue_id })
      : undefined;

  // Resolve the access map once for the page, not per row.
  const accessMap = rescueAccessMapFor(principal);
  return {
    rescues: page.map(row => maskRescueWithAccessMap(rowToProto(row), accessMap)),
    nextCursor,
  };
}

// --- Update ----------------------------------------------------------

// Every UpdateRescueRequest field this handler can write, in the same
// field-name spelling `resolveFieldAccessMap('rescues', ...)` uses. The
// single source of truth for both (1) which request fields the write
// guard checks and (2) — via RESCUE_FIELD_COLUMNS below — which SQL
// column each one maps to, so the two can't silently drift apart.
const UPDATABLE_RESCUE_FIELDS = [
  'name',
  'email',
  'phone',
  'address',
  'city',
  'county',
  'postcode',
  'country',
  'website',
  'donationUrl',
  'description',
  'mission',
  'contactPerson',
  'contactTitle',
  'contactEmail',
  'contactPhone',
  'settingsJson',
] as const satisfies ReadonlyArray<keyof UpdateRescueRequest>;

// The rescue.rescues column each UPDATABLE_RESCUE_FIELDS entry writes to.
const RESCUE_FIELD_COLUMNS: Record<(typeof UPDATABLE_RESCUE_FIELDS)[number], string> = {
  name: 'name',
  email: 'email',
  phone: 'phone',
  address: 'address',
  city: 'city',
  county: 'state',
  postcode: 'zip_code',
  country: 'country',
  website: 'website',
  donationUrl: 'donation_url',
  description: 'description',
  mission: 'mission',
  contactPerson: 'contact_person',
  contactTitle: 'contact_title',
  contactEmail: 'contact_email',
  contactPhone: 'contact_phone',
  settingsJson: 'settings',
};

// An empty donationUrl means "remove the link": stored as NULL, not ''.
function assertValidDonationUrl(donationUrl: string | undefined): void {
  if (donationUrl && !isValidDonationUrl(donationUrl)) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      `donation_url must be an absolute https URL without credentials, at most ${DONATION_URL_MAX_LENGTH} characters`
    );
  }
}

function toColumnValue(field: (typeof UPDATABLE_RESCUE_FIELDS)[number], value: unknown): unknown {
  if (field === 'settingsJson') {
    return value || '{}';
  }
  if (field === 'donationUrl') {
    return value || null;
  }
  return value;
}

export async function updateRescue(
  deps: HandlerDeps,
  principal: Principal,
  req: UpdateRescueRequest
): Promise<UpdateRescueResponse> {
  if (!req.rescueId) {
    throw new HandlerError('INVALID_ARGUMENT', 'rescue_id is required');
  }
  assertValidCountry(req.country);
  assertValidDonationUrl(req.donationUrl);

  const existing = await fetchRescue(deps, req.rescueId);
  if (!existing) {
    throw new HandlerError('NOT_FOUND', `rescue ${req.rescueId} not found`);
  }
  if (!requirePermission(principal, RESCUES_UPDATE, { rescueId: req.rescueId as RescueId })) {
    throw new HandlerError('PERMISSION_DENIED', `'${RESCUES_UPDATE}' required for this rescue`);
  }

  // Resolved once and reused below for both the write guard and masking
  // this handler's two response paths (ADS-1037) — Get/List mask their
  // Rescue response by role, and Update must not be usable to read back
  // a field the same principal couldn't see via Get/List.
  const accessMap = resolveFieldAccessMap('rescues', principal.roles);

  // Field-level write guard — reject the whole update up front if it
  // names a field the principal's role(s) can't write, before any SQL
  // is built. Only fields the request actually supplies are checked.
  const requestedFields: Partial<Record<(typeof UPDATABLE_RESCUE_FIELDS)[number], unknown>> = {};
  for (const field of UPDATABLE_RESCUE_FIELDS) {
    const value = req[field];
    // An empty country means "not supplied", not "blank the column".
    if (value !== undefined && !(field === 'country' && value === '')) {
      requestedFields[field] = value;
    }
  }
  const writeCheck = fieldWriteGuard(requestedFields, accessMap);
  if (!writeCheck.allowed) {
    throw new HandlerError(
      'PERMISSION_DENIED',
      `cannot write field(s): ${writeCheck.blockedFields.join(', ')}`
    );
  }

  const sets: string[] = [];
  const params: unknown[] = [];
  let n = 1;
  const set = (col: string, val: unknown): void => {
    sets.push(`${col} = $${n}`);
    params.push(val);
    n++;
  };

  // Derived from the same requestedFields the write guard just checked —
  // the SQL builder can't drift from UPDATABLE_RESCUE_FIELDS because it
  // reads from it directly rather than repeating the field list.
  for (const field of UPDATABLE_RESCUE_FIELDS) {
    const value = requestedFields[field];
    if (value === undefined) {
      continue;
    }
    set(RESCUE_FIELD_COLUMNS[field], toColumnValue(field, value));
  }

  // A CHANGED postcode (or country) invalidates the stored coordinates:
  // re-geocode, and clear them if the lookup fails rather than keep a stale
  // location. Resubmitting the stored values (e.g. saving the whole profile)
  // leaves valid coordinates alone, so a geocoder outage can't wipe them.
  // An empty country means "not supplied" (see requestedFields above).
  const postcode = req.postcode ?? existing.zip_code;
  const country = req.country || existing.country;
  if (postcode !== existing.zip_code || country !== existing.country) {
    const coordinates = await geocodeRescue(deps, postcode, country);
    set('latitude', coordinates?.latitude ?? null);
    set('longitude', coordinates?.longitude ?? null);
  }

  if (sets.length === 0) {
    return { rescue: maskRescueWithAccessMap(rowToProto(existing), accessMap) };
  }

  set('updated_by', principal.userId);
  sets.push('updated_at = now()');
  sets.push('version = version + 1');

  // Optimistic-concurrency guard: when the caller supplies expected_version,
  // the UPDATE only matches the row still at that version. A concurrent
  // writer that already bumped the version makes this a no-op UPDATE
  // (0 rows), which we surface below as FAILED_PRECONDITION instead of
  // silently clobbering their write (ADS-936).
  let whereClause = `rescue_id = $${n}`;
  const whereParams = [...params, req.rescueId];
  if (req.expectedVersion !== undefined) {
    whereParams.push(req.expectedVersion);
    whereClause += ` AND version = $${n + 1}`;
  }

  let updated: RescueRow | undefined;
  await withTransaction(deps, async ({ client, publish }) => {
    const result = await client.query<RescueRow>(
      `UPDATE rescue.rescues SET ${sets.join(', ')} WHERE ${whereClause} RETURNING ${RESCUES_SELECT}`,
      whereParams
    );
    updated = result.rows[0];
    if (updated) {
      // Deterministic idempotency key: aggregateId:version. The UPDATE just
      // bumped version, so each committed update maps to exactly one id and
      // a replay de-dups in JetStream instead of minting a fresh id.
      publish({
        type: 'rescue.updated',
        id: `rescue.updated.${req.rescueId}:${updated.version}`,
        payload: { rescueId: req.rescueId },
      });
    }
  });

  if (!updated) {
    if (req.expectedVersion !== undefined) {
      throw new HandlerError(
        'FAILED_PRECONDITION',
        `rescue ${req.rescueId} was modified concurrently (expected version ${req.expectedVersion}); reload and retry`
      );
    }
    throw new HandlerError('INTERNAL', 'update returned no rows');
  }
  return { rescue: maskRescueWithAccessMap(rowToProto(updated), accessMap) };
}

// --- Verify (status-machine command) --------------------------------

export async function verifyRescue(
  deps: HandlerDeps,
  principal: Principal,
  req: VerifyRescueRequest
): Promise<VerifyRescueResponse> {
  if (!req.rescueId) {
    throw new HandlerError('INVALID_ARGUMENT', 'rescue_id is required');
  }
  if (req.toStatus === RescueV1.RescueStatus.RESCUE_STATUS_UNSPECIFIED) {
    throw new HandlerError('INVALID_ARGUMENT', 'to_status is required');
  }
  if (!requirePermission(principal, ADMIN_SECURITY_MANAGE)) {
    throw new HandlerError('PERMISSION_DENIED', `'${ADMIN_SECURITY_MANAGE}' required`);
  }

  const existing = await fetchRescue(deps, req.rescueId);
  if (!existing) {
    throw new HandlerError('NOT_FOUND', `rescue ${req.rescueId} not found`);
  }
  const toStatus = statusToDb(req.toStatus);
  if (!isLegalTransition(existing.status, toStatus)) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      `illegal status transition ${existing.status} → ${toStatus}`
    );
  }
  // A rejection must carry a reason — the SQL denormalises it onto the
  // row and downstream consumers / the audit trail rely on it.
  if (toStatus === 'rejected' && !req.failureReason) {
    throw new HandlerError('INVALID_ARGUMENT', 'failure_reason is required when rejecting');
  }

  let updated: RescueRow | undefined;
  await withTransaction(deps, async ({ client, publish }) => {
    // The read above is unlocked, so two admins can both see `pending` and both
    // write. Lock the row, re-validate against its committed status, and use that
    // status as the audit `fromStatus`: the loser is rejected instead of silently
    // overwriting the winner and recording a transition that never happened.
    const locked = await client.query<{ status: RescueStatusDb }>(
      `SELECT status FROM rescue.rescues WHERE rescue_id = $1 AND deleted_at IS NULL FOR UPDATE`,
      [req.rescueId]
    );
    const lockedRow = locked.rows[0];
    if (!lockedRow) {
      throw new HandlerError('NOT_FOUND', `rescue ${req.rescueId} not found`);
    }
    const fromStatus = lockedRow.status;
    if (!isLegalTransition(fromStatus, toStatus)) {
      throw new HandlerError(
        'INVALID_ARGUMENT',
        `illegal status transition ${fromStatus} → ${toStatus}`
      );
    }

    const result = await client.query<RescueRow>(
      `
      UPDATE rescue.rescues
      SET status = $1::rescue_status,
          verified_at = CASE WHEN $1::rescue_status = 'verified' THEN now() ELSE verified_at END,
          verified_by = CASE WHEN $1::rescue_status = 'verified' THEN $2 ELSE verified_by END,
          verification_source = CASE WHEN $1::rescue_status = 'verified' THEN $3::rescue_verification_source ELSE verification_source END,
          verification_failure_reason = CASE WHEN $1::rescue_status = 'rejected' THEN $4 ELSE verification_failure_reason END,
          updated_at = now(), updated_by = $2, version = version + 1
      WHERE rescue_id = $5
      RETURNING ${RESCUES_SELECT}
      `,
      [
        toStatus,
        principal.userId,
        req.verificationSource !== undefined
          ? verificationSourceToDb(req.verificationSource)
          : null,
        req.failureReason ?? null,
        req.rescueId,
      ]
    );
    updated = result.rows[0];

    // Subject mirrors the new status so downstream subscribers can
    // wildcard `rescue.*` or pin a single transition.
    const subject =
      toStatus === 'verified'
        ? 'rescue.verified'
        : toStatus === 'rejected'
          ? 'rescue.rejected'
          : `rescue.statusChanged`;
    publish({
      type: subject,
      id: `${subject}.${req.rescueId}:${updated?.version}`,
      payload: {
        rescueId: req.rescueId,
        fromStatus,
        toStatus,
        reason: req.failureReason ?? null,
      },
    });
    if (updated) {
      publish(
        rescueActionTaken(String(updated.version), {
          aggregateType: 'rescue',
          aggregateId: req.rescueId,
          action:
            toStatus === 'verified'
              ? 'verify'
              : toStatus === 'rejected'
                ? 'reject'
                : 'updateStatus',
          actorUserId: principal.userId,
          details: {
            fromStatus,
            toStatus,
            reason: req.failureReason ?? null,
            verificationSource:
              req.verificationSource !== undefined
                ? verificationSourceToDb(req.verificationSource)
                : null,
          },
        })
      );
    }
  });

  if (!updated) {
    throw new HandlerError('INTERNAL', 'verify update returned no rows');
  }
  return { rescue: rowToProto(updated) };
}

// --- Delete (soft-delete) --------------------------------------------

// Soft-delete: stamp deleted_at so the rescue drops out of Get/List (both
// filter deleted_at IS NULL) without losing the row. Admin-only, gated on
// admin.security.manage like Verify. The `deleted_at IS NULL` guard in the
// WHERE clause makes this delete-once: a second delete matches no row and
// surfaces NOT_FOUND, so the event id keyed on rescue_id alone stays
// deterministic (replay-safe).
export async function deleteRescue(
  deps: HandlerDeps,
  principal: Principal,
  req: DeleteRescueRequest
): Promise<DeleteRescueResponse> {
  if (!req.rescueId) {
    throw new HandlerError('INVALID_ARGUMENT', 'rescue_id is required');
  }
  if (!requirePermission(principal, ADMIN_SECURITY_MANAGE)) {
    throw new HandlerError('PERMISSION_DENIED', `'${ADMIN_SECURITY_MANAGE}' required`);
  }

  let deleted: RescueRow | undefined;
  await withTransaction(deps, async ({ client, publish }) => {
    const result = await client.query<RescueRow>(
      `
      UPDATE rescue.rescues
      SET deleted_at = now(), updated_at = now()
      WHERE rescue_id = $1 AND deleted_at IS NULL
      RETURNING ${RESCUES_SELECT}
      `,
      [req.rescueId]
    );
    deleted = result.rows[0];
    if (deleted) {
      publish({
        type: 'rescue.deleted',
        id: `rescue.deleted.${req.rescueId}`,
        payload: {
          rescueId: req.rescueId,
          deletedBy: principal.userId,
          reason: req.reason ?? null,
        },
      });
      publish(
        rescueActionTaken(randomUUID(), {
          aggregateType: 'rescue',
          aggregateId: req.rescueId,
          action: 'delete',
          actorUserId: principal.userId,
          details: { reason: req.reason ?? null },
        })
      );
    }
  });

  if (!deleted) {
    throw new HandlerError('NOT_FOUND', `rescue ${req.rescueId} not found`);
  }
  return { rescue: rowToProto(deleted) };
}

// --- InviteStaff -----------------------------------------------------

// ADS-1229: only the SHA-256 hash of the invitation token is persisted —
// see hashToken() usage below.
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export async function inviteStaff(
  deps: HandlerDeps,
  principal: Principal,
  req: InviteStaffRequest
): Promise<InviteStaffResponse> {
  if (!req.rescueId) {
    throw new HandlerError('INVALID_ARGUMENT', 'rescue_id is required');
  }
  if (!req.email) {
    throw new HandlerError('INVALID_ARGUMENT', 'email is required');
  }
  const role = staffRoleToDb(req.role);
  if (!role) {
    throw new HandlerError('INVALID_ARGUMENT', 'role must be staff or volunteer');
  }
  // Rescue-portal staff with `staff.create` scoped to this rescue, OR a
  // platform admin with `admin.security.manage` (the admin StaffTab acts
  // cross-rescue — see GetRescueStatistics for the same admin gate).
  if (
    !requirePermission(principal, STAFF_CREATE, { rescueId: req.rescueId as RescueId }) &&
    !hasPermission(principal, ADMIN_SECURITY_MANAGE)
  ) {
    throw new HandlerError('PERMISSION_DENIED', `'${STAFF_CREATE}' required for this rescue`);
  }

  const existing = await fetchRescue(deps, req.rescueId);
  if (!existing) {
    throw new HandlerError('NOT_FOUND', `rescue ${req.rescueId} not found`);
  }

  const invitationId = randomUUID();
  // High-entropy URL-safe token. The hex form is the same shape the
  // monolith returns; downstream consumers compare byte-for-byte.
  const token = randomBytes(32).toString('hex');
  const ttlSeconds =
    req.expiresInSeconds && req.expiresInSeconds > 0
      ? req.expiresInSeconds
      : DEFAULT_INVITATION_TTL_SECONDS;
  const expiration = new Date(Date.now() + ttlSeconds * 1000);

  let inserted: InvitationRow | undefined;
  await withTransaction(deps, async ({ client, publish }) => {
    await assertStaffSeatAvailable(client, req.rescueId, req.email);
    // Dedupe: a pending invite (used = false) to the same rescue+email is
    // refreshed in place rather than duplicated. The partial unique index
    // invitations_one_pending_per_email on (rescue_id, lower(email)) WHERE
    // used = false is the conflict target; on hit we rotate the token,
    // extend the expiry and update the title. Accepted invites (used =
    // true) fall outside the index, so a fresh row is inserted normally.
    const result = await client.query<InvitationRow>(
      `
      INSERT INTO rescue.invitations (
        invitation_id, email, token_hash, rescue_id, title, invited_by,
        expiration, used, created_by, version, created_at, updated_at, role
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, false, $6, 0, now(), now(), $8)
      ON CONFLICT (rescue_id, lower(email)) WHERE used = false
      DO UPDATE SET
        token_hash = EXCLUDED.token_hash,
        expiration = EXCLUDED.expiration,
        title = EXCLUDED.title,
        role = EXCLUDED.role,
        invited_by = EXCLUDED.invited_by,
        updated_by = EXCLUDED.invited_by,
        version = rescue.invitations.version + 1,
        updated_at = now()
      RETURNING invitation_id, email, rescue_id, user_id, title, invited_by, expiration, used, created_at, role
      `,
      [
        invitationId,
        req.email,
        hashToken(token),
        req.rescueId,
        req.title ?? null,
        principal.userId,
        expiration,
        role,
      ]
    );
    inserted = result.rows[0];

    // Key the event on the PERSISTED id (the existing row's id on a
    // refresh) plus this call's freshly generated invitationId, which is
    // unique per token rotation. A redelivery of one invite reuses the
    // stored outbox id and stays idempotent, while every re-invite —
    // even two in the same millisecond — is a distinct event, so the
    // invitee always gets the live link. (The expiry is not unique enough.)
    const persistedId = inserted?.invitation_id ?? invitationId;
    publish({
      type: 'rescue.staffInvited',
      id: `rescue.staffInvited.${persistedId}.${invitationId}`,
      payload: {
        invitationId: persistedId,
        rescueId: req.rescueId,
        email: req.email,
        invitedBy: principal.userId,
        expiration: expiration.toISOString(),
        // Raw one-time token: only on this internal event, never logged.
        token,
      },
    });
  });

  if (!inserted) {
    throw new HandlerError('INTERNAL', 'invitation insert returned no rows');
  }
  return { invitation: invitationRowToProto(inserted), token };
}

// --- UpdateRescuePlan (admin) ----------------------------------------

// Canonical tier list — mirrors @adopt-dont-shop/lib.types RescuePlan and
// the DB CHECK constraint (migration 008). Kept inline so the service has
// no frontend-lib dependency.
const VALID_PLANS = new Set(['free', 'growth', 'professional']);

export async function updateRescuePlan(
  deps: HandlerDeps,
  principal: Principal,
  req: UpdateRescuePlanRequest
): Promise<UpdateRescuePlanResponse> {
  if (!req.rescueId) {
    throw new HandlerError('INVALID_ARGUMENT', 'rescue_id is required');
  }
  if (!VALID_PLANS.has(req.plan)) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      `plan must be one of ${[...VALID_PLANS].join(', ')}`
    );
  }
  if (!requirePermission(principal, ADMIN_SECURITY_MANAGE)) {
    throw new HandlerError('PERMISSION_DENIED', `'${ADMIN_SECURITY_MANAGE}' required`);
  }

  const existing = await fetchRescue(deps, req.rescueId);
  if (!existing) {
    throw new HandlerError('NOT_FOUND', `rescue ${req.rescueId} not found`);
  }

  const planExpiresAt =
    req.planExpiresAt !== undefined && req.planExpiresAt !== ''
      ? new Date(req.planExpiresAt)
      : null;

  let updated: RescueRow | undefined;
  await withTransaction(deps, async ({ client, publish }) => {
    const result = await client.query<RescueRow>(
      `UPDATE rescue.rescues
         SET plan = $1, plan_expires_at = $2, plan_override = true, updated_at = now(),
             updated_by = $3, version = version + 1
       WHERE rescue_id = $4
       RETURNING ${RESCUES_SELECT}`,
      [req.plan, planExpiresAt, principal.userId, req.rescueId]
    );
    updated = result.rows[0];

    publish({
      type: 'rescue.planUpdated',
      id: `rescue.planUpdated.${req.rescueId}:${updated?.version}`,
      payload: {
        rescueId: req.rescueId,
        fromPlan: existing.plan,
        toPlan: req.plan,
        updatedBy: principal.userId,
      },
    });

    // rescue.planUpdated is not a *.actionTaken subject, so service.audit never
    // sees it; this is the forensic record of who changed a rescue's plan.
    publish(
      rescueActionTaken(`plan.${updated?.version}`, {
        aggregateType: 'rescue',
        aggregateId: req.rescueId,
        action: 'update',
        actorUserId: principal.userId,
        details: {
          setting: 'plan',
          fromPlan: existing.plan,
          toPlan: req.plan,
          planExpiresAt: planExpiresAt?.toISOString() ?? null,
        },
      })
    );
  });

  if (!updated) {
    throw new HandlerError('INTERNAL', 'plan update returned no rows');
  }
  return { rescue: rowToProto(updated) };
}

// --- ClearRescuePlanOverride (admin) ---------------------------------

type SubscriptionPlanRow = {
  plan: string;
  status: string;
  current_period_end: Date | null;
  past_due_since: Date | null;
};

// Takes the admin override off a rescue so billing events drive its plan again. If a
// subscription is on record the plan is put back in line with it straight away (otherwise the
// rescue would keep the hand-set plan until the next billing event); with none, the plan is left
// as it is. Clearing an override that is not set is a no-op.
export async function clearRescuePlanOverride(
  deps: HandlerDeps,
  principal: Principal,
  req: ClearRescuePlanOverrideRequest
): Promise<ClearRescuePlanOverrideResponse> {
  if (!req.rescueId) {
    throw new HandlerError('INVALID_ARGUMENT', 'rescue_id is required');
  }
  if (!requirePermission(principal, ADMIN_SECURITY_MANAGE)) {
    throw new HandlerError('PERMISSION_DENIED', `'${ADMIN_SECURITY_MANAGE}' required`);
  }

  const row = await withTransaction(deps, async ({ client, publish }) => {
    const current = await client.query<RescueRow>(
      `SELECT ${RESCUES_SELECT} FROM rescue.rescues
       WHERE rescue_id = $1 AND deleted_at IS NULL FOR UPDATE`,
      [req.rescueId]
    );
    const existing = current.rows[0];
    if (!existing) {
      throw new HandlerError('NOT_FOUND', `rescue ${req.rescueId} not found`);
    }
    if (!existing.plan_override) {
      return existing;
    }

    const subRes = await client.query<SubscriptionPlanRow>(
      `SELECT plan, status, current_period_end, past_due_since
       FROM rescue.billing_subscriptions WHERE rescue_id = $1`,
      [req.rescueId]
    );
    const sub = subRes.rows[0];
    const nextPlan = sub ? sub.plan : existing.plan;
    const nextExpiry = sub
      ? planExpiry(sub.status, sub.current_period_end, sub.past_due_since)
      : existing.plan_expires_at;

    const updated = await client.query<RescueRow>(
      `UPDATE rescue.rescues
         SET plan_override = false, plan = $2, plan_expires_at = $3, updated_at = now(),
             updated_by = $4, version = version + 1
       WHERE rescue_id = $1
       RETURNING ${RESCUES_SELECT}`,
      [req.rescueId, nextPlan, nextExpiry, principal.userId]
    );
    const result = updated.rows[0];
    if (!result) {
      throw new HandlerError('INTERNAL', 'plan override clear returned no rows');
    }

    const planChanged =
      existing.plan !== nextPlan ||
      (existing.plan_expires_at?.getTime() ?? null) !== (nextExpiry?.getTime() ?? null);
    if (planChanged) {
      publish({
        type: 'rescue.planUpdated',
        id: `rescue.planUpdated.${req.rescueId}:${result.version}`,
        payload: {
          rescueId: req.rescueId,
          fromPlan: existing.plan,
          toPlan: nextPlan,
          updatedBy: principal.userId,
          source: 'billing',
        },
      });
    }
    publish(
      rescueActionTaken(`planOverride.${result.version}`, {
        aggregateType: 'rescue',
        aggregateId: req.rescueId,
        action: 'update',
        actorUserId: principal.userId,
        details: {
          setting: 'plan_override',
          planOverride: false,
          planFollowsBilling: sub !== undefined,
          fromPlan: existing.plan,
          toPlan: nextPlan,
          planExpiresAt: nextExpiry?.toISOString() ?? null,
        },
      })
    );
    return result;
  });

  return { rescue: rowToProto(row) };
}

// --- GetRescueStatistics ---------------------------------------------

// staff_count is real (this vertical owns rescue.staff_members). The
// pet/application-derived counts live in other verticals (service.pets,
// service.applications); rather than fan out a heavy cross-service
// aggregation on the admin detail panel, they return zero defaults. A
// future revision can compose them via those services' gRPC clients.
export async function getRescueStatistics(
  deps: HandlerDeps,
  principal: Principal,
  req: GetRescueStatisticsRequest
): Promise<GetRescueStatisticsResponse> {
  if (!req.rescueId) {
    throw new HandlerError('INVALID_ARGUMENT', 'rescue_id is required');
  }
  // Rescue-portal staff with `rescues.read` scoped to this rescue, OR a
  // platform admin with `admin.security.manage` (cross-rescue reads — see
  // InviteStaffRequest for the same admin gate).
  if (
    !requirePermission(principal, RESCUES_READ, { rescueId: req.rescueId as RescueId }) &&
    !hasPermission(principal, ADMIN_SECURITY_MANAGE)
  ) {
    throw new HandlerError('PERMISSION_DENIED', `'${RESCUES_READ}' required for this rescue`);
  }

  const existing = await fetchRescue(deps, req.rescueId);
  if (!existing) {
    throw new HandlerError('NOT_FOUND', `rescue ${req.rescueId} not found`);
  }

  const staffResult = await deps.pool.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM rescue.staff_members
     WHERE rescue_id = $1 AND deleted_at IS NULL`,
    [req.rescueId]
  );
  const staffCount = Number.parseInt(staffResult.rows[0]?.count ?? '0', 10);

  return {
    statistics: {
      totalPets: 0,
      availablePets: 0,
      adoptedPets: 0,
      pendingApplications: 0,
      totalApplications: 0,
      staffCount,
      activeListings: 0,
      monthlyAdoptions: 0,
      averageTimeToAdoption: 0,
    },
  };
}

// --- CountRescues ----------------------------------------------------

// Exact rescue counts per lifecycle status from a single grouped count.
// Cheap and uncapped — the admin dashboard derives verified/pending/total
// from this rather than counting List() page lengths (capped at 100).
export async function countRescues(
  deps: HandlerDeps,
  principal: Principal,
  _req: CountRescuesRequest
): Promise<CountRescuesResponse> {
  // Platform-wide (status-grouped totals across every rescue, not a single
  // tenant's rows), so this is an admin capability, not `rescues.read` —
  // rescue_staff holding `rescues.read` for their own rescue should not see
  // every other rescue's counts (ADS-1338).
  if (!hasPermission(principal, ADMIN_SECURITY_MANAGE)) {
    throw new HandlerError('PERMISSION_DENIED', `'${ADMIN_SECURITY_MANAGE}' required`);
  }

  const result = await deps.pool.query<{ status: RescueStatusDb; count: string }>(
    `SELECT status, COUNT(*)::text AS count FROM rescue.rescues
     WHERE deleted_at IS NULL
     GROUP BY status`
  );

  const counts: Record<RescueStatusDb, number> = {
    pending: 0,
    verified: 0,
    suspended: 0,
    inactive: 0,
    rejected: 0,
  };
  let total = 0;
  for (const row of result.rows) {
    const n = Number.parseInt(row.count, 10);
    counts[row.status] = n;
    total += n;
  }

  return { ...counts, total };
}

// --- SendRescueEmail (admin) -----------------------------------------

// Validate the request + confirm the rescue exists, then publish
// `rescue.adminEmailRequested`. Actual delivery is the notifications
// worker's job (subscriber wiring is out of scope for this RPC); the
// boundary is the published event.
export async function sendRescueEmail(
  deps: HandlerDeps,
  principal: Principal,
  req: SendRescueEmailRequest
): Promise<SendRescueEmailResponse> {
  if (!req.rescueId) {
    throw new HandlerError('INVALID_ARGUMENT', 'rescue_id is required');
  }
  const hasTemplate = req.templateId !== undefined && req.templateId !== '';
  const hasCustom =
    req.subject !== undefined && req.subject !== '' && req.body !== undefined && req.body !== '';
  if (!hasTemplate && !hasCustom) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      'either template_id or both subject and body are required'
    );
  }
  if (!requirePermission(principal, ADMIN_SECURITY_MANAGE)) {
    throw new HandlerError('PERMISSION_DENIED', `'${ADMIN_SECURITY_MANAGE}' required`);
  }

  const existing = await fetchRescue(deps, req.rescueId);
  if (!existing) {
    throw new HandlerError('NOT_FOUND', `rescue ${req.rescueId} not found`);
  }

  await withTransaction(deps, async ({ publish }) => {
    publish({
      type: 'rescue.adminEmailRequested',
      id: `rescue.adminEmailRequested.${req.rescueId}:${Date.now()}`,
      payload: {
        rescueId: req.rescueId,
        recipientEmail: existing.email,
        templateId: hasTemplate ? req.templateId : null,
        subject: hasCustom ? req.subject : null,
        body: hasCustom ? req.body : null,
        requestedBy: principal.userId,
      },
    });
  });

  return { queued: true };
}

// --- Helpers ---------------------------------------------------------

async function fetchRescue(deps: HandlerDeps, rescueId: string): Promise<RescueRow | undefined> {
  const result = await deps.pool.query<RescueRow>(
    `SELECT ${RESCUES_SELECT} FROM rescue.rescues WHERE rescue_id = $1 AND deleted_at IS NULL`,
    [rescueId]
  );
  return result.rows[0];
}

function clampLimit(requested: number): number {
  if (requested === 0) {
    return DEFAULT_LIST_LIMIT;
  }
  if (requested > MAX_LIST_LIMIT) {
    throw new HandlerError('INVALID_ARGUMENT', `limit must be <= ${MAX_LIST_LIMIT}`);
  }
  return requested;
}

function parseCursor(raw: string): ListCursor {
  try {
    const decoded = Buffer.from(raw, 'base64').toString('utf8');
    const parsed = JSON.parse(decoded) as ListCursor;
    if (!parsed.createdAt || !parsed.rescueId) {
      throw new Error('missing fields');
    }
    return parsed;
  } catch {
    throw new HandlerError('INVALID_ARGUMENT', 'cursor is malformed');
  }
}

function encodeCursor(cursor: ListCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64');
}
