import { z } from 'zod';

import {
  ADMIN_SECURITY_MANAGE,
  ADMIN_USERS_DEACTIVATE,
  ADMIN_USERS_READ,
  ADMIN_USERS_UPDATE,
} from '@adopt-dont-shop/lib.types';

import { createDemoAdopter, isDemoEmail, withAccountHint } from './demo-accounts.js';
import { objectAt, str } from './demo-rescue.js';
import { OpsError } from './errors.js';
import type { CallDownstream, JsonObject } from './registry.js';

// `pnpm ops demo create-adopter` / `delete-adopter`: a throwaway adopter login
// for testing the client app in dev and staging. There is no RPC that
// soft-deletes a user, so delete-adopter deactivates (the same action the admin
// app uses); the row stays but the account can no longer sign in.
//
// `state` makes accounts for sign-in edge cases. Every state starts from a
// normal sign-up; all but `unverified` then activate the account (verified
// email) and apply the state through an existing auth RPC.

// The names of the proto DemoAdopterState enum, which is what the request is
// normalised to before it gets here.
const STATES = [
  'DEMO_ADOPTER_STATE_ACTIVE',
  'DEMO_ADOPTER_STATE_UNVERIFIED',
  'DEMO_ADOPTER_STATE_DEACTIVATED',
  'DEMO_ADOPTER_STATE_LOCKED',
  'DEMO_ADOPTER_STATE_SUSPENDED',
] as const;
type State = (typeof STATES)[number];

const CreateRequestSchema = z.object({
  firstName: z.string().trim().min(1).max(100).optional(),
  state: z.enum(STATES).optional(),
});

const DeleteRequestSchema = z.object({ userId: z.uuid() });

const parseRequest = <T>(schema: z.ZodType<T>, request: JsonObject): T => {
  const parsed = schema.safeParse(request);
  if (!parsed.success) {
    throw new OpsError(
      'INVALID_ARGUMENT',
      `Invalid request: ${parsed.error.issues.map(i => `${i.path.join('.')} ${i.message}`).join('; ')}`,
      `firstName is 1 to 100 characters; state is one of ${STATES.join(', ')}; userId is a UUID.`
    );
  }
  return parsed.data;
};

export const validateCreateAdopterRequest = (request: JsonObject): void => {
  parseRequest(CreateRequestSchema, request);
};

export const validateDeleteAdopterRequest = (request: JsonObject): void => {
  parseRequest(DeleteRequestSchema, request);
};

const REASON = 'Demo adopter in a test state';

const NEXT_STEPS: Record<State, string> = {
  DEMO_ADOPTER_STATE_ACTIVE: 'Sign in to the client app (app.client) with this email and password.',
  DEMO_ADOPTER_STATE_UNVERIFIED:
    'Sign in to the client app (app.client) with this email and password: the email is not verified.',
  DEMO_ADOPTER_STATE_DEACTIVATED:
    'Sign in to the client app (app.client) with this email and password: the account is deactivated, so sign-in is refused.',
  DEMO_ADOPTER_STATE_LOCKED:
    'Sign in to the client app (app.client) with this email and password: the account is locked, so sign-in is refused even with the right password.',
  DEMO_ADOPTER_STATE_SUSPENDED:
    'Sign in to the client app (app.client) with this email and password: the account is suspended, so sign-in is refused.',
};

// Puts an activated adopter into its state. ACTIVE and UNVERIFIED need nothing
// here.
const applyState = (state: State, userId: string, call: CallDownstream): Promise<unknown> => {
  switch (state) {
    case 'DEMO_ADOPTER_STATE_DEACTIVATED':
      return call(
        'auth.DeactivateUser',
        { userId, reason: REASON },
        { permissions: [ADMIN_USERS_DEACTIVATE] }
      );
    case 'DEMO_ADOPTER_STATE_LOCKED':
      return call(
        'auth.AdminLockAccount',
        { userId, reason: REASON },
        { permissions: [ADMIN_SECURITY_MANAGE] }
      );
    case 'DEMO_ADOPTER_STATE_SUSPENDED':
      return call(
        'auth.AdminUpdateUser',
        { userId, status: 'USER_STATUS_SUSPENDED' },
        { permissions: [ADMIN_USERS_UPDATE] }
      );
    default:
      return Promise.resolve();
  }
};

export const createDemoAdopterAccount = async (
  request: JsonObject,
  call: CallDownstream
): Promise<JsonObject> => {
  const input = parseRequest(CreateRequestSchema, request);
  const state = input.state ?? 'DEMO_ADOPTER_STATE_ACTIVE';
  const adopter = await createDemoAdopter(call, {
    ...(input.firstName === undefined ? {} : { firstName: input.firstName }),
    activate: state !== 'DEMO_ADOPTER_STATE_UNVERIFIED',
  });
  await applyState(state, adopter.userId, call).catch((err: unknown) => {
    throw withAccountHint(adopter.userId, adopter.email, err);
  });
  return {
    userId: adopter.userId,
    email: adopter.email,
    password: adopter.password,
    state,
    nextSteps: `${NEXT_STEPS[state]} Remove it later with \`pnpm ops demo delete-adopter ${adopter.userId}\`.`,
  };
};

export const deleteDemoAdopterAccount = async (
  request: JsonObject,
  call: CallDownstream
): Promise<JsonObject> => {
  const { userId } = parseRequest(DeleteRequestSchema, request);

  const found = await call('auth.AdminGetUser', { userId }, { permissions: [ADMIN_USERS_READ] });
  const user = objectAt(found, 'user');
  if (!isDemoEmail(str(user.email))) {
    throw new OpsError(
      'INVALID_ARGUMENT',
      `User ${userId} is not a demo account`,
      'delete-adopter only deactivates accounts made by `pnpm ops demo create-adopter`.'
    );
  }

  await call(
    'auth.DeactivateUser',
    { userId, reason: 'Demo adopter removed' },
    { permissions: [ADMIN_USERS_DEACTIVATE] }
  );
  return { userId, status: 'deactivated' };
};
