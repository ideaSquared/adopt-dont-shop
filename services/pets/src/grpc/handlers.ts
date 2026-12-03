// gRPC handler implementations for PetService.{Create, Get, List,
// Update, UpdateStatus, Delete}. Plain async functions over
// (deps, principal, request); the adapter (Phase 3.3c) wraps them in
// `(call, callback)` and maps HandlerError → grpc.status. Same
// pure-handler-plus-thin-adapter shape as service.auth /
// service.notifications.
//
// Discipline:
//   - State-changing handlers run their DB write + NATS event inside
//     @adopt-dont-shop/events.withTransaction so events only fire after
//     commit (publish-after-commit).
//   - UpdateStatus is the event-sourced command: it validates the
//     transition against the pure status-machine, writes the new
//     pets.status + appends a pet_status_transitions row in ONE
//     transaction, and publishes pets.statusChanged after commit.
//   - Permission gating uses @adopt-dont-shop/authz.requirePermission
//     scoped to the pet's rescue (rescue staff can only mutate their
//     own rescue's pets; super_admin bypasses).
//   - List is the public-ish browse path — pets.read, no rescue scope
//     unless the caller filters by rescue_id.

import { randomUUID } from 'node:crypto';

import { status as grpcStatus } from '@grpc/grpc-js';
import type { PoolClient } from 'pg';

import {
  fieldWriteGuard,
  hasPermission,
  requirePermission,
  resolveFieldAccessMap,
  type Principal,
} from '@adopt-dont-shop/authz';
import { withTransaction, type WithTransactionDeps } from '@adopt-dont-shop/events';
import {
  PETS_CREATE,
  PETS_DELETE,
  PETS_FAVORITERS_LIST_ANY,
  PETS_MANAGE_ANY,
  PETS_UPDATE,
  PETS_VIEW as PETS_READ,
  PLAN_LIMIT_REACHED,
  PLAN_LIMITS,
  isWithinPlanLimit,
  resolveEffectivePlan,
  type Permission,
  type RescueId,
} from '@adopt-dont-shop/lib.types';
import {
  PetsV1,
  type CreatePetRequest,
  type CreatePetResponse,
  type DeletePetRequest,
  type DeletePetResponse,
  type GetAdoptionsByTypeRequest,
  type GetAdoptionsByTypeResponse,
  type GetAdoptionTrendRequest,
  type GetAdoptionTrendResponse,
  type GetAdoptionImpactRequest,
  type GetAdoptionImpactResponse,
  type GetAdoptionStatsRequest,
  type GetAdoptionStatsResponse,
  type GetPetFacetsRequest,
  type GetPetFacetsResponse,
  type GetPetRequest,
  type GetPetResponse,
  type GetPetStatsRequest,
  type GetPetStatsResponse,
  type GetSearchSuggestionsRequest,
  type GetSearchSuggestionsResponse,
  type GetSimilarPetsRequest,
  type GetSimilarPetsResponse,
  type ListBreedsRequest,
  type ListBreedsResponse,
  type GetTopBreedsByAdoptionsRequest,
  type GetTopBreedsByAdoptionsResponse,
  type GetTopRescuesByAdoptionsRequest,
  type GetTopRescuesByAdoptionsResponse,
  type ListPetFavoritersRequest,
  type ListPetFavoritersResponse,
  type ListPetsRequest,
  type ListPetsResponse,
  type Pet,
  type PetStatusTransition,
  type UpdatePetRequest,
  type UpdatePetResponse,
  type UpdatePetStatusRequest,
  type UpdatePetStatusResponse,
} from '@adopt-dont-shop/proto';
import { isSafeImageUrl } from '@adopt-dont-shop/service-bootstrap';

import {
  ALL_PET_TYPES,
  ageGroupFromDb,
  ageGroupToDb,
  genderFromDb,
  genderToDb,
  sizeFromDb,
  sizeToDb,
  statusFromDb,
  statusToDb,
  typeFromDb,
  typeToDb,
  type PetStatusDb,
  type PetTypeDb,
  type PetGenderDb,
  type PetSizeDb,
  type PetAgeGroupDb,
} from './enum-map.js';
import { petActionTaken } from './audit.js';
import { escapeLikePattern } from './escape-like.js';
import type { RescueClient } from './rescue-client.js';
import { isLegalTransition } from './status-machine.js';

export type HandlerDeps = WithTransactionDeps & {
  // Source of truth for rescue status and staff membership (service.rescue).
  rescueClient: RescueClient;
};

export type HandlerErrorCode =
  | 'INVALID_ARGUMENT'
  | 'UNAUTHENTICATED'
  | 'PERMISSION_DENIED'
  | 'NOT_FOUND'
  | 'FAILED_PRECONDITION'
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

// --- Row shape (mirrors the columns the proto surfaces) --------------

export type PetRow = {
  pet_id: string;
  name: string;
  rescue_id: string | null;
  type: PetTypeDb;
  status: PetStatusDb;
  gender: PetGenderDb;
  size: PetSizeDb;
  age_group: PetAgeGroupDb;
  breed_id: string | null;
  secondary_breed_id: string | null;
  short_description: string | null;
  long_description: string | null;
  age_years: number | null;
  age_months: number | null;
  color: string | null;
  archived: boolean;
  featured: boolean;
  priority_listing: boolean;
  adoption_fee_minor: number | null;
  adoption_fee_currency: string | null;
  special_needs: boolean;
  house_trained: boolean;
  temperament: string[] | null;
  tags: string[] | null;
  // Persisted long-tail blob (image_urls, good_with_* the SPA sent,
  // vaccination_status, …) — the jsonb column added in migration 009.
  // rowToProto merges it UNDER the column-derived fields below so those win
  // on any overlap, and the gated note keys are stripped from it for
  // non-privileged readers (ADS-1155).
  extra_json: Record<string, unknown> | null;
  good_with_children: boolean | null;
  good_with_dogs: boolean | null;
  good_with_cats: boolean | null;
  good_with_small_animals: boolean | null;
  medical_notes: string | null;
  behavioral_notes: string | null;
  view_count: number;
  favorite_count: number;
  application_count: number;
  // Per-pet cap on open applications (migration 014). NULL = no cap.
  max_open_applications: number | null;
  available_since: Date | null;
  adopted_date: Date | null;
  created_at: Date;
  updated_at: Date;
  version: number;
};

export function rowToProto(row: PetRow, includeInternalNotes = true): Pet {
  const columnExtra = {
    color: row.color,
    goodWithChildren: row.good_with_children,
    goodWithDogs: row.good_with_dogs,
    goodWithCats: row.good_with_cats,
    goodWithSmallAnimals: row.good_with_small_animals,
    // Internal staff-only fields — omitted for public / adopter readers so
    // a rescue's medical / behavioural notes never reach the browse path.
    ...(includeInternalNotes
      ? { medicalNotes: row.medical_notes, behavioralNotes: row.behavioral_notes }
      : {}),
  };
  // Merge the persisted long-tail blob UNDER the column-derived fields so
  // columns win on overlap. Non-privileged readers get the gated note keys
  // stripped from the blob so nothing can leak through the merge (ADS-1155).
  const stored = isRecord(row.extra_json) ? row.extra_json : {};
  const safeStored = includeInternalNotes ? stored : withoutInternalNotes(stored);
  const extra = { ...safeStored, ...columnExtra };
  return {
    petId: row.pet_id,
    name: row.name,
    rescueId: row.rescue_id ?? undefined,
    type: typeFromDb(row.type),
    status: statusFromDb(row.status),
    gender: genderFromDb(row.gender),
    size: sizeFromDb(row.size),
    ageGroup: ageGroupFromDb(row.age_group),
    breedId: row.breed_id ?? undefined,
    secondaryBreedId: row.secondary_breed_id ?? undefined,
    shortDescription: row.short_description ?? undefined,
    longDescription: row.long_description ?? undefined,
    ageYears: row.age_years ?? undefined,
    ageMonths: row.age_months ?? undefined,
    color: row.color ?? undefined,
    archived: row.archived,
    featured: row.featured,
    priorityListing: row.priority_listing,
    adoptionFeeMinor: row.adoption_fee_minor ?? undefined,
    adoptionFeeCurrency: row.adoption_fee_currency ?? undefined,
    specialNeeds: row.special_needs,
    houseTrained: row.house_trained,
    temperamentJson: JSON.stringify(row.temperament ?? []),
    tagsJson: JSON.stringify(row.tags ?? []),
    extraJson: JSON.stringify(extra),
    viewCount: row.view_count,
    favoriteCount: row.favorite_count,
    applicationCount: row.application_count,
    // Staff-only: the cap is not part of the public / adopter projection.
    maxOpenApplications: includeInternalNotes
      ? (row.max_open_applications ?? undefined)
      : undefined,
    availableSince: row.available_since?.toISOString(),
    adoptedDate: row.adopted_date?.toISOString(),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export const PETS_SELECT = `
  pet_id, name, rescue_id, type, status, gender, size, age_group,
  breed_id, secondary_breed_id, short_description, long_description,
  age_years, age_months, color, archived, featured, priority_listing,
  adoption_fee_minor, adoption_fee_currency, special_needs, house_trained,
  temperament, tags, extra_json, good_with_children, good_with_dogs, good_with_cats,
  good_with_small_animals, medical_notes, behavioral_notes,
  view_count, favorite_count, application_count, max_open_applications, available_since,
  adopted_date, created_at, updated_at, version
`;

// Statuses a pet can hold that a public / adopter browse must NOT surface.
// Terminal or off-market states — archived pets are hidden separately.
const PUBLIC_HIDDEN_STATUSES = ['adopted', 'deceased', 'not_available'];

// A reader is "privileged" for a pet when they may see its internal notes
// and non-public statuses: platform admins (pets.read:any) and rescue staff
// viewing their OWN rescue's pet. Everyone else gets the public projection.
export function isPrivilegedReader(principal: Principal, rescueId: string | null): boolean {
  if (hasPermission(principal, PETS_READ_ANY)) {
    return true;
  }
  return rescueId !== null && principal.rescueId === rescueId;
}

// A non-privileged reader (anonymous / adopter / other-rescue staff) must not
// be able to tell a pet in a hidden status or an archived pet apart from one
// that never existed. getPet and getSimilarPets share this gate so their
// source-pet visibility can't drift into an existence oracle (ADS-1210).
export function isPetHiddenFrom(row: PetRow, privileged: boolean): boolean {
  return !privileged && (PUBLIC_HIDDEN_STATUSES.includes(row.status) || row.archived);
}

// --- Breed name resolution -------------------------------------------

// The rescue app knows a breed by NAME, but pets.pets stores breed_id. The
// service owns pets.breeds, so it resolves the name here, matched on the
// pet's species (the same name can exist for several species) and
// case-insensitively. An explicit id wins and skips the lookup. A name that
// matches no breed is the caller's mistake, so it is INVALID_ARGUMENT rather
// than a silently-null breed. Returns undefined when neither is supplied.
//
// `storedName` is the free-text breed already saved on the pet (extra_json).
// Pets saved before names were validated can hold one that is not in the
// catalogue, and the rescue app re-sends it on every save. Re-sending exactly
// what is already stored is not a change, so it is accepted and the breed
// column is left alone (undefined) instead of failing the whole edit.
async function resolveBreedId(
  deps: HandlerDeps,
  species: PetTypeDb,
  id: string | undefined,
  name: string | undefined,
  storedName?: unknown
): Promise<string | undefined> {
  if (id !== undefined || name === undefined) {
    return id;
  }
  const { rows } = await deps.pool.query<{ breed_id: string }>(
    `SELECT breed_id FROM pets.breeds WHERE species = $1 AND lower(name) = lower($2)`,
    [species, name]
  );
  if (rows[0]) {
    return rows[0].breed_id;
  }
  if (typeof storedName === 'string' && storedName.toLowerCase() === name.toLowerCase()) {
    return undefined;
  }
  throw new HandlerError('INVALID_ARGUMENT', `unknown breed '${name}' for species '${species}'`);
}

// --- Create ----------------------------------------------------------

export async function createPet(
  deps: HandlerDeps,
  principal: Principal,
  req: CreatePetRequest
): Promise<CreatePetResponse> {
  if (!req.name) {
    throw new HandlerError('INVALID_ARGUMENT', 'name is required');
  }
  // Staff list pets under their own rescue unless they name one; a caller
  // with no rescue of their own (super_admin) must name it.
  const rescueId = req.rescueId || principal.rescueId;
  if (!rescueId) {
    throw new HandlerError('INVALID_ARGUMENT', 'rescue_id is required');
  }
  if (req.type === PetsV1.PetType.PET_TYPE_UNSPECIFIED) {
    throw new HandlerError('INVALID_ARGUMENT', 'type is required');
  }

  // pets.create scoped to the target rescue. super_admin bypasses.
  if (!requirePermission(principal, PETS_CREATE, { rescueId: rescueId as RescueId })) {
    throw new HandlerError('PERMISSION_DENIED', `'${PETS_CREATE}' required for this rescue`);
  }
  const rescuePlan = await assertRescueMayWrite(deps, principal, rescueId);

  const extra = canonicalImageList(parseExtraObject(req.extraJson));
  assertSafeImageUrls(extra);
  if (req.maxOpenApplications !== undefined) {
    assertValidApplicationCap(req.maxOpenApplications);
    assertMayWriteApplicationCap(principal);
  }

  const species = typeToDb(req.type);
  const breedId = await resolveBreedId(deps, species, req.breedId, req.breedName);
  const secondaryBreedId = await resolveBreedId(
    deps,
    species,
    req.secondaryBreedId,
    req.secondaryBreedName
  );

  const petId = randomUUID();
  let inserted: PetRow | undefined;

  await withTransaction(deps, async ({ client, publish }) => {
    await assertActivePetSlotAvailable(client, rescuePlan, rescueId);
    const result = await client.query<PetRow>(
      `
      INSERT INTO pets.pets (
        pet_id, name, rescue_id, type, gender, size, age_group, status,
        breed_id, secondary_breed_id, short_description, long_description,
        age_years, age_months, adoption_fee_minor, adoption_fee_currency,
        special_needs, house_trained, temperament, tags, extra_json,
        max_open_applications,
        view_count, favorite_count, application_count, version,
        created_at, updated_at, created_by, available_since
      )
      VALUES (
        $1, $2, $3, $4, $5, $6, $7, 'available',
        $8, $9, $10, $11,
        $12, $13, $14, $15,
        $16, $17, $18::text[], $19::text[], $21::jsonb,
        $22,
        0, 0, 0, 0,
        now(), now(), $20, now()
      )
      RETURNING ${PETS_SELECT}
      `,
      [
        petId,
        req.name,
        rescueId,
        typeToDb(req.type),
        genderToDb(req.gender),
        sizeToDb(req.size),
        ageGroupToDb(req.ageGroup),
        breedId ?? null,
        secondaryBreedId ?? null,
        req.shortDescription ?? null,
        req.longDescription ?? null,
        req.ageYears ?? null,
        req.ageMonths ?? null,
        req.adoptionFeeMinor ?? null,
        req.adoptionFeeCurrency ?? 'GBP',
        req.specialNeeds,
        req.houseTrained,
        parseJsonArray(req.temperamentJson),
        parseJsonArray(req.tagsJson),
        principal.userId,
        JSON.stringify(extra),
        req.maxOpenApplications ?? null,
      ]
    );
    inserted = result.rows[0];
    if (req.maxOpenApplications !== undefined) {
      publish(
        petActionTaken(randomUUID(), {
          action: 'updateApplicationCap',
          petId,
          actorUserId: principal.userId,
          details: { rescueId, previous: null, current: req.maxOpenApplications },
        })
      );
    }

    publish({
      type: 'pets.created',
      id: `pets.created.${petId}`,
      // The descriptions are what service.moderation's pets.created scanner checks.
      payload: {
        petId,
        rescueId,
        type: typeToDb(req.type),
        shortDescription: req.shortDescription ?? null,
        longDescription: req.longDescription ?? null,
      },
    });
  });

  if (!inserted) {
    throw new HandlerError('INTERNAL', 'insert returned no rows');
  }
  return { pet: rowToProto(inserted) };
}

// --- Get -------------------------------------------------------------

export async function getPet(
  deps: HandlerDeps,
  principal: Principal | null,
  req: GetPetRequest
): Promise<GetPetResponse> {
  if (!req.petId) {
    throw new HandlerError('INVALID_ARGUMENT', 'pet_id is required');
  }
  // Anonymous (null principal) is allowed — logged-out visitors browse the
  // public catalogue. An authenticated caller must still hold pets.read.
  if (principal !== null && !hasPermission(principal, PETS_READ)) {
    throw new HandlerError('PERMISSION_DENIED', `'${PETS_READ}' required`);
  }

  const row = await fetchPet(deps, req.petId);
  if (!row) {
    throw new HandlerError('NOT_FOUND', `pet ${req.petId} not found`);
  }

  // Non-privileged readers (anonymous / adopter, or staff of another rescue)
  // can't see a pet in a hidden status or one that's archived — treat it as
  // not found rather than leaking its existence, and strip internal notes.
  const privileged = principal !== null && isPrivilegedReader(principal, row.rescue_id);
  if (isPetHiddenFrom(row, privileged)) {
    throw new HandlerError('NOT_FOUND', `pet ${req.petId} not found`);
  }
  return { pet: rowToProto(row, privileged) };
}

// --- List ------------------------------------------------------------

type ListCursor = { createdAt: string; petId: string };

const DEFAULT_LIST_LIMIT = 20;
const MAX_LIST_LIMIT = 100;

// Allowlisted sort columns — never interpolate a caller-supplied column
// name into SQL. Anything unknown falls back to created_at. pet_id is
// always appended as a deterministic tie-breaker.
const SORT_COLUMNS: Record<string, string> = {
  created_at: 'created_at',
  updated_at: 'updated_at',
  name: 'name',
};

function buildOrderBy(sortBy: string | undefined, sortOrder: string | undefined): string {
  const column = (sortBy && SORT_COLUMNS[sortBy]) ?? 'created_at';
  const direction = sortOrder && sortOrder.toUpperCase() === 'ASC' ? 'ASC' : 'DESC';
  return `ORDER BY ${column} ${direction}, pet_id DESC`;
}

export async function listPets(
  deps: HandlerDeps,
  principal: Principal | null,
  req: ListPetsRequest
): Promise<ListPetsResponse> {
  // Anonymous (null principal) is allowed — logged-out visitors browse the
  // public catalogue. An authenticated caller must still hold pets.read.
  if (principal !== null && !hasPermission(principal, PETS_READ)) {
    throw new HandlerError('PERMISSION_DENIED', `'${PETS_READ}' required`);
  }

  // Resolve rescue scope, mirroring getPetStats. Rescue-bound staff are
  // pinned to their own rescue and CANNOT read another rescue's pets by
  // passing rescueIdFilter. pets.read:any (admin) may target any rescue or
  // all. Anonymous / adopter callers (no rescueId, no :any) browse the
  // catalogue and may optionally narrow to a single rescue.
  let rescueScope: string | undefined;
  if (principal !== null && !hasPermission(principal, PETS_READ_ANY) && principal.rescueId) {
    rescueScope = principal.rescueId;
  } else {
    rescueScope = req.rescueIdFilter ? req.rescueIdFilter : undefined;
  }

  // Privileged readers (admins / rescue staff, pinned above to their own
  // rescue) see every status; anonymous / adopter browse hides terminal and
  // archived pets and never receives internal notes.
  const privileged =
    principal !== null &&
    (hasPermission(principal, PETS_READ_ANY) || principal.rescueId !== undefined);

  const limit = clampLimit(req.limit);
  // Page mode (offset + total count) when the caller asks for a 1-based
  // page; otherwise the default keyset/cursor mode. The two never mix.
  const pageNum = req.page ?? 0;
  const usePageMode = pageNum > 0;
  const cursor = !usePageMode && req.cursor ? parseCursor(req.cursor) : undefined;

  const where: string[] = ['deleted_at IS NULL'];
  const params: unknown[] = [];
  let n = 1;

  if (
    req.statusFilter !== undefined &&
    req.statusFilter !== PetsV1.PetStatus.PET_STATUS_UNSPECIFIED
  ) {
    where.push(`status = $${n}`);
    params.push(statusToDb(req.statusFilter));
    n++;
  }
  if (req.typeFilter !== undefined && req.typeFilter !== PetsV1.PetType.PET_TYPE_UNSPECIFIED) {
    where.push(`type = $${n}`);
    params.push(typeToDb(req.typeFilter));
    n++;
  }
  if (req.sizeFilter !== undefined && req.sizeFilter !== PetsV1.PetSize.PET_SIZE_UNSPECIFIED) {
    where.push(`size = $${n}`);
    params.push(sizeToDb(req.sizeFilter));
    n++;
  }
  if (rescueScope) {
    where.push(`rescue_id = $${n}`);
    params.push(rescueScope);
    n++;
  }
  if (req.featuredFilter) {
    where.push(`featured = $${n}`);
    params.push(true);
    n++;
  }
  if (req.search) {
    // Full-text over the trigger-maintained, GIN-indexed search_vector.
    where.push(`search_vector @@ websearch_to_tsquery('english', $${n})`);
    params.push(req.search);
    n++;
  }
  if (req.breed) {
    // Breed is a free-text field; match the breeds catalogue by name.
    // Escape LIKE wildcards so a literal % or _ can't be used to
    // enumerate the catalogue or broaden the match (ADS-1349).
    where.push(`breed_id IN (SELECT breed_id FROM pets.breeds WHERE name ILIKE $${n})`);
    params.push(`%${escapeLikePattern(req.breed)}%`);
    n++;
  }
  if (
    req.genderFilter !== undefined &&
    req.genderFilter !== PetsV1.PetGender.PET_GENDER_UNSPECIFIED
  ) {
    where.push(`gender = $${n}`);
    params.push(genderToDb(req.genderFilter));
    n++;
  }
  if (
    req.ageGroupFilter !== undefined &&
    req.ageGroupFilter !== PetsV1.PetAgeGroup.PET_AGE_GROUP_UNSPECIFIED
  ) {
    where.push(`age_group = $${n}`);
    params.push(ageGroupToDb(req.ageGroupFilter));
    n++;
  }
  if (!privileged) {
    const placeholders = PUBLIC_HIDDEN_STATUSES.map(() => `$${n++}`).join(', ');
    where.push(`status NOT IN (${placeholders})`);
    params.push(...PUBLIC_HIDDEN_STATUSES);
    where.push('archived = false');
  }
  // Page mode: offset pagination + a COUNT so the dashboard can render page
  // numbers. sortBy/sortOrder are honoured (allowlisted). The filters above
  // are shared with cursor mode, so `where`/`params` already hold them.
  if (usePageMode) {
    const whereSql = where.join(' AND ');
    const countResult = await deps.pool.query<{ count: string }>(
      `SELECT COUNT(*) FROM pets.pets WHERE ${whereSql}`,
      params
    );
    const total = Number(countResult.rows[0].count);
    const offset = (pageNum - 1) * limit;
    const result = await deps.pool.query<PetRow>(
      `
      SELECT ${PETS_SELECT} FROM pets.pets
      WHERE ${whereSql}
      ${buildOrderBy(req.sortBy, req.sortOrder)}
      LIMIT $${n} OFFSET $${n + 1}
      `,
      [...params, limit, offset]
    );
    return {
      pets: result.rows.map(row => rowToProto(row, privileged)),
      nextCursor: undefined,
      total,
    };
  }

  // Cursor mode (default): keyset pagination, fixed order, no total.
  if (cursor) {
    where.push(`(created_at, pet_id) < ($${n}, $${n + 1})`);
    params.push(new Date(cursor.createdAt));
    params.push(cursor.petId);
    n += 2;
  }

  const result = await deps.pool.query<PetRow>(
    `
    SELECT ${PETS_SELECT} FROM pets.pets
    WHERE ${where.join(' AND ')}
    ORDER BY created_at DESC, pet_id DESC
    LIMIT $${n}
    `,
    [...params, limit + 1]
  );

  const hasMore = result.rows.length > limit;
  const pageRows = hasMore ? result.rows.slice(0, limit) : result.rows;
  const last = pageRows[pageRows.length - 1];
  const nextCursor =
    hasMore && last
      ? encodeCursor({ createdAt: last.created_at.toISOString(), petId: last.pet_id })
      : undefined;

  return { pets: pageRows.map(row => rowToProto(row, privileged)), nextCursor };
}

// --- ListBreeds ------------------------------------------------------

export async function listBreeds(
  deps: HandlerDeps,
  principal: Principal | null,
  req: ListBreedsRequest
): Promise<ListBreedsResponse> {
  // Public reference data — anonymous browse needs breed filter options.
  if (principal !== null && !hasPermission(principal, PETS_READ)) {
    throw new HandlerError('PERMISSION_DENIED', `'${PETS_READ}' required`);
  }

  const species = req.species?.trim();
  if (species) {
    if (!(ALL_PET_TYPES as readonly string[]).includes(species)) {
      throw new HandlerError('INVALID_ARGUMENT', `unknown species '${species}'`);
    }
    const { rows } = await deps.pool.query<{ name: string }>(
      `SELECT name FROM pets.breeds WHERE species = $1 ORDER BY name ASC`,
      [species]
    );
    return { breeds: rows.map(row => row.name) };
  }

  const { rows } = await deps.pool.query<{ name: string }>(
    `SELECT DISTINCT name FROM pets.breeds ORDER BY name ASC`
  );
  return { breeds: rows.map(row => row.name) };
}

// --- GetSimilarPets --------------------------------------------------

const DEFAULT_SIMILAR_LIMIT = 6;
const MAX_SIMILAR_LIMIT = 24;

export async function getSimilarPets(
  deps: HandlerDeps,
  principal: Principal | null,
  req: GetSimilarPetsRequest
): Promise<GetSimilarPetsResponse> {
  if (!req.petId) {
    throw new HandlerError('INVALID_ARGUMENT', 'pet_id is required');
  }
  // Public — the pet detail page shows "similar pets" to anonymous visitors.
  // The query below is already an available + non-archived public projection.
  if (principal !== null && !hasPermission(principal, PETS_READ)) {
    throw new HandlerError('PERMISSION_DENIED', `'${PETS_READ}' required`);
  }

  const source = await fetchPet(deps, req.petId);
  if (!source) {
    throw new HandlerError('NOT_FOUND', `pet ${req.petId} not found`);
  }

  // Apply the same source-pet visibility gate as getPet: a non-privileged
  // reader must not learn that a hidden/archived pet still exists via a
  // populated similar-pets list where getPet returns NOT_FOUND (ADS-1210).
  const privileged = principal !== null && isPrivilegedReader(principal, source.rescue_id);
  if (isPetHiddenFrom(source, privileged)) {
    throw new HandlerError('NOT_FOUND', `pet ${req.petId} not found`);
  }

  const limit =
    req.limit && req.limit > 0 ? Math.min(req.limit, MAX_SIMILAR_LIMIT) : DEFAULT_SIMILAR_LIMIT;

  // Same type, available + visible, excluding the source pet. A shared
  // breed ranks a candidate first; recency breaks ties. Public projection
  // only — recommendations never surface hidden or archived listings.
  const { rows } = await deps.pool.query<PetRow>(
    `
    SELECT ${PETS_SELECT} FROM pets.pets
    WHERE deleted_at IS NULL
      AND pet_id <> $1
      AND type = $2
      AND status = 'available'
      AND archived = false
    ORDER BY (breed_id IS NOT DISTINCT FROM $3) DESC,
             available_since DESC NULLS LAST, created_at DESC
    LIMIT $4
    `,
    [source.pet_id, source.type, source.breed_id ?? null, limit]
  );

  return { pets: rows.map(row => rowToProto(row, false)) };
}

// --- Update ----------------------------------------------------------

export async function updatePet(
  deps: HandlerDeps,
  principal: Principal,
  req: UpdatePetRequest
): Promise<UpdatePetResponse> {
  if (!req.petId) {
    throw new HandlerError('INVALID_ARGUMENT', 'pet_id is required');
  }

  const existing = await fetchPet(deps, req.petId);
  if (!existing) {
    throw new HandlerError('NOT_FOUND', `pet ${req.petId} not found`);
  }
  assertRescueScopedUpdate(principal, existing);
  await assertRescueMayWrite(deps, principal, existing.rescue_id);

  // Featuring a pet is a platform decision (admins today, paid slots later), so it is
  // field-guarded on top of the rescue-scoped update permission.
  if (req.featured !== undefined) {
    const check = fieldWriteGuard(
      { featured: req.featured },
      resolveFieldAccessMap('pets', principal.roles)
    );
    if (!check.allowed) {
      throw new HandlerError(
        'PERMISSION_DENIED',
        `cannot write field(s): ${check.blockedFields.join(', ')}`
      );
    }
  }

  const capChange = resolveApplicationCapChange(principal, req);

  // Build the SET clause from the supplied optional fields only.
  const sets: string[] = [];
  const params: unknown[] = [];
  let n = 1;
  const set = (col: string, val: unknown): void => {
    sets.push(`${col} = $${n}`);
    params.push(val);
    n++;
  };

  if (req.name !== undefined) {
    set('name', req.name);
  }
  if (req.shortDescription !== undefined) {
    set('short_description', req.shortDescription);
  }
  if (req.longDescription !== undefined) {
    set('long_description', req.longDescription);
  }
  if (req.gender !== undefined) {
    set('gender', genderToDb(req.gender));
  }
  if (req.size !== undefined) {
    set('size', sizeToDb(req.size));
  }
  if (req.ageGroup !== undefined) {
    set('age_group', ageGroupToDb(req.ageGroup));
  }
  const storedExtra = isRecord(existing.extra_json) ? existing.extra_json : {};
  const breedId = await resolveBreedId(
    deps,
    existing.type,
    req.breedId,
    req.breedName,
    storedExtra.breed
  );
  if (breedId !== undefined) {
    set('breed_id', breedId);
  }
  const secondaryBreedId = await resolveBreedId(
    deps,
    existing.type,
    req.secondaryBreedId,
    req.secondaryBreedName,
    storedExtra.secondary_breed ?? storedExtra.secondaryBreed
  );
  if (secondaryBreedId !== undefined) {
    set('secondary_breed_id', secondaryBreedId);
  }
  if (req.adoptionFeeMinor !== undefined) {
    set('adoption_fee_minor', req.adoptionFeeMinor);
  }
  if (req.adoptionFeeCurrency !== undefined) {
    set('adoption_fee_currency', req.adoptionFeeCurrency);
  }
  if (req.specialNeeds !== undefined) {
    set('special_needs', req.specialNeeds);
  }
  if (req.houseTrained !== undefined) {
    set('house_trained', req.houseTrained);
  }
  if (req.featured !== undefined) {
    set('featured', req.featured);
  }
  if (req.archived !== undefined) {
    set('archived', req.archived);
  }
  if (req.priorityListing !== undefined) {
    set('priority_listing', req.priorityListing);
  }
  if (req.temperamentJson !== undefined) {
    set('temperament', parseJsonArray(req.temperamentJson));
  }
  if (req.tagsJson !== undefined) {
    set('tags', parseJsonArray(req.tagsJson));
  }
  if (capChange.kind === 'set') {
    set('max_open_applications', capChange.value);
  }
  if (capChange.kind === 'clear') {
    sets.push('max_open_applications = NULL');
  }
  if (req.extraJson !== undefined) {
    // The gateway sends the whole (read-merged) blob, so replace wholesale
    // — mirroring the proto's "JSON blobs replace wholesale when present".
    // ::jsonb keeps the text param out of pg's array-literal path (ADS-1155).
    const extra = canonicalImageList(parseExtraObject(req.extraJson));
    assertSafeImageUrls(extra);
    sets.push(`extra_json = $${n}::jsonb`);
    params.push(JSON.stringify(extra));
    n++;
  }

  if (sets.length === 0) {
    // Nothing to change — return the current row without a write.
    return { pet: rowToProto(existing) };
  }

  set('updated_by', principal.userId);
  sets.push('updated_at = now()');
  sets.push('version = version + 1');

  let updated: PetRow | undefined;
  await withTransaction(deps, async ({ client, publish }) => {
    const result = await client.query<PetRow>(
      `UPDATE pets.pets SET ${sets.join(', ')} WHERE pet_id = $${n} RETURNING ${PETS_SELECT}`,
      [...params, req.petId]
    );
    updated = result.rows[0];
    if (!updated) {
      throw new HandlerError('INTERNAL', 'update returned no rows');
    }
    // Deterministic idempotency key: aggregateId + the post-write version.
    // A retried publish for the same write dedups in JetStream (vs. a
    // Date.now() suffix, which minted a fresh id on every retry).
    publish({
      type: 'pets.updated',
      id: `pets.updated.${req.petId}.${updated.version}`,
      // type / breed let consumers that keep a copy (service.applications' list search columns)
      // stay current without calling back.
      payload: {
        petId: req.petId,
        rescueId: existing.rescue_id,
        type: updated.type,
        breed: storedBreedName(updated),
        // Lets consumers keep only the latest edit when events arrive out of order.
        version: updated.version,
      },
    });
    const previousCap = existing.max_open_applications;
    const currentCap = updated.max_open_applications;
    if (capChange.kind !== 'none' && previousCap !== currentCap) {
      publish(
        petActionTaken(String(updated.version), {
          action: 'updateApplicationCap',
          petId: req.petId,
          actorUserId: principal.userId,
          details: { rescueId: existing.rescue_id, previous: previousCap, current: currentCap },
        })
      );
    }
  });

  if (!updated) {
    throw new HandlerError('INTERNAL', 'update returned no rows');
  }
  return { pet: rowToProto(updated) };
}

type ApplicationCapChange = { kind: 'none' } | { kind: 'clear' } | { kind: 'set'; value: number };

// Validates and field-guards the cap part of an UpdatePet request (all before any SQL).
function resolveApplicationCapChange(
  principal: Principal,
  req: UpdatePetRequest
): ApplicationCapChange {
  const clear = req.clearMaxOpenApplications === true;
  if (clear && req.maxOpenApplications !== undefined) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      'max_open_applications and clear_max_open_applications are mutually exclusive'
    );
  }
  if (clear) {
    assertMayWriteApplicationCap(principal);
    return { kind: 'clear' };
  }
  if (req.maxOpenApplications === undefined) {
    return { kind: 'none' };
  }
  assertValidApplicationCap(req.maxOpenApplications);
  assertMayWriteApplicationCap(principal);
  return { kind: 'set', value: req.maxOpenApplications };
}

// Mirrors the pets.max_open_applications CHECK (> 0) so a bad value is INVALID_ARGUMENT,
// not a constraint-violation INTERNAL.
function assertValidApplicationCap(value: number): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new HandlerError('INVALID_ARGUMENT', 'max_open_applications must be a positive integer');
  }
}

function assertMayWriteApplicationCap(principal: Principal): void {
  const check = fieldWriteGuard(
    { maxOpenApplications: true },
    resolveFieldAccessMap('pets', principal.roles)
  );
  if (!check.allowed) {
    throw new HandlerError(
      'PERMISSION_DENIED',
      `cannot write field(s): ${check.blockedFields.join(', ')}`
    );
  }
}

// The free-text breed name the pet shows, kept in extra_json (the row holds only breed ids).
function storedBreedName(row: PetRow): string | null {
  const breed = isRecord(row.extra_json) ? row.extra_json.breed : undefined;
  return typeof breed === 'string' && breed.trim() !== '' ? breed.trim() : null;
}

// --- UpdateStatus (event-sourced command) ----------------------------

export async function updatePetStatus(
  deps: HandlerDeps,
  principal: Principal,
  req: UpdatePetStatusRequest
): Promise<UpdatePetStatusResponse> {
  if (!req.petId) {
    throw new HandlerError('INVALID_ARGUMENT', 'pet_id is required');
  }
  if (req.toStatus === PetsV1.PetStatus.PET_STATUS_UNSPECIFIED) {
    throw new HandlerError('INVALID_ARGUMENT', 'to_status is required');
  }

  const existing = await fetchPet(deps, req.petId);
  if (!existing) {
    throw new HandlerError('NOT_FOUND', `pet ${req.petId} not found`);
  }
  assertRescueScopedUpdate(principal, existing);
  const rescuePlan = await assertRescueMayWrite(deps, principal, existing.rescue_id);

  const toStatus = statusToDb(req.toStatus);

  // Fast-fail on an obviously-illegal transition before opening a
  // transaction. This read is unlocked, so the authoritative re-validation
  // happens against the locked row inside withTransaction below.
  if (!isLegalTransition(existing.status, toStatus)) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      `illegal status transition ${existing.status} → ${toStatus}`
    );
  }

  const transitionId = randomUUID();
  let updated: PetRow | undefined;
  let fromStatus: PetStatusDb = existing.status;

  await withTransaction(deps, async ({ client, publish }) => {
    // 0. Lock the row and re-read the authoritative status INSIDE the
    //    transaction. The pre-transaction fetchPet read is unlocked, so two
    //    concurrent transitions could both validate against the same stale
    //    `from` status and both write. Locking + re-validating here serialises
    //    them: the loser sees the winner's committed status and is rejected.
    const locked = await client.query<{ status: PetStatusDb }>(
      `SELECT status FROM pets.pets WHERE pet_id = $1 AND deleted_at IS NULL FOR UPDATE`,
      [req.petId]
    );
    const lockedRow = locked.rows[0];
    if (!lockedRow) {
      throw new HandlerError('NOT_FOUND', `pet ${req.petId} not found`);
    }
    fromStatus = lockedRow.status;
    if (!isLegalTransition(fromStatus, toStatus)) {
      throw new HandlerError(
        'INVALID_ARGUMENT',
        `illegal status transition ${fromStatus} → ${toStatus}`
      );
    }
    // Re-listing a pet that no longer counted takes a slot on the plan.
    if (existing.rescue_id && !countsTowardsPlan(fromStatus) && countsTowardsPlan(toStatus)) {
      await assertActivePetSlotAvailable(client, rescuePlan, existing.rescue_id);
    }

    // 1. Append the transition row (the event log).
    await client.query(
      `
      INSERT INTO pets.pet_status_transitions (
        transition_id, pet_id, from_status, to_status,
        transitioned_at, transitioned_by, reason
      )
      VALUES ($1, $2, $3, $4, now(), $5, $6)
      `,
      [transitionId, req.petId, fromStatus, toStatus, principal.userId, req.reason ?? null]
    );

    // 2. Denormalise the new status onto the pet row. adopted_date /
    //    available_since are stamped as the lifecycle dictates.
    const result = await client.query<PetRow>(
      `
      UPDATE pets.pets
      SET status = $1::pet_status,
          adopted_date = CASE WHEN $1::pet_status = 'adopted' THEN now() ELSE adopted_date END,
          available_since = CASE WHEN $1::pet_status = 'available' THEN now() ELSE available_since END,
          updated_at = now(), updated_by = $2, version = version + 1
      WHERE pet_id = $3
      RETURNING ${PETS_SELECT}
      `,
      [toStatus, principal.userId, req.petId]
    );
    updated = result.rows[0];

    publish({
      type: 'pets.statusChanged',
      id: `pets.statusChanged.${transitionId}`,
      payload: {
        petId: req.petId,
        rescueId: existing.rescue_id,
        fromStatus,
        toStatus,
        reason: req.reason ?? null,
      },
    });
    publish(
      petActionTaken(transitionId, {
        action: 'updateStatus',
        petId: req.petId,
        actorUserId: principal.userId,
        details: {
          rescueId: existing.rescue_id,
          fromStatus,
          toStatus,
          reason: req.reason ?? null,
        },
      })
    );
  });

  if (!updated) {
    throw new HandlerError('INTERNAL', 'status update returned no rows');
  }

  const transition: PetStatusTransition = {
    transitionId,
    petId: req.petId,
    fromStatus: statusFromDb(fromStatus),
    toStatus: req.toStatus,
    transitionedAt: new Date().toISOString(),
    transitionedBy: principal.userId,
    reason: req.reason,
  };
  return { pet: rowToProto(updated), transition };
}

// --- Delete (soft) ---------------------------------------------------

// The gateway enforces the same cap on DELETE /api/v1/pets/:id.
const PET_DELETION_REASON_MAX_LENGTH = 500;

// Trimmed reason, or null when it is missing or blank.
const normaliseDeletionReason = (reason: string | undefined): string | null => {
  const trimmed = reason?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
};

export async function deletePet(
  deps: HandlerDeps,
  principal: Principal,
  req: DeletePetRequest
): Promise<DeletePetResponse> {
  if (!req.petId) {
    throw new HandlerError('INVALID_ARGUMENT', 'pet_id is required');
  }
  const reason = normaliseDeletionReason(req.reason);
  if (reason !== null && reason.length > PET_DELETION_REASON_MAX_LENGTH) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      `reason must be at most ${PET_DELETION_REASON_MAX_LENGTH} characters`
    );
  }

  const existing = await fetchPet(deps, req.petId);
  if (!existing) {
    throw new HandlerError('NOT_FOUND', `pet ${req.petId} not found`);
  }
  if (!isPermittedRescueMutation(principal, PETS_DELETE, existing)) {
    throw new HandlerError('PERMISSION_DENIED', `'${PETS_DELETE}' required for this rescue`);
  }
  await assertRescueMayWrite(deps, principal, existing.rescue_id);

  await withTransaction(deps, async ({ client, publish }) => {
    await client.query(
      `UPDATE pets.pets
          SET deleted_at = now(), updated_at = now(), updated_by = $1, deletion_reason = $2
        WHERE pet_id = $3`,
      [principal.userId, reason, req.petId]
    );
    publish({
      type: 'pets.deleted',
      id: `pets.deleted.${req.petId}`,
      payload: { petId: req.petId, rescueId: existing.rescue_id },
    });
    publish(
      petActionTaken(randomUUID(), {
        action: 'delete',
        petId: req.petId,
        actorUserId: principal.userId,
        details: { rescueId: existing.rescue_id, reason },
      })
    );
  });

  return { deleted: true };
}

// --- Helpers ---------------------------------------------------------

export async function fetchPet(deps: HandlerDeps, petId: string): Promise<PetRow | undefined> {
  const result = await deps.pool.query<PetRow>(
    `SELECT ${PETS_SELECT} FROM pets.pets WHERE pet_id = $1 AND deleted_at IS NULL`,
    [petId]
  );
  return result.rows[0];
}

// Rescue-scoped pet writes must be backed by the rescue service, not by the
// principal alone. The principal's rescueId is stamped by the gateway from a
// cached membership lookup, so it outlives a staff removal; and nothing in it
// says whether the rescue is verified. So for every rescue-bound writer we
// ask service.rescue (source of truth) that
//   - the rescue is VERIFIED (Get answers NOT_FOUND for pending, suspended,
//     rejected and inactive rescues to a caller without rescues.read), and
//   - the caller is still an active staff member of it.
// Platform callers (super_admin, pets.manage:any) are not rescue-bound and
// skip the check. Orphan pets (no rescue) have no rescue to ask about.
//
// Returns the rescue's plan for a rescue-bound caller, so the callers that add
// an active pet can enforce the plan limit; undefined when the check was
// skipped, which also exempts platform callers from the limit.
async function assertRescueMayWrite(
  deps: HandlerDeps,
  principal: Principal,
  rescueId: string | null | undefined
): Promise<RescuePlanState | undefined> {
  if (!rescueId) {
    return undefined;
  }
  if (principal.roles.includes('super_admin') || hasPermission(principal, PETS_MANAGE_ANY)) {
    return undefined;
  }

  // Both lookups run together so the worst case is one call's time budget, not
  // two (the gateway gives the whole pet mutation about 5s).
  const [rescueResult, staffResult] = await Promise.allSettled([
    deps.rescueClient.getRescue({ rescueId }),
    deps.rescueClient.listStaffMembers({ rescueId }),
  ]);
  if (rescueResult.status === 'rejected') {
    if ((rescueResult.reason as { code?: number }).code === grpcStatus.NOT_FOUND) {
      throw new HandlerError('PERMISSION_DENIED', `rescue ${rescueId} is not verified`);
    }
    throw new HandlerError('INTERNAL', 'failed to verify rescue status');
  }
  if (staffResult.status === 'rejected') {
    throw new HandlerError('INTERNAL', 'failed to verify rescue membership');
  }
  const staff = staffResult.value;
  if (!staff.staffMembers.some(member => member.userId === principal.userId)) {
    throw new HandlerError('PERMISSION_DENIED', `not a staff member of rescue ${rescueId}`);
  }
  const rescue = rescueResult.value.rescue;
  return { plan: rescue?.plan, planExpiresAt: rescue?.planExpiresAt };
}

type RescuePlanState = { plan: string | undefined; planExpiresAt: string | undefined };

// Pets in these statuses are off the books and do not use a plan slot.
const PLAN_EXEMPT_STATUSES: ReadonlyArray<PetStatusDb> = ['adopted', 'deceased', 'not_available'];

const countsTowardsPlan = (petStatus: PetStatusDb): boolean =>
  !PLAN_EXEMPT_STATUSES.includes(petStatus);

// Refuses to add one more active pet when the rescue's plan is full. Existing
// pets over the limit are left alone: only additions are blocked. The advisory
// lock serialises additions per rescue, so two concurrent ones cannot both
// read a count that is one below the limit.
async function assertActivePetSlotAvailable(
  client: PoolClient,
  rescuePlan: RescuePlanState | undefined,
  rescueId: string
): Promise<void> {
  if (!rescuePlan) {
    return;
  }
  const plan = resolveEffectivePlan(rescuePlan.plan, rescuePlan.planExpiresAt, new Date());
  const limit = PLAN_LIMITS[plan].maxActivePets;
  if (limit === null) {
    return;
  }
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`plan-pets:${rescueId}`]);
  const { rows } = await client.query<{ active_count: number }>(
    `SELECT count(*)::int AS active_count
       FROM pets.pets
      WHERE rescue_id = $1 AND deleted_at IS NULL AND status <> ALL($2::pet_status[])`,
    [rescueId, PLAN_EXEMPT_STATUSES]
  );
  if (!isWithinPlanLimit(limit, rows[0]?.active_count ?? 0)) {
    throw new HandlerError('FAILED_PRECONDITION', PLAN_LIMIT_REACHED.active_pets);
  }
}

// A pet with no rescue_id (legacy/orphan) can only be mutated by
// super_admin — requirePermission with an undefined scope rescueId
// degrades to a plain permission check, which would wrongly let any
// pets.update holder through, so we gate the no-rescue case explicitly.
function assertRescueScopedUpdate(principal: Principal, row: PetRow): void {
  if (!isPermittedRescueMutation(principal, PETS_UPDATE, row)) {
    throw new HandlerError('PERMISSION_DENIED', `'${PETS_UPDATE}' required for this rescue`);
  }
}

// Gate a mutation on a pet's rescue scope. Orphan pets (no rescue_id)
// have no scope to check against, so requirePermission would let any
// holder of the permission through — we restrict those to super_admin.
function isPermittedRescueMutation(
  principal: Principal,
  permission: Permission,
  row: PetRow
): boolean {
  // Platform admins (pets.manage:any) mutate pets across every rescue —
  // the write-side counterpart of pets.read:any. super_admin still bypasses
  // everything below.
  if (hasPermission(principal, PETS_MANAGE_ANY)) {
    return true;
  }
  if (!row.rescue_id) {
    return principal.roles.includes('super_admin');
  }
  return requirePermission(principal, permission, { rescueId: row.rescue_id as RescueId });
}

function clampLimit(requested: number): number {
  if (requested === 0) {
    return DEFAULT_LIST_LIMIT;
  }
  if (requested < 0) {
    throw new HandlerError('INVALID_ARGUMENT', 'limit must be >= 0');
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
    if (!parsed.createdAt || !parsed.petId) {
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

// Parse a JSON-stringified string[] into a real array for the text[]
// bind param. Empty / malformed input degrades to an empty array — the
// caller's INVALID_ARGUMENT surface is reserved for required fields.
function parseJsonArray(raw: string | undefined): string[] {
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return parsed.filter((x): x is string => typeof x === 'string');
    }
    return [];
  } catch {
    return [];
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Parse the proto's JSON-stringified `extra_json` blob into an object for
// the jsonb bind param. Empty / malformed / non-object input degrades to
// {} — the long-tail blob is best-effort, not a required field.
function parseExtraObject(raw: string | undefined): Record<string, unknown> {
  if (!raw) {
    return {};
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

// ADS-1343: CreatePet/UpdatePet forward req.extraJson to this handler, so
// any caller of this gRPC method could smuggle in a javascript:/data:/
// arbitrary-host URL. The shared image-url-policy (service-bootstrap, also
// applied by service.matching when it renders cards) is the guard at this
// handler's own write boundary.
// Photos live in extra_json.image_urls, the single authoritative list. A
// caller may still send them as the bare `images` key (the rescue form
// does); fold that into image_urls (existing first, deduped, order kept) so
// the bare key is never stored.
function canonicalImageList(extra: Record<string, unknown>): Record<string, unknown> {
  if (!('images' in extra)) {
    return extra;
  }
  const { images, ...rest } = extra;
  const urls = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  return { ...rest, image_urls: [...new Set([...urls(rest.image_urls), ...urls(images)])] };
}

// Photos are rendered to other users, so every stored URL must pass the
// shared image-url-policy.
function assertSafeImageUrls(extra: Record<string, unknown>): void {
  const urls = extra.image_urls;
  if (!Array.isArray(urls)) {
    return;
  }
  if (urls.some(url => typeof url !== 'string' || !isSafeImageUrl(url))) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      'extra_json.image_urls must be same-origin paths or https platform URLs'
    );
  }
}

// Gated note keys are surfaced from their own columns (privilege-checked)
// and must never ride out via the stored blob for a non-privileged reader.
const INTERNAL_NOTE_KEYS = ['medicalNotes', 'medical_notes', 'behavioralNotes', 'behavioral_notes'];

function withoutInternalNotes(extra: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(extra).filter(([key]) => !INTERNAL_NOTE_KEYS.includes(key))
  );
}

// --- GetStats --------------------------------------------------------

const PETS_READ_ANY: Permission = 'pets.read:any';

type StatusCountRow = { status: PetStatusDb; count: string };

export async function getPetStats(
  deps: HandlerDeps,
  principal: Principal,
  req: GetPetStatsRequest
): Promise<GetPetStatsResponse> {
  if (!hasPermission(principal, PETS_READ)) {
    throw new HandlerError('PERMISSION_DENIED', `'${PETS_READ}' required`);
  }

  // Resolve rescue scope. Rescue staff are pinned to their own
  // rescue regardless of req.rescueIdFilter. Admins / super_admin
  // (via pets.read:any) may pass a target rescue_id, or empty for
  // platform-wide stats.
  let rescueScope: string | null;
  if (hasPermission(principal, PETS_READ_ANY)) {
    rescueScope = req.rescueIdFilter ? req.rescueIdFilter : null;
  } else if (principal.rescueId) {
    rescueScope = principal.rescueId;
  } else {
    throw new HandlerError(
      'PERMISSION_DENIED',
      'rescue scope required — caller is not bound to a rescue and lacks pets.read:any'
    );
  }

  // Build a single WHERE clause shared by all three queries below so
  // pagination / status counts / monthly counts all agree on scope.
  const where: string[] = ['deleted_at IS NULL'];
  const params: unknown[] = [];
  if (rescueScope) {
    where.push(`rescue_id = $${params.length + 1}`);
    params.push(rescueScope);
  }
  const whereClause = where.join(' AND ');

  // Per-status counts in one round trip via GROUP BY.
  const statusRes = await deps.pool.query<StatusCountRow>(
    `SELECT status, COUNT(*)::text AS count
     FROM pets.pets
     WHERE ${whereClause}
     GROUP BY status`,
    params
  );

  const counts = {
    available: 0,
    pending: 0,
    adopted: 0,
    foster: 0,
    medical_hold: 0,
    behavioral_hold: 0,
    not_available: 0,
    deceased: 0,
  };
  for (const row of statusRes.rows) {
    if (row.status in counts) {
      counts[row.status] = Number.parseInt(row.count, 10);
    }
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);

  // Last-30-day adoptions (uses adopted_date so a backfilled status
  // transition reflects the actual adoption date, not row mtime).
  const monthlyRes = await deps.pool.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count
     FROM pets.pets
     WHERE ${whereClause}
       AND status = 'adopted'
       AND adopted_date IS NOT NULL
       AND adopted_date >= now() - interval '30 days'`,
    params
  );
  const monthlyAdoptions = Number.parseInt(monthlyRes.rows[0]?.count ?? '0', 10);

  // Average days-to-adoption across the 50 most recent adoptions in
  // scope. Postgres calculates the difference for us; we drop the
  // sub-day fraction because the dashboard widget renders whole days.
  const avgRes = await deps.pool.query<{ avg_days: string | null }>(
    `
    WITH recent AS (
      SELECT EXTRACT(epoch FROM (adopted_date - created_at)) / 86400 AS days
      FROM pets.pets
      WHERE ${whereClause}
        AND status = 'adopted'
        AND adopted_date IS NOT NULL
      ORDER BY adopted_date DESC
      LIMIT 50
    )
    SELECT AVG(days)::text AS avg_days FROM recent
    `,
    params
  );
  const avgRaw = avgRes.rows[0]?.avg_days;
  const averageDaysToAdoption = avgRaw ? Math.round(Number.parseFloat(avgRaw)) : 0;

  return {
    total,
    available: counts.available,
    pending: counts.pending,
    adopted: counts.adopted,
    foster: counts.foster,
    medicalHold: counts.medical_hold,
    behavioralHold: counts.behavioral_hold,
    notAvailable: counts.not_available,
    deceased: counts.deceased,
    monthlyAdoptions,
    averageDaysToAdoption,
  };
}

// --- Adoption aggregation reads (report builder widgets) -------------

// Shared rescue-scope resolution for the three aggregation reads below —
// same rule as GetStats: rescue staff pinned to their own rescue;
// pets.read:any may pass rescue_id_filter or omit it for platform-wide.
function resolveRescueScope(
  principal: Principal,
  rescueIdFilter: string | undefined
): string | null {
  if (hasPermission(principal, PETS_READ_ANY)) {
    return rescueIdFilter ? rescueIdFilter : null;
  }
  if (principal.rescueId) {
    return principal.rescueId;
  }
  throw new HandlerError(
    'PERMISSION_DENIED',
    'rescue scope required — caller is not bound to a rescue and lacks pets.read:any'
  );
}

const VALID_GROUP_BY = ['day', 'week', 'month'] as const;
type GroupBy = (typeof VALID_GROUP_BY)[number];

function isValidGroupBy(value: string): value is GroupBy {
  return (VALID_GROUP_BY as readonly string[]).includes(value);
}

export async function getAdoptionTrend(
  deps: HandlerDeps,
  principal: Principal,
  req: GetAdoptionTrendRequest
): Promise<GetAdoptionTrendResponse> {
  if (!hasPermission(principal, PETS_READ)) {
    throw new HandlerError('PERMISSION_DENIED', `'${PETS_READ}' required`);
  }

  const groupBy = req.groupBy ?? 'day';
  if (!isValidGroupBy(groupBy)) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      `group_by must be one of ${VALID_GROUP_BY.join(', ')}`
    );
  }

  const rescueScope = resolveRescueScope(principal, req.rescueIdFilter);

  const where: string[] = ['deleted_at IS NULL', "status = 'adopted'", 'adopted_date IS NOT NULL'];
  const params: unknown[] = [];
  let n = 1;
  if (rescueScope) {
    where.push(`rescue_id = $${n}`);
    params.push(rescueScope);
    n++;
  }
  if (req.startDate) {
    where.push(`adopted_date >= $${n}`);
    params.push(req.startDate);
    n++;
  }
  if (req.endDate) {
    where.push(`adopted_date <= $${n}`);
    params.push(req.endDate);
    n++;
  }

  // groupBy is validated against an allowlist above, so this interpolation
  // can't be used for injection — date_trunc's unit isn't a bind param.
  const result = await deps.pool.query<{ date: Date; count: string }>(
    `
    SELECT date_trunc('${groupBy}', adopted_date) AS date, COUNT(*)::text AS count
    FROM pets.pets
    WHERE ${where.join(' AND ')}
    GROUP BY date
    ORDER BY date ASC
    `,
    params
  );

  return {
    points: result.rows.map(row => ({
      date: row.date.toISOString().slice(0, 10),
      count: Number.parseInt(row.count, 10),
    })),
  };
}

export async function getAdoptionsByType(
  deps: HandlerDeps,
  principal: Principal,
  req: GetAdoptionsByTypeRequest
): Promise<GetAdoptionsByTypeResponse> {
  if (!hasPermission(principal, PETS_READ)) {
    throw new HandlerError('PERMISSION_DENIED', `'${PETS_READ}' required`);
  }

  const rescueScope = resolveRescueScope(principal, req.rescueIdFilter);

  const where: string[] = ['deleted_at IS NULL', "status = 'adopted'"];
  const params: unknown[] = [];
  let n = 1;
  if (rescueScope) {
    where.push(`rescue_id = $${n}`);
    params.push(rescueScope);
    n++;
  }
  if (req.startDate) {
    where.push(`adopted_date >= $${n}`);
    params.push(req.startDate);
    n++;
  }
  if (req.endDate) {
    where.push(`adopted_date <= $${n}`);
    params.push(req.endDate);
    n++;
  }

  const result = await deps.pool.query<{ type: PetTypeDb; count: string }>(
    `
    SELECT type, COUNT(*)::text AS count
    FROM pets.pets
    WHERE ${where.join(' AND ')}
    GROUP BY type
    `,
    params
  );

  return {
    counts: result.rows.map(row => ({
      type: typeFromDb(row.type),
      count: Number.parseInt(row.count, 10),
    })),
  };
}

const DEFAULT_TOP_RESCUES_LIMIT = 10;
const MAX_TOP_RESCUES_LIMIT = 50;

// Cross-rescue leaderboard — inherently requires pets.read:any since
// there's no single-rescue-scoped variant of "top rescues".
export async function getTopRescuesByAdoptions(
  deps: HandlerDeps,
  principal: Principal,
  req: GetTopRescuesByAdoptionsRequest
): Promise<GetTopRescuesByAdoptionsResponse> {
  if (!hasPermission(principal, PETS_READ_ANY)) {
    throw new HandlerError('PERMISSION_DENIED', `'${PETS_READ_ANY}' required`);
  }
  if (req.limit < 0) {
    throw new HandlerError('INVALID_ARGUMENT', 'limit must be >= 0');
  }
  if (req.limit > MAX_TOP_RESCUES_LIMIT) {
    throw new HandlerError('INVALID_ARGUMENT', `limit must be <= ${MAX_TOP_RESCUES_LIMIT}`);
  }
  const limit = req.limit === 0 ? DEFAULT_TOP_RESCUES_LIMIT : req.limit;

  const where: string[] = ['deleted_at IS NULL', "status = 'adopted'", 'rescue_id IS NOT NULL'];
  const params: unknown[] = [];
  let n = 1;
  if (req.startDate) {
    where.push(`adopted_date >= $${n}`);
    params.push(req.startDate);
    n++;
  }
  if (req.endDate) {
    where.push(`adopted_date <= $${n}`);
    params.push(req.endDate);
    n++;
  }

  const result = await deps.pool.query<{ rescue_id: string; adoptions: string }>(
    `
    SELECT rescue_id, COUNT(*) AS adoptions
    FROM pets.pets
    WHERE ${where.join(' AND ')}
    GROUP BY rescue_id
    ORDER BY adoptions DESC
    LIMIT $${n}
    `,
    [...params, limit]
  );

  return {
    rescues: result.rows.map(row => ({
      rescueId: row.rescue_id,
      adoptions: Number.parseInt(row.adoptions, 10),
    })),
  };
}

const DEFAULT_TOP_BREEDS_LIMIT = 10;
const MAX_TOP_BREEDS_LIMIT = 50;

// Same rescue-scoping rule as GetStats/GetAdoptionTrend: rescue staff
// pinned to their own rescue; pets.read:any may pass rescue_id_filter or
// omit it for platform-wide. Backs the rescue analytics dashboard's
// "most popular breeds" widget.
export async function getTopBreedsByAdoptions(
  deps: HandlerDeps,
  principal: Principal,
  req: GetTopBreedsByAdoptionsRequest
): Promise<GetTopBreedsByAdoptionsResponse> {
  if (!hasPermission(principal, PETS_READ)) {
    throw new HandlerError('PERMISSION_DENIED', `'${PETS_READ}' required`);
  }
  if (req.limit < 0) {
    throw new HandlerError('INVALID_ARGUMENT', 'limit must be >= 0');
  }
  if (req.limit > MAX_TOP_BREEDS_LIMIT) {
    throw new HandlerError('INVALID_ARGUMENT', `limit must be <= ${MAX_TOP_BREEDS_LIMIT}`);
  }
  const limit = req.limit === 0 ? DEFAULT_TOP_BREEDS_LIMIT : req.limit;

  const rescueScope = resolveRescueScope(principal, req.rescueIdFilter);

  const where: string[] = [
    'p.deleted_at IS NULL',
    "p.status = 'adopted'",
    'p.breed_id IS NOT NULL',
  ];
  const params: unknown[] = [];
  let n = 1;
  if (rescueScope) {
    where.push(`p.rescue_id = $${n}`);
    params.push(rescueScope);
    n++;
  }
  if (req.startDate) {
    where.push(`p.adopted_date >= $${n}`);
    params.push(req.startDate);
    n++;
  }
  if (req.endDate) {
    where.push(`p.adopted_date <= $${n}`);
    params.push(req.endDate);
    n++;
  }

  const result = await deps.pool.query<{ breed: string; count: string; avg_days: string | null }>(
    `
    SELECT b.name AS breed, COUNT(*)::text AS count,
      AVG(EXTRACT(epoch FROM (p.adopted_date - p.created_at)) / 86400)::text AS avg_days
    FROM pets.pets p
    JOIN pets.breeds b ON b.breed_id = p.breed_id
    WHERE ${where.join(' AND ')}
    GROUP BY b.name
    ORDER BY count DESC
    LIMIT $${n}
    `,
    [...params, limit]
  );

  return {
    breeds: result.rows.map(row => ({
      breed: row.breed,
      count: Number.parseInt(row.count, 10),
      averageAdoptionDays: row.avg_days ? Math.round(Number.parseFloat(row.avg_days)) : 0,
    })),
  };
}

// --- ListFavoriters --------------------------------------------------

// Recipient-discovery read for service.notifications: the user_ids of
// every adopter with an ACTIVE favourite on the pet. This enumerates
// OTHER users' favourite activity — a cross-tenant PII / stalking-vector
// read (ADS-922) — so it does NOT reuse plain pets.read (every adopter
// holds that). It's gated on pets.favoriters.list:any, a permission no
// user-facing role is ever granted (seeded to no role by migration 026);
// only the notifications service's signed system principal carries it
// (services/notifications/src/grpc/pets-client.ts). No rescue scope,
// because favouriters are cross-rescue and the caller fans out a
// pets.statusChanged event platform-wide. A missing/soft-deleted pet
// just yields an empty list (no NOT_FOUND): the caller only cares about
// recipients.
export async function listFavoriters(
  deps: HandlerDeps,
  principal: Principal,
  req: ListPetFavoritersRequest
): Promise<ListPetFavoritersResponse> {
  if (!req.petId) {
    throw new HandlerError('INVALID_ARGUMENT', 'pet_id is required');
  }
  if (!hasPermission(principal, PETS_FAVORITERS_LIST_ANY)) {
    throw new HandlerError('PERMISSION_DENIED', `'${PETS_FAVORITERS_LIST_ANY}' required`);
  }

  const result = await deps.pool.query<{ user_id: string }>(
    `SELECT user_id FROM pets.user_favorites WHERE pet_id = $1 AND deleted_at IS NULL`,
    [req.petId]
  );
  return { userIds: result.rows.map(row => row.user_id) };
}

// --- GetSearchSuggestions ---------------------------------------------

const DEFAULT_SUGGESTIONS_LIMIT = 8;
const MAX_SUGGESTIONS_LIMIT = 20;

function clampSuggestionsLimit(requested: number): number {
  if (requested <= 0) {
    return DEFAULT_SUGGESTIONS_LIMIT;
  }
  if (requested > MAX_SUGGESTIONS_LIMIT) {
    throw new HandlerError('INVALID_ARGUMENT', `limit must be <= ${MAX_SUGGESTIONS_LIMIT}`);
  }
  return requested;
}

export async function getSearchSuggestions(
  deps: HandlerDeps,
  principal: Principal,
  req: GetSearchSuggestionsRequest
): Promise<GetSearchSuggestionsResponse> {
  if (!hasPermission(principal, PETS_READ)) {
    throw new HandlerError('PERMISSION_DENIED', `'${PETS_READ}' required`);
  }

  const query = req.query?.trim();
  if (!query) {
    return { suggestions: [] };
  }
  const limit = clampSuggestionsLimit(req.limit);
  // Escape LIKE wildcards so a literal % or _ in the query can't be used
  // to broaden the prefix match into "everything" (ADS-1349).
  const prefix = `${escapeLikePattern(query)}%`;

  // Prefix-match against pet names and breed names, ranked by how many
  // currently-listed (non-archived, non-deleted) pets each suggestion
  // resolves to. The outer SELECT + ORDER BY sits outside the UNION ALL
  // so `count` sorts numerically rather than lexicographically.
  const result = await deps.pool.query<{ text: string; category: string; count: string }>(
    `
    SELECT text, category, count FROM (
      (SELECT name AS text, 'pet_name' AS category, COUNT(*) AS count
       FROM pets.pets
       WHERE deleted_at IS NULL AND archived = false AND name ILIKE $1
       GROUP BY name)
      UNION ALL
      (SELECT b.name AS text, 'breed' AS category, COUNT(DISTINCT p.pet_id) AS count
       FROM pets.breeds b
       JOIN pets.pets p ON (p.breed_id = b.breed_id OR p.secondary_breed_id = b.breed_id)
         AND p.deleted_at IS NULL AND p.archived = false
       WHERE b.name ILIKE $1
       GROUP BY b.name)
    ) suggestions
    ORDER BY count DESC, text ASC
    LIMIT $2
    `,
    [prefix, limit]
  );

  return {
    suggestions: result.rows.map(row => ({
      text: row.text,
      category: row.category,
      count: Number.parseInt(row.count, 10),
    })),
  };
}

// --- GetPetFacets --------------------------------------------------------

type PetFacetDimension = 'status' | 'type' | 'size';
type FacetCountRow = { value: string; count: number };

export async function getPetFacets(
  deps: HandlerDeps,
  principal: Principal,
  req: GetPetFacetsRequest
): Promise<GetPetFacetsResponse> {
  if (!hasPermission(principal, PETS_READ)) {
    throw new HandlerError('PERMISSION_DENIED', `'${PETS_READ}' required`);
  }

  // Same scope resolution as List: rescue staff pinned to their own
  // rescue; pets.read:any may target any rescue (or the whole platform);
  // public / adopter callers may optionally narrow to one rescue.
  let rescueScope: string | undefined;
  if (!hasPermission(principal, PETS_READ_ANY) && principal.rescueId) {
    rescueScope = principal.rescueId;
  } else {
    rescueScope = req.rescueIdFilter ? req.rescueIdFilter : undefined;
  }
  const privileged = hasPermission(principal, PETS_READ_ANY) || principal.rescueId !== undefined;

  // Standard faceted-search narrowing: each dimension's count applies
  // every OTHER active filter but excludes that dimension's own, so the
  // UI can show how many results each option would additionally narrow
  // to. The visibility rule (hidden statuses + archived for public
  // readers) always applies, regardless of dimension.
  const buildWhere = (excludeDim: PetFacetDimension): { clause: string; params: unknown[] } => {
    const where: string[] = ['deleted_at IS NULL'];
    const params: unknown[] = [];
    let n = 1;
    if (
      excludeDim !== 'status' &&
      req.statusFilter !== undefined &&
      req.statusFilter !== PetsV1.PetStatus.PET_STATUS_UNSPECIFIED
    ) {
      where.push(`status = $${n}`);
      params.push(statusToDb(req.statusFilter));
      n++;
    }
    if (
      excludeDim !== 'type' &&
      req.typeFilter !== undefined &&
      req.typeFilter !== PetsV1.PetType.PET_TYPE_UNSPECIFIED
    ) {
      where.push(`type = $${n}`);
      params.push(typeToDb(req.typeFilter));
      n++;
    }
    if (
      excludeDim !== 'size' &&
      req.sizeFilter !== undefined &&
      req.sizeFilter !== PetsV1.PetSize.PET_SIZE_UNSPECIFIED
    ) {
      where.push(`size = $${n}`);
      params.push(sizeToDb(req.sizeFilter));
      n++;
    }
    if (rescueScope) {
      where.push(`rescue_id = $${n}`);
      params.push(rescueScope);
      n++;
    }
    if (!privileged) {
      const placeholders = PUBLIC_HIDDEN_STATUSES.map(() => `$${n++}`).join(', ');
      where.push(`status NOT IN (${placeholders})`);
      params.push(...PUBLIC_HIDDEN_STATUSES);
      where.push('archived = false');
    }
    return { clause: where.join(' AND '), params };
  };

  const runFacet = async (dim: PetFacetDimension): Promise<FacetCountRow[]> => {
    const { clause, params } = buildWhere(dim);
    const { rows } = await deps.pool.query<{ value: string; count: string }>(
      `SELECT ${dim} AS value, COUNT(*)::text AS count FROM pets.pets WHERE ${clause} GROUP BY ${dim}`,
      params
    );
    return rows.map(row => ({ value: row.value, count: Number.parseInt(row.count, 10) }));
  };

  const [statusValues, typeValues, sizeValues] = await Promise.all([
    runFacet('status'),
    runFacet('type'),
    runFacet('size'),
  ]);

  return {
    facets: [
      { name: 'status', values: statusValues },
      { name: 'type', values: typeValues },
      { name: 'size', values: sizeValues },
    ],
  };
}

// --- GetAdoptionImpact ---------------------------------------------------

// Impact-report figures for a date range, scoped like GetStats.
//
//   median_days_to_adoption: median of (adopted_date - created_at) in days over
//     live pets whose status is 'adopted' and whose adopted_date falls in the
//     range. Start = created_at (the pet's record creation, the same start the
//     existing average and per-breed figures use, so they reconcile); end =
//     adopted_date (stamped when the pet moves to 'adopted'). available_since is
//     not used: it is re-stamped every time the pet becomes available again.
//     NULL (surfaced as absent) when no pet was adopted in the range.
//   returns: adopted -> available rows in pets.pet_status_transitions whose
//     transitioned_at falls in the range, for live pets of the scoped rescue.
//     That transition is the only way the status machine lets an adopted pet
//     re-list ("adoption fell through / returned"); it also covers an adoption
//     that fell through after being recorded, which the schema cannot tell apart.
//
// Both bounds are inclusive, matching GetAdoptionTrend.
export async function getAdoptionImpact(
  deps: HandlerDeps,
  principal: Principal,
  req: GetAdoptionImpactRequest
): Promise<GetAdoptionImpactResponse> {
  if (!hasPermission(principal, PETS_READ)) {
    throw new HandlerError('PERMISSION_DENIED', `'${PETS_READ}' required`);
  }
  const rescueScope = resolveRescueScope(principal, req.rescueIdFilter);

  const { rows } = await deps.pool.query<{ median_days: string | null; returns: string }>(
    `
    SELECT
      (SELECT percentile_cont(0.5) WITHIN GROUP (
                ORDER BY EXTRACT(epoch FROM (p.adopted_date - p.created_at)) / 86400)
         FROM pets.pets p
        WHERE p.deleted_at IS NULL
          AND p.status = 'adopted'
          AND p.adopted_date IS NOT NULL
          AND p.adopted_date >= p.created_at
          AND ($1::uuid IS NULL OR p.rescue_id = $1::uuid)
          AND ($2::timestamptz IS NULL OR p.adopted_date >= $2::timestamptz)
          AND ($3::timestamptz IS NULL OR p.adopted_date <= $3::timestamptz)
      )::text AS median_days,
      (SELECT COUNT(*)
         FROM pets.pet_status_transitions t
         JOIN pets.pets p ON p.pet_id = t.pet_id
        WHERE p.deleted_at IS NULL
          AND t.from_status = 'adopted'
          AND t.to_status = 'available'
          AND ($1::uuid IS NULL OR p.rescue_id = $1::uuid)
          AND ($2::timestamptz IS NULL OR t.transitioned_at >= $2::timestamptz)
          AND ($3::timestamptz IS NULL OR t.transitioned_at <= $3::timestamptz)
      )::text AS returns
    `,
    [rescueScope, req.startDate ?? null, req.endDate ?? null]
  );

  const row = rows[0];
  return {
    medianDaysToAdoption: row?.median_days ? Number.parseFloat(row.median_days) : undefined,
    returns: Number.parseInt(row?.returns ?? '0', 10),
  };
}

// --- GetAdoptionStats ----------------------------------------------------

const MAX_ADOPTION_COHORTS = 50;

// Median time-to-adoption per "pets like this" cohort over the last 365
// days. Aggregates only (no pet rows), so it is platform-wide rather than
// rescue-scoped. Cohorts are matched through unnest(...) WITH ORDINALITY so
// results come back in request order even for cohorts with no adoptions.
export async function getAdoptionStats(
  deps: HandlerDeps,
  principal: Principal,
  req: GetAdoptionStatsRequest
): Promise<GetAdoptionStatsResponse> {
  if (!hasPermission(principal, PETS_READ)) {
    throw new HandlerError('PERMISSION_DENIED', `'${PETS_READ}' required`);
  }
  if (req.cohorts.length > MAX_ADOPTION_COHORTS) {
    throw new HandlerError('INVALID_ARGUMENT', `cohorts must be <= ${MAX_ADOPTION_COHORTS}`);
  }
  if (req.cohorts.length === 0) {
    return { stats: [] };
  }
  // Protobuf decoding keeps UNRECOGNIZED (-1) and any other numeric value, and
  // the *ToDb maps would turn those into a different cohort or an untyped
  // throw, so accept only real, non-sentinel enum members.
  const isConcrete = (members: object, value: number): boolean =>
    value > 0 && Object.values(members).includes(value);
  const cohortIsValid = (c: GetAdoptionStatsRequest['cohorts'][number]): boolean =>
    isConcrete(PetsV1.PetType, c.type) &&
    isConcrete(PetsV1.PetSize, c.size) &&
    isConcrete(PetsV1.PetAgeGroup, c.ageGroup);
  if (!req.cohorts.every(cohortIsValid)) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      'each cohort needs a valid type, size and age_group'
    );
  }

  const { rows } = await deps.pool.query<{
    ord: number;
    sample_count: string;
    median_days: string;
  }>(
    `
    SELECT c.ord::int AS ord,
           COUNT(p.pet_id)::text AS sample_count,
           COALESCE(
             percentile_cont(0.5) WITHIN GROUP (
               ORDER BY EXTRACT(epoch FROM (p.adopted_date - p.available_since)) / 86400
             ),
             0
           )::text AS median_days
      FROM unnest($1::pet_type[], $2::pet_size[], $3::pet_age_group[])
           WITH ORDINALITY AS c(type, size, age_group, ord)
      LEFT JOIN pets.pets p
        ON p.type = c.type AND p.size = c.size AND p.age_group = c.age_group
       AND p.deleted_at IS NULL
       AND p.status = 'adopted'
       AND p.available_since IS NOT NULL
       AND p.adopted_date IS NOT NULL
       AND p.adopted_date >= p.available_since
       AND p.adopted_date >= now() - interval '365 days'
     GROUP BY c.ord
     ORDER BY c.ord
    `,
    [
      req.cohorts.map(c => typeToDb(c.type)),
      req.cohorts.map(c => sizeToDb(c.size)),
      req.cohorts.map(c => ageGroupToDb(c.ageGroup)),
    ]
  );

  return {
    stats: rows.map(row => ({
      cohort: req.cohorts[row.ord - 1],
      sampleCount: Number.parseInt(row.sample_count, 10),
      medianDays: Number.parseFloat(row.median_days),
    })),
  };
}
