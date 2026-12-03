import { z } from 'zod';

import { ADMIN_SECURITY_MANAGE, ADMIN_USERS_DEACTIVATE } from '@adopt-dont-shop/lib.types';

import { createDemoAccountWithRole, withAccountHint, type DemoUserType } from './demo-accounts.js';
import { demoRescueStaffUserIds } from './demo-rescue.js';
import { OpsError } from './errors.js';
import type { CallDownstream, JsonObject } from './registry.js';

// `pnpm ops demo create-staff` / `delete-staff` and `create-rescue-staff` /
// `delete-rescue-staff`: one standalone login with a staff role, for testing the
// admin and rescue apps with limited permissions. A rescue-level role is the
// user's auth role (rescue_staff or rescue_volunteer); the rescue service only
// records the membership, so the login is given the role and then added to the
// rescue.

type RoleSpec = {
  readonly key: string; // prefix of the `<key>Email` / `<key>Password` result pair
  readonly userType: DemoUserType;
  readonly lastName: string;
};

const PLATFORM_ROLES = {
  DEMO_STAFF_ROLE_ADMIN: { key: 'admin', userType: 'USER_ROLE_ADMIN', lastName: 'Admin' },
  DEMO_STAFF_ROLE_MODERATOR: {
    key: 'moderator',
    userType: 'USER_ROLE_MODERATOR',
    lastName: 'Moderator',
  },
} as const satisfies Record<string, RoleSpec>;

const RESCUE_ROLES = {
  DEMO_RESCUE_STAFF_ROLE_STAFF: {
    key: 'rescueStaff',
    userType: 'USER_ROLE_RESCUE_STAFF',
    lastName: 'Staff',
  },
  DEMO_RESCUE_STAFF_ROLE_VOLUNTEER: {
    key: 'rescueVolunteer',
    userType: 'USER_ROLE_RESCUE_VOLUNTEER',
    lastName: 'Volunteer',
  },
} as const satisfies Record<string, RoleSpec>;

const CreateStaffSchema = z.object({
  role: z.enum(['DEMO_STAFF_ROLE_ADMIN', 'DEMO_STAFF_ROLE_MODERATOR']),
});
const DeleteStaffSchema = z.object({ userId: z.uuid() });
const CreateRescueStaffSchema = z.object({
  rescueId: z.uuid(),
  role: z
    .enum(['DEMO_RESCUE_STAFF_ROLE_STAFF', 'DEMO_RESCUE_STAFF_ROLE_VOLUNTEER'])
    .default('DEMO_RESCUE_STAFF_ROLE_STAFF'),
});
const DeleteRescueStaffSchema = z.object({ rescueId: z.uuid(), userId: z.uuid() });

const parseRequest = <T>(schema: z.ZodType<T>, request: JsonObject, hint: string): T => {
  const parsed = schema.safeParse(request);
  if (!parsed.success) {
    throw new OpsError(
      'INVALID_ARGUMENT',
      `Invalid request: ${parsed.error.issues.map(i => `${i.path.join('.')} ${i.message}`).join('; ')}`,
      hint
    );
  }
  return parsed.data;
};

const CREATE_STAFF_HINT = 'role is admin or moderator.';
const DELETE_STAFF_HINT = 'userId is a UUID.';
const CREATE_RESCUE_STAFF_HINT = 'rescueId is a UUID; role is staff (default) or volunteer.';
const DELETE_RESCUE_STAFF_HINT = 'rescueId and userId are UUIDs.';

export const validateCreateStaffRequest = (request: JsonObject): void => {
  parseRequest(CreateStaffSchema, request, CREATE_STAFF_HINT);
};

export const validateDeleteStaffRequest = (request: JsonObject): void => {
  parseRequest(DeleteStaffSchema, request, DELETE_STAFF_HINT);
};

export const validateCreateRescueStaffRequest = (request: JsonObject): void => {
  parseRequest(CreateRescueStaffSchema, request, CREATE_RESCUE_STAFF_HINT);
};

export const validateDeleteRescueStaffRequest = (request: JsonObject): void => {
  parseRequest(DeleteRescueStaffSchema, request, DELETE_RESCUE_STAFF_HINT);
};

export const createDemoStaff = async (
  request: JsonObject,
  call: CallDownstream
): Promise<JsonObject> => {
  const { role } = parseRequest(CreateStaffSchema, request, CREATE_STAFF_HINT);
  const { key, userType, lastName } = PLATFORM_ROLES[role];
  const account = await createDemoAccountWithRole(call, lastName, userType);
  return {
    [`${key}UserId`]: account.userId,
    [`${key}Email`]: account.email,
    [`${key}Password`]: account.password,
    nextSteps: `Sign in to the admin app (app.admin) with this email and password. Remove it later with \`pnpm ops demo delete-staff ${account.userId}\`.`,
  };
};

export const deleteDemoStaff = async (
  request: JsonObject,
  call: CallDownstream
): Promise<JsonObject> => {
  const { userId } = parseRequest(DeleteStaffSchema, request, DELETE_STAFF_HINT);
  // An admin or moderator can only be deactivated by a super admin, and
  // service.ops grants that over this one account only if auth says it has a
  // generated demo email; anything else is refused before the call is made.
  await call(
    'auth.DeactivateUser',
    { userId, reason: 'Demo staff removed' },
    { permissions: [ADMIN_USERS_DEACTIVATE], superAdminOverUserId: userId }
  );
  return { userId, status: 'deactivated' };
};

export const createDemoRescueStaff = async (
  request: JsonObject,
  call: CallDownstream
): Promise<JsonObject> => {
  const { rescueId, role } = parseRequest(
    CreateRescueStaffSchema,
    request,
    CREATE_RESCUE_STAFF_HINT
  );
  const { key, userType, lastName } = RESCUE_ROLES[role];

  // Nothing is created in a rescue that is not a demo rescue.
  await demoRescueStaffUserIds(
    call,
    rescueId,
    'create-rescue-staff only adds staff to rescues made by `pnpm ops demo create-rescue`, whose staff are all demo accounts.'
  );

  const account = await createDemoAccountWithRole(call, lastName, userType);
  try {
    await call(
      'rescue.CreateStaffMember',
      { rescueId, userId: account.userId },
      { permissions: [ADMIN_SECURITY_MANAGE] }
    );
  } catch (err) {
    throw withAccountHint(account.userId, account.email, err);
  }

  return {
    rescueId,
    [`${key}UserId`]: account.userId,
    [`${key}Email`]: account.email,
    [`${key}Password`]: account.password,
    nextSteps: `Sign in to the rescue app (app.rescue) with this email and password. Remove it later with \`pnpm ops demo delete-rescue-staff ${rescueId} ${account.userId}\`.`,
  };
};

export const deleteDemoRescueStaff = async (
  request: JsonObject,
  call: CallDownstream
): Promise<JsonObject> => {
  const { rescueId, userId } = parseRequest(
    DeleteRescueStaffSchema,
    request,
    DELETE_RESCUE_STAFF_HINT
  );

  // Every staff member of a demo rescue is a demo account, so being on this
  // list is what makes the account safe to deactivate.
  const staffUserIds = await demoRescueStaffUserIds(
    call,
    rescueId,
    'delete-rescue-staff only removes staff from rescues made by `pnpm ops demo create-rescue`, whose staff are all demo accounts.'
  );
  if (!staffUserIds.includes(userId)) {
    throw new OpsError(
      'INVALID_ARGUMENT',
      `User ${userId} is not staff of demo rescue ${rescueId}`,
      'Check the rescueId and userId from the create-rescue-staff result.'
    );
  }
  if (staffUserIds.length === 1) {
    throw new OpsError(
      'FAILED_PRECONDITION',
      `User ${userId} is the only staff member of demo rescue ${rescueId}`,
      `Remove the whole rescue with \`pnpm ops demo delete-rescue ${rescueId}\` instead.`
    );
  }

  // Deactivation is idempotent and removal is not, so the account goes first:
  // if removal fails the command can be re-run.
  await call(
    'auth.DeactivateUser',
    { userId, reason: 'Demo rescue staff removed' },
    { permissions: [ADMIN_USERS_DEACTIVATE] }
  );
  await call(
    'rescue.RemoveStaffMember',
    { rescueId, userId },
    { permissions: [ADMIN_SECURITY_MANAGE] }
  );
  return { rescueId, userId, status: 'deactivated' };
};
