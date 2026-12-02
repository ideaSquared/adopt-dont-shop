import { z } from 'zod';

import {
  ADMIN_USERS_DEACTIVATE,
  ADMIN_USERS_READ,
  PETS_VIEW,
  type Permission,
} from '@adopt-dont-shop/lib.types';

import { createDemoAdopter, isDemoEmail } from './demo-accounts.js';
import { withCleanup } from './demo-application.js';
import { arrayAt, objectAt, str } from './demo-rescue.js';
import { OpsError } from './errors.js';
import type { CallDownstream, JsonObject } from './registry.js';

// `pnpm ops demo create-engaged-adopter` / `delete-engaged-adopter`: a demo
// adopter who has favourited some of a rescue's pets and swiped on others, so
// matching and recommendations have data in dev and staging. Favourites live in
// pets and swipes in matching; both are self-scoped to the caller, so every
// step runs as the adopter. Nothing rolls back across services: a failure names
// the adopter that was already created. There is no RPC that deletes swipes, so
// delete-engaged-adopter clears the favourites and deactivates the account.

const MAX_COUNT = 10;
const DEFAULT_FAVOURITES = 3;
const DEFAULT_SWIPES = 4;

const CreateRequestSchema = z.object({
  rescueId: z.uuid(),
  favouriteCount: z.number().int().min(1).max(MAX_COUNT).optional(),
  swipeCount: z.number().int().min(1).max(MAX_COUNT).optional(),
});
const DeleteRequestSchema = z.object({ userId: z.uuid() });

const parseRequest = <T>(schema: z.ZodType<T>, request: JsonObject): T => {
  const parsed = schema.safeParse(request);
  if (!parsed.success) {
    throw new OpsError(
      'INVALID_ARGUMENT',
      `Invalid request: ${parsed.error.issues.map(i => `${i.path.join('.')} ${i.message}`).join('; ')}`,
      `rescueId and userId are UUIDs; favouriteCount and swipeCount are 1 to ${MAX_COUNT}.`
    );
  }
  return parsed.data;
};

export const validateCreateEngagedAdopterRequest = (request: JsonObject): void => {
  parseRequest(CreateRequestSchema, request);
};

export const validateDeleteEngagedAdopterRequest = (request: JsonObject): void => {
  parseRequest(DeleteRequestSchema, request);
};

const deleteCommand = (userId: string): string => `pnpm ops demo delete-engaged-adopter ${userId}`;

const inOrder = <T>(items: readonly T[], step: (item: T, index: number) => Promise<unknown>) =>
  items.reduce<Promise<void>>(async (prev, item, index) => {
    await prev;
    await step(item, index);
  }, Promise.resolve());

export const createDemoEngagedAdopter = async (
  request: JsonObject,
  call: CallDownstream
): Promise<JsonObject> => {
  const {
    rescueId,
    favouriteCount = DEFAULT_FAVOURITES,
    swipeCount = DEFAULT_SWIPES,
  } = parseRequest(CreateRequestSchema, request);

  // Read-only work first, so a rescue without pets creates nothing. Unscoped on
  // purpose, as in demo-application: a rescue-scoped reader also sees archived
  // pets, which an adopter cannot see.
  const listed = await call(
    'pets.List',
    {
      rescueIdFilter: rescueId,
      statusFilter: 'PET_STATUS_AVAILABLE',
      limit: favouriteCount + swipeCount,
    },
    { permissions: [PETS_VIEW] }
  );
  const available = arrayAt(listed, 'pets').flatMap(p => str(p.petId) ?? []);
  if (available.length === 0) {
    throw new OpsError(
      'INVALID_ARGUMENT',
      `Rescue ${rescueId} has no available pet`,
      'Add some with `pnpm ops demo create-pets`, or pick a rescue that has available pets.'
    );
  }
  // Favourites first; swipes go to different pets so each pet tells one story.
  const favourites = available.slice(0, favouriteCount);
  const swiped = available.slice(favouriteCount, favouriteCount + swipeCount);

  const adopter = await createDemoAdopter(call);
  const cleanup = `Already created: adopter user ${adopter.userId}. Remove it with \`${deleteCommand(adopter.userId)}\`.`;
  const asAdopter = (permissions: readonly Permission[]) => ({
    permissions,
    actingUserId: adopter.userId,
  });

  await withCleanup(cleanup, () =>
    inOrder(favourites, petId => call('pets.AddFavorite', { petId }, asAdopter([])))
  );

  const swipes = swiped.map((petId, i) => ({
    petId,
    action: i % 2 === 0 ? ('SWIPE_ACTION_LIKE' as const) : ('SWIPE_ACTION_PASS' as const),
  }));
  if (swipes.length > 0) {
    const started = await withCleanup(cleanup, () =>
      call('matching.StartSession', {}, asAdopter([PETS_VIEW]))
    );
    const sessionId = str(objectAt(started, 'session').sessionId);
    if (sessionId === undefined) {
      throw new OpsError('INTERNAL', 'matching.StartSession returned no session id', cleanup);
    }
    await withCleanup(cleanup, () =>
      inOrder(swipes, ({ petId, action }) =>
        call('matching.RecordSwipe', { sessionId, petId, action }, asAdopter([PETS_VIEW]))
      )
    );
  }

  return {
    userId: adopter.userId,
    email: adopter.email,
    password: adopter.password,
    favouritePetIds: favourites,
    likedPetIds: swipes.filter(s => s.action === 'SWIPE_ACTION_LIKE').map(s => s.petId),
    passedPetIds: swipes.filter(s => s.action === 'SWIPE_ACTION_PASS').map(s => s.petId),
    nextSteps: `Sign in to the client app (app.client) with this email and password to see the favourites and swipe history. Remove it later with \`${deleteCommand(adopter.userId)}\`.`,
  };
};

export const deleteDemoEngagedAdopter = async (
  request: JsonObject,
  call: CallDownstream
): Promise<JsonObject> => {
  const { userId } = parseRequest(DeleteRequestSchema, request);

  const found = await call('auth.AdminGetUser', { userId }, { permissions: [ADMIN_USERS_READ] });
  if (!isDemoEmail(str(objectAt(found, 'user').email))) {
    throw new OpsError(
      'INVALID_ARGUMENT',
      `User ${userId} is not a demo account`,
      'delete-engaged-adopter only deactivates accounts made by `pnpm ops demo create-engaged-adopter`.'
    );
  }

  const asAdopter = { permissions: [], actingUserId: userId };
  const favourites = arrayAt(await call('pets.ListUserFavorites', {}, asAdopter), 'pets').flatMap(
    p => str(p.petId) ?? []
  );
  await inOrder(favourites, petId => call('pets.RemoveFavorite', { petId }, asAdopter));

  await call(
    'auth.DeactivateUser',
    { userId, reason: 'Demo engaged adopter removed' },
    { permissions: [ADMIN_USERS_DEACTIVATE] }
  );
  return { userId, status: 'deactivated', removedFavouriteCount: favourites.length };
};
