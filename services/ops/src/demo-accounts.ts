import { ADMIN_USERS_SEARCH, ADMIN_USERS_UPDATE } from '@adopt-dont-shop/lib.types';

import {
  ALPHANUMERIC,
  DEMO_EMAIL_PATTERN,
  generatePassword,
  randomString,
  str,
} from './demo-rescue.js';
import { OpsError } from './errors.js';
import type { CallDownstream, JsonObject } from './registry.js';

// Reusable demo adopter creation, shared by `demo create-adopter` and any demo
// command that needs a throwaway applicant. Public sign-up (`auth.Register`) is
// enumeration-safe and returns no user id, so the new account is looked up by
// its generated email and then activated and verified as an admin would.

export const isDemoEmail = (email: string | undefined): boolean =>
  email !== undefined && DEMO_EMAIL_PATTERN.test(email);

export type DemoAdopter = {
  readonly userId: string;
  readonly email: string;
  readonly password: string;
  readonly firstName: string;
};

const usersIn = (json: JsonObject): readonly JsonObject[] =>
  Array.isArray(json.users)
    ? json.users.filter((v): v is JsonObject => typeof v === 'object' && v !== null)
    : [];

const findUserIdByEmail = async (
  call: CallDownstream,
  email: string
): Promise<string | undefined> => {
  const res = await call(
    'auth.SearchUsers',
    { search: email, limit: 10 },
    { permissions: [ADMIN_USERS_SEARCH] }
  );
  // The search is a substring match, so require the exact address.
  return str(usersIn(res).find(u => str(u.email) === email)?.userId);
};

export const withAccountHint = (userId: string, email: string, err: unknown): OpsError => {
  const base =
    err instanceof OpsError
      ? err
      : new OpsError('INTERNAL', 'Unexpected failure', 'Check the service.ops logs.');
  return new OpsError(
    base.code,
    base.message,
    `The account ${userId} (${email}) was already created. Remove it with \`pnpm ops demo delete-adopter ${userId}\`.`
  );
};

export type DemoUserType =
  | 'USER_ROLE_ADMIN'
  | 'USER_ROLE_MODERATOR'
  | 'USER_ROLE_RESCUE_STAFF'
  | 'USER_ROLE_RESCUE_VOLUNTEER';

// Only a super admin may hand these out; the step is one over that one demo account.
const ELEVATED_USER_TYPES: ReadonlySet<DemoUserType> = new Set([
  'USER_ROLE_ADMIN',
  'USER_ROLE_MODERATOR',
]);

// Create a verified, active adopter that can sign in to the client app (unless
// `activate: false`, which skips the activation and verification). Throws
// an OpsError whose hint names the account if a step fails after it exists.
export const createDemoAdopter = async (
  call: CallDownstream,
  options: {
    readonly firstName?: string;
    readonly lastName?: string;
    // false leaves the account as sign-up made it (pending, email unverified).
    readonly activate?: boolean;
  } = {}
): Promise<DemoAdopter> => {
  const firstName = options.firstName ?? 'Demo';
  const lastName = options.lastName ?? 'Adopter';
  const email = `demo-${randomString(ALPHANUMERIC, 10)}@example.com`;
  const password = generatePassword();

  await call(
    'auth.Register',
    {
      email,
      password,
      firstName,
      lastName,
      termsAccepted: true,
      privacyPolicyAccepted: true,
    },
    { permissions: [] }
  );

  // The account exists from here on, so every failure names it.
  const userId = await findUserIdByEmail(call, email).catch((err: unknown) => {
    const base =
      err instanceof OpsError
        ? err
        : new OpsError('INTERNAL', 'Unexpected failure', 'Check the service.ops logs.');
    throw new OpsError(
      base.code,
      base.message,
      `An account for ${email} was probably created. Find it with \`pnpm ops auth search-users --search ${email}\` (after \`pnpm ops unlock any\`) and remove it with \`pnpm ops demo delete-adopter <userId>\`.`
    );
  });
  if (userId === undefined) {
    throw new OpsError(
      'INTERNAL',
      'auth.Register created no account for the generated email',
      `Look for ${email} in the admin app; run the command again if it is absent.`
    );
  }

  if (options.activate !== false) {
    try {
      await call(
        'auth.AdminUpdateUser',
        { userId, status: 'USER_STATUS_ACTIVE', emailVerified: true },
        { permissions: [ADMIN_USERS_UPDATE] }
      );
    } catch (err) {
      throw withAccountHint(userId, email, err);
    }
  }

  return { userId, email, password, firstName };
};

// A demo adopter given another role. Admin and moderator are promoted by a step
// that is a super admin over that one account; service.ops refuses that unless
// the account has a generated demo email.
export const createDemoAccountWithRole = async (
  call: CallDownstream,
  lastName: string,
  userType: DemoUserType
): Promise<DemoAdopter> => {
  const account = await createDemoAdopter(call, { lastName });
  try {
    await call(
      'auth.AdminUpdateUser',
      { userId: account.userId, userType },
      {
        permissions: [ADMIN_USERS_UPDATE],
        ...(ELEVATED_USER_TYPES.has(userType) ? { superAdminOverUserId: account.userId } : {}),
      }
    );
  } catch (err) {
    throw withAccountHint(account.userId, account.email, err);
  }
  return account;
};
