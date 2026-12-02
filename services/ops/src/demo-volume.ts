import { z } from 'zod';

import {
  DEMO_TAG,
  createSamplePets,
  createRescueWithOwner,
  deleteDemoRescue,
  variedSample,
  type DemoRescue,
} from './demo-rescue.js';
import { OpsError } from './errors.js';
import type { CallDownstream, JsonObject } from './registry.js';

// `pnpm ops demo create-volume` / `delete-volume`: many rescues with many
// varied pets, for testing pagination, search and performance. Rescues are
// made one after another and so are their pets, so dev is never flooded with
// parallel writes. At the maxima that is 10 rescues and 250 pets, about 310
// gRPC calls, comfortably inside the ops CLI's 60 second request timeout.
// Nothing rolls back across services: a failure names what was already made.

const MAX_RESCUES = 10;
const DEFAULT_RESCUES = 3;
const MAX_PETS_PER_RESCUE = 25;
const DEFAULT_PETS_PER_RESCUE = 20;

const CreateRequestSchema = z.object({
  rescueCount: z.number().int().min(1).max(MAX_RESCUES).optional(),
  petsPerRescue: z.number().int().min(1).max(MAX_PETS_PER_RESCUE).optional(),
});
const DeleteRequestSchema = z.object({
  rescueIds: z.array(z.uuid()).min(1).max(MAX_RESCUES),
});

const parseRequest = <T>(schema: z.ZodType<T>, request: JsonObject): T => {
  const parsed = schema.safeParse(request);
  if (!parsed.success) {
    throw new OpsError(
      'INVALID_ARGUMENT',
      `Invalid request: ${parsed.error.issues.map(i => `${i.path.join('.')} ${i.message}`).join('; ')}`,
      `rescueCount is 1 to ${MAX_RESCUES}; petsPerRescue is 1 to ${MAX_PETS_PER_RESCUE}; rescueIds is 1 to ${MAX_RESCUES} UUIDs.`
    );
  }
  return parsed.data;
};

export const validateCreateVolumeRequest = (request: JsonObject): void => {
  parseRequest(CreateRequestSchema, request);
};

export const validateDeleteVolumeRequest = (request: JsonObject): void => {
  parseRequest(DeleteRequestSchema, request);
};

const deleteCommand = (rescueIds: readonly string[]): string =>
  `pnpm ops demo delete-volume ${rescueIds.join(',')}`;

// Re-throw a failure with a sentence added to its hint, keeping its code.
const withHint = (err: unknown, extra: string): OpsError => {
  const base =
    err instanceof OpsError
      ? err
      : new OpsError('INTERNAL', 'Unexpected failure', 'Check the service.ops logs.');
  return new OpsError(base.code, base.message, `${base.hint} ${extra}`);
};

const countOf = (json: JsonObject, key: string): number => {
  const value = json[key];
  return Array.isArray(value) ? value.length : 0;
};

export const createDemoVolume = async (
  request: JsonObject,
  call: CallDownstream
): Promise<JsonObject> => {
  const input = parseRequest(CreateRequestSchema, request);
  const rescueCount = input.rescueCount ?? DEFAULT_RESCUES;
  const petsPerRescue = input.petsPerRescue ?? DEFAULT_PETS_PER_RESCUE;

  const made = await Array.from({ length: rescueCount }, (_, r) => r).reduce<
    Promise<readonly { readonly rescue: DemoRescue; readonly petCount: number }[]>
  >(async (soFar, r) => {
    const done = await soFar;
    try {
      const rescue = await createRescueWithOwner(call, { verified: true });
      const petIds = await createSamplePets(call, {
        rescueId: rescue.rescueId,
        count: petsPerRescue,
        created: rescue.created,
        tags: [DEMO_TAG],
        sample: i => variedSample(r * petsPerRescue + i),
      });
      return [...done, { rescue, petCount: petIds.length }];
    } catch (err) {
      if (done.length === 0) {
        throw err;
      }
      const finished = done.map(d => d.rescue.rescueId);
      throw withHint(
        err,
        `Rescues already finished: ${finished.join(', ')}. Remove them with \`${deleteCommand(finished)}\`.`
      );
    }
  }, Promise.resolve([]));

  const rescueIds = made.map(m => m.rescue.rescueId);
  const [first] = made;

  return {
    rescueIds: rescueIds.join(','),
    rescueCount: made.length,
    petCount: made.reduce((total, m) => total + m.petCount, 0),
    ownerEmail: first.rescue.ownerEmail,
    ownerPassword: first.rescue.ownerPassword,
    nextSteps: `Sign in to the rescue app as the first rescue's owner with this email and password. Remove everything later with \`${deleteCommand(rescueIds)}\`.`,
  };
};

export const deleteDemoVolume = async (
  request: JsonObject,
  call: CallDownstream
): Promise<JsonObject> => {
  const { rescueIds } = parseRequest(DeleteRequestSchema, request);
  const unique = [...new Set(rescueIds)];

  // Each rescue goes through delete-rescue, which refuses one that is not a
  // demo rescue. A refusal part-way leaves the earlier ones removed.
  const removed = await unique.reduce<Promise<readonly { id: string; result: JsonObject }[]>>(
    async (soFar, rescueId) => {
      const done = await soFar;
      try {
        return [...done, { id: rescueId, result: await deleteDemoRescue({ rescueId }, call) }];
      } catch (err) {
        if (done.length === 0) {
          throw err;
        }
        throw withHint(
          err,
          `Already removed: ${done.map(d => d.id).join(', ')}. Run the command again with the rest.`
        );
      }
    },
    Promise.resolve([])
  );

  return {
    rescueIds: removed.map(r => r.id),
    deletedPetCount: removed.reduce((total, r) => total + countOf(r.result, 'deletedPetIds'), 0),
    deactivatedUserCount: removed.reduce(
      (total, r) => total + countOf(r.result, 'deactivatedUserIds'),
      0
    ),
  };
};
