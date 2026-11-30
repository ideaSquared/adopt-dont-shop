import { z } from 'zod';

import { ADMIN_USERS_DEACTIVATE, ADMIN_USERS_UPDATE } from '@adopt-dont-shop/lib.types';

import { createDemoAdopter, withAccountHint, type DemoAdopter } from './demo-accounts.js';
import { createDemoRescue, deleteDemoRescue, str } from './demo-rescue.js';
import { OpsError } from './errors.js';
import type { CallDownstream, JsonObject } from './registry.js';

// `pnpm ops demo create-kit` / `delete-kit`: one login for every app in a
// single command, so a tester can be handed a full set without anyone signing
// up or waiting for an email. It chains the other demo commands; the admin and
// the moderator are demo adopters promoted by a step that is a super admin
// over that one demo account.

const MAX_USERS = 10;

const CreateRequestSchema = z.object({});

const DeleteRequestSchema = z.object({
  rescueId: z.uuid(),
  userIds: z.array(z.uuid()).max(MAX_USERS).default([]),
});

const parseRequest = <T>(schema: z.ZodType<T>, request: JsonObject): T => {
  const parsed = schema.safeParse(request);
  if (!parsed.success) {
    throw new OpsError(
      'INVALID_ARGUMENT',
      `Invalid request: ${parsed.error.issues.map(i => `${i.path.join('.')} ${i.message}`).join('; ')}`,
      `rescueId is a UUID; userIds is up to ${MAX_USERS} UUIDs.`
    );
  }
  return parsed.data;
};

export const validateCreateKitRequest = (request: JsonObject): void => {
  parseRequest(CreateRequestSchema, request);
};

export const validateDeleteKitRequest = (request: JsonObject): void => {
  parseRequest(DeleteRequestSchema, request);
};

const deleteCommand = (rescueId: string, userIds: readonly string[]): string =>
  `pnpm ops demo delete-kit ${rescueId}${userIds.length === 0 ? '' : ` --user-ids ${userIds.join(',')}`}`;

// Re-throw a step failure with the command that removes what the kit made so far.
const withKitCleanup = async <T>(
  rescueId: string,
  userIds: readonly string[],
  step: () => Promise<T>
): Promise<T> => {
  try {
    return await step();
  } catch (err) {
    const base =
      err instanceof OpsError
        ? err
        : new OpsError('INTERNAL', 'Unexpected failure', 'Check the service.ops logs.');
    throw new OpsError(
      base.code,
      base.message,
      `${base.hint} Remove the rest of this kit with \`${deleteCommand(rescueId, userIds)}\`.`
    );
  }
};

const createElevatedAccount = async (
  call: CallDownstream,
  lastName: string,
  userType: 'USER_ROLE_ADMIN' | 'USER_ROLE_MODERATOR'
): Promise<DemoAdopter> => {
  const account = await createDemoAdopter(call, { lastName });
  try {
    await call(
      'auth.AdminUpdateUser',
      { userId: account.userId, userType },
      { permissions: [ADMIN_USERS_UPDATE], superAdminOverUserId: account.userId }
    );
  } catch (err) {
    throw withAccountHint(account.userId, account.email, err);
  }
  return account;
};

export const createDemoKit = async (
  request: JsonObject,
  call: CallDownstream
): Promise<JsonObject> => {
  parseRequest(CreateRequestSchema, request);
  const rescue = await createDemoRescue({}, call);
  const rescueId = str(rescue.rescueId) ?? '';

  const adopter = await withKitCleanup(rescueId, [], () => createDemoAdopter(call));
  const admin = await withKitCleanup(rescueId, [adopter.userId], () =>
    createElevatedAccount(call, 'Admin', 'USER_ROLE_ADMIN')
  );
  const moderator = await withKitCleanup(rescueId, [adopter.userId, admin.userId], () =>
    createElevatedAccount(call, 'Moderator', 'USER_ROLE_MODERATOR')
  );

  return {
    rescueId,
    rescueName: rescue.rescueName,
    adopterUserId: adopter.userId,
    adopterEmail: adopter.email,
    adopterPassword: adopter.password,
    rescueOwnerUserId: rescue.ownerUserId,
    rescueOwnerEmail: rescue.ownerEmail,
    rescueOwnerPassword: rescue.ownerPassword,
    adminUserId: admin.userId,
    adminEmail: admin.email,
    adminPassword: admin.password,
    moderatorUserId: moderator.userId,
    moderatorEmail: moderator.email,
    moderatorPassword: moderator.password,
    nextSteps: `Hand these logins to testers: adopter for the client app, rescue owner for the rescue app, admin and moderator for the admin app. Remove everything later with \`${deleteCommand(rescueId, [adopter.userId, admin.userId, moderator.userId])}\`.`,
  };
};

export const deleteDemoKit = async (
  request: JsonObject,
  call: CallDownstream
): Promise<JsonObject> => {
  const { rescueId, userIds } = parseRequest(DeleteRequestSchema, request);

  // Accounts go first: deactivation is idempotent, so the command can be
  // re-run if a later step fails. Each call is refused by service.ops unless
  // the account has a generated demo email.
  await userIds.reduce<Promise<void>>(async (prev, userId) => {
    await prev;
    await call(
      'auth.DeactivateUser',
      { userId, reason: 'Demo kit removed' },
      { permissions: [ADMIN_USERS_DEACTIVATE], superAdminOverUserId: userId }
    );
  }, Promise.resolve());

  const removed = await deleteDemoRescue({ rescueId }, call);
  const ownerIds = Array.isArray(removed.deactivatedUserIds)
    ? removed.deactivatedUserIds.flatMap(id => str(id) ?? [])
    : [];

  return {
    rescueId,
    deletedPetIds: removed.deletedPetIds,
    deactivatedUserIds: [...userIds, ...ownerIds],
  };
};
