// gRPC handler implementations for ApplicationService — batch 1.
//
// Draft handlers: StartDraft, SaveDraftAnswers, SubmitDraft.
// StartDraft (Phase 5.5) is the create-flow — it resolves pet → rescue
// via the service.pets gRPC client before commanding the domain (the
// cross-schema FK the proto request can't carry), then mints a fresh
// aggregate via runCreateCommand. SaveDraftAnswers + SubmitDraft
// (Phase 5.3b) operate on an existing aggregate with optimistic
// concurrency. The review/visit/decision RPCs live in
// review-handlers.ts and the read RPCs in read-handlers.ts.
//
// This is the EVENT-SOURCED vertical. Each write handler:
//   1. loadAggregate — fold the event stream into current state
//   2. domain.handle(state, command) — pure, produces new events
//   3. appendEvents — INSERT with optimistic-concurrency versions
//   4. projectReadModel — UPSERT the read-model row
//   5. publish after commit
// All inside one withTransaction so the event append + projection
// commit atomically.
//
// Optimistic concurrency: SaveDraftAnswers + SubmitDraft carry an
// expected_version; a mismatch (or a concurrent writer racing the
// INSERT) surfaces as a CONCURRENCY HandlerError the gateway maps to
// a 409.

import { requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { APPLICATIONS_CREATE, APPLICATIONS_UPDATE, type UserId } from '@adopt-dont-shop/lib.types';
import type {
  SaveDraftAnswersRequest,
  SaveDraftAnswersResponse,
  StartDraftRequest,
  StartDraftResponse,
  SubmitDraftRequest,
  SubmitDraftResponse,
} from '@adopt-dont-shop/proto';
import type { PoolClient } from 'pg';

import type { ApplicationCommand, Reference } from '../domain/index.js';

import { HandlerError, type HandlerDeps } from './adapter.js';
import { assertSlotAvailable, lockPetCapacity, readPetCapacity } from './application-capacity.js';
import { requireDraftScope, runCommand, runCreateCommand } from './command-runner.js';
import { loadAggregate } from './event-store.js';
import type { PetsClient } from './pets-client.js';
import {
  petSearchFields,
  stampPetSearchFields,
  type PetSearchFields,
} from './pet-search-fields.js';
import { principalToMetadata } from './principal.js';
import { stateToProto } from './state-mapper.js';

// --- StartDraft ------------------------------------------------------
//
// The only command on a fresh aggregate, and the only one needing a
// cross-vertical lookup: StartDraftRequest carries pet_id but not the
// rescue that owns it, and the pure domain requires the rescueId. So
// the handler resolves pet → rescue via service.pets before commanding
// the domain. It's a factory closing over the PetsClient so the gRPC
// server boot injects the real client and tests inject a stub.
//
// The grpc-js status codes service.pets can return are mapped onto our
// HandlerError codes: a missing pet is the caller's bad pet_id (400),
// not our 404; a denied pets read propagates as PERMISSION_DENIED.

const PETS_GRPC_NOT_FOUND = 5;
const PETS_GRPC_PERMISSION_DENIED = 7;

export function makeStartDraft(
  petsClient: PetsClient
): (
  deps: HandlerDeps,
  principal: Principal,
  req: StartDraftRequest
) => Promise<StartDraftResponse> {
  return async (deps, principal, req) => {
    if (req.adopterId === undefined || req.adopterId === '') {
      throw new HandlerError('INVALID_ARGUMENT', 'adopter_id is required');
    }
    if (req.petId === undefined || req.petId === '') {
      throw new HandlerError('INVALID_ARGUMENT', 'pet_id is required');
    }
    // Adopters mint their own drafts; super_admin can mint for anyone.
    if (!requirePermission(principal, APPLICATIONS_CREATE, { userId: req.adopterId as UserId })) {
      throw new HandlerError('PERMISSION_DENIED', `'${APPLICATIONS_CREATE}' required`);
    }

    const { rescueId, petFields } = await resolvePet(petsClient, principal, req.petId);

    // A POST /applications that died after StartDraft strands a draft the
    // adopter can't list. Resume it rather than trip the one-open-application
    // rule (applications_user_pet_unique) on every retry. Any other open
    // status (submitted, under review, ...) is not matched and is still
    // refused by that index.
    const strandedDraftId = await findOpenDraftId(deps, req.adopterId, req.petId);
    if (strandedDraftId !== undefined) {
      return { application: stateToProto(await loadAggregate(deps.pool, strandedDraftId)) };
    }

    // Not authoritative (SubmitDraft is, under a lock): this only stops an adopter investing in a
    // form for a pet that has no free slot. An existing draft is resumed above and stays saved.
    const { maxOpenApplications } = await readPetCapacity(petsClient, req.petId);
    await assertSlotAvailable(deps.pool, req.petId, req.adopterId, maxOpenApplications);

    const command: ApplicationCommand = {
      type: 'startDraft',
      adopterId: req.adopterId,
      petId: req.petId,
      rescueId,
      at: new Date().toISOString(),
    };

    const state = await runCreateCommand(deps, command, principal.userId, s => ({
      type: 'applications.draftCreated',
      id: s.applicationId,
      payload: {
        applicationId: s.applicationId,
        adopterId: s.adopterId,
        petId: s.petId,
        rescueId: s.rescueId,
      },
    }));
    // Denormalised pet fields for the staff list search. Best-effort: the
    // application-pet-search-fields job fills
    // any row this misses.
    await stampPetSearchFields(deps.pool, state.applicationId, petFields);

    return { application: stateToProto(state) };
  };
}

async function findOpenDraftId(
  deps: HandlerDeps,
  adopterId: string,
  petId: string
): Promise<string | undefined> {
  const { rows } = await deps.pool.query<{ application_id: string }>(
    `SELECT application_id
       FROM applications
      WHERE user_id = $1 AND pet_id = $2 AND status = 'draft' AND deleted_at IS NULL`,
    [adopterId, petId]
  );
  return rows[0]?.application_id;
}

async function resolvePet(
  petsClient: PetsClient,
  principal: Principal,
  petId: string
): Promise<{ rescueId: string; petFields: PetSearchFields }> {
  let res;
  try {
    res = await petsClient.getPet({ petId }, principalToMetadata(principal));
  } catch (err) {
    const code = (err as { code?: number }).code;
    if (code === PETS_GRPC_NOT_FOUND) {
      throw new HandlerError('INVALID_ARGUMENT', `pet ${petId} not found`);
    }
    if (code === PETS_GRPC_PERMISSION_DENIED) {
      throw new HandlerError('PERMISSION_DENIED', 'not allowed to read the pet');
    }
    throw new HandlerError('INTERNAL', 'failed to resolve pet rescue');
  }

  const rescueId = res.pet?.rescueId;
  if (rescueId === undefined || rescueId === '') {
    throw new HandlerError('INVALID_ARGUMENT', `pet ${petId} has no owning rescue`);
  }
  return { rescueId, petFields: petSearchFields(res.pet) };
}

// --- SaveDraftAnswers ------------------------------------------------

export const APPLICATION_ADOPTER_ERASED = 'application_adopter_erased';

// Answers can name a referee, so none are saved once the adopter has been erased. The row lock
// orders this save and an erasure running at the same time: the erasure either scrubs what this
// save wrote, or is seen here.
async function refuseIfAdopterErased(client: PoolClient, applicationId: string): Promise<void> {
  const { rows } = await client.query<{ erased: boolean }>(
    `SELECT adopter_erased_at IS NOT NULL AS erased FROM applications
      WHERE application_id = $1
        FOR NO KEY UPDATE`,
    [applicationId]
  );
  if (rows[0]?.erased === true) {
    throw new HandlerError('FAILED_PRECONDITION', APPLICATION_ADOPTER_ERASED);
  }
}

export async function saveDraftAnswers(
  deps: HandlerDeps,
  principal: Principal,
  req: SaveDraftAnswersRequest
): Promise<SaveDraftAnswersResponse> {
  if (!requirePermission(principal, APPLICATIONS_UPDATE)) {
    throw new HandlerError('PERMISSION_DENIED', `'${APPLICATIONS_UPDATE}' required`);
  }
  if (req.applicationId === undefined || req.applicationId === '') {
    throw new HandlerError('INVALID_ARGUMENT', 'application_id is required');
  }

  const answersPatch = parseJsonObject(req.answersPatchJson, 'answers_patch_json');
  // references_json absent/empty = leave unchanged (null tells the
  // domain not to replace the references list).
  const references = parseReferences(req.referencesJson);

  // Pre-check expected_version against the loaded aggregate so a stale
  // client gets a clean CONCURRENCY without even running the command.
  const command: ApplicationCommand = {
    type: 'saveDraftAnswers',
    expectedVersion: req.expectedVersion,
    answersPatch,
    references,
    at: new Date().toISOString(),
  };

  const state = await runCommand(
    deps,
    req.applicationId,
    command,
    principal.userId,
    () => ({
      type: 'applications.draftUpdated',
      id: req.applicationId,
      payload: { applicationId: req.applicationId },
    }),
    s => requireDraftScope(principal, APPLICATIONS_UPDATE, s),
    undefined,
    undefined,
    client => refuseIfAdopterErased(client, req.applicationId)
  );

  return { application: stateToProto(state) };
}

// --- SubmitDraft -----------------------------------------------------

export function makeSubmitDraft(
  petsClient: PetsClient
): (
  deps: HandlerDeps,
  principal: Principal,
  req: SubmitDraftRequest
) => Promise<SubmitDraftResponse> {
  return async function submitDraft(deps, principal, req) {
    if (!requirePermission(principal, APPLICATIONS_UPDATE)) {
      throw new HandlerError('PERMISSION_DENIED', `'${APPLICATIONS_UPDATE}' required`);
    }
    if (req.applicationId === undefined || req.applicationId === '') {
      throw new HandlerError('INVALID_ARGUMENT', 'application_id is required');
    }

    const command: ApplicationCommand = {
      type: 'submitDraft',
      expectedVersion: req.expectedVersion,
      at: new Date().toISOString(),
    };

    const state = await runCommand(
      deps,
      req.applicationId,
      command,
      principal.userId,
      s => ({
        type: 'applications.submitted',
        id: req.applicationId,
        payload: {
          applicationId: req.applicationId,
          adopterId: s.adopterId,
          petId: s.petId,
          rescueId: s.rescueId,
          submittedAt: s.submittedAt,
          // service.moderation scans this for disallowed content. Only the
          // why-adopt free text rides the event: it is the open prose answer,
          // with no contact details, and it keeps PII in the outbox and
          // JetStream to a minimum.
          ...whyAdoptOf(s.answers),
        },
      }),
      s => requireDraftScope(principal, APPLICATIONS_UPDATE, s),
      undefined,
      // The adopter's active waitlist entry (if any) is spent by submitting.
      async (client, s) => {
        await client.query(
          `UPDATE application_waitlist_entries SET status = 'converted'
            WHERE pet_id = $1 AND user_id = $2 AND status IN ('waiting', 'invited')`,
          [s.petId, s.adopterId]
        );
      },
      // The authoritative application-cap check (#1915). The pets lookup comes first so the
      // advisory lock is not held across a network call; with no cap nothing is locked.
      async (client, s) => {
        const { maxOpenApplications } = await readPetCapacity(petsClient, s.petId);
        if (maxOpenApplications === null) {
          return;
        }
        await lockPetCapacity(client, s.petId);
        await assertSlotAvailable(client, s.petId, s.adopterId, maxOpenApplications);
      }
    );

    return { application: stateToProto(state) };
  };
}

// --- Helpers ---------------------------------------------------------

function whyAdoptOf(answers: Record<string, unknown>): { whyAdopt?: string } {
  const value = answers.why_adopt;
  return typeof value === 'string' && value.trim() !== '' ? { whyAdopt: value } : {};
}

function parseJsonObject(raw: string | undefined, field: string): Record<string, unknown> {
  if (raw === undefined || raw === '') {
    return {};
  }
  try {
    const obj = JSON.parse(raw) as unknown;
    if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
      throw new Error(`${field} must encode a JSON object`);
    }
    return obj as Record<string, unknown>;
  } catch (err) {
    throw new HandlerError('INVALID_ARGUMENT', `${field} invalid: ${(err as Error).message}`);
  }
}

// references_json is an optional wholesale replacement. Empty / absent
// = null (the domain leaves references unchanged). A present value must
// be a JSON array of {name, email, relationship}.
function parseReferences(raw: string | undefined): ReadonlyArray<Reference> | null {
  if (raw === undefined || raw === '') {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      `references_json invalid: ${(err as Error).message}`
    );
  }
  if (!Array.isArray(parsed)) {
    throw new HandlerError('INVALID_ARGUMENT', 'references_json must encode a JSON array');
  }
  return parsed.map((r, i) => {
    const ref = r as Record<string, unknown>;
    if (
      typeof ref.name !== 'string' ||
      typeof ref.email !== 'string' ||
      typeof ref.relationship !== 'string'
    ) {
      throw new HandlerError(
        'INVALID_ARGUMENT',
        `references_json[${i}] must have name, email, relationship strings`
      );
    }
    return { name: ref.name, email: ref.email, relationship: ref.relationship };
  });
}
