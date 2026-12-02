import { randomInt } from 'node:crypto';

import { z } from 'zod';

import {
  ADMIN_SECURITY_MANAGE,
  ADMIN_USERS_DEACTIVATE,
  ADMIN_USERS_READ,
  ADMIN_USERS_UPDATE,
  PETS_CREATE,
  PETS_DELETE,
  PETS_MANAGE_ANY,
  PETS_VIEW,
} from '@adopt-dont-shop/lib.types';
import { NewPasswordSchema } from '@adopt-dont-shop/lib.validation';

import { OpsError } from './errors.js';
import type { CallDownstream, JsonObject } from './registry.js';

// `pnpm ops demo create-rescue` / `delete-rescue`: throwaway rescues for testing
// in dev and staging. Each step calls an existing RPC with a principal holding
// only the permissions that handler checks. Nothing here rolls back across
// services: a failure names what was already created so it can be deleted.

export const ALPHANUMERIC = 'abcdefghijklmnopqrstuvwxyz0123456789';
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER = 'abcdefghijkmnpqrstuvwxyz';
const DIGITS = '23456789';
const SYMBOLS = '!@#$%^&*-_=+';
const PASSWORD_BODY_LENGTH = 16;
const MAX_PETS = 10;
const DEFAULT_PETS = 3;
const PET_PAGE_LIMIT = 100;
const MAX_PET_PAGES = 50;

// Demo owners get generated addresses on example.com (reserved, never
// delivered). delete-rescue only acts on rescues whose email matches.
export const DEMO_EMAIL_PATTERN = /^demo-[a-z0-9]{10}@example\.com$/;

const pick = (alphabet: string): string => alphabet[randomInt(alphabet.length)];
export const randomString = (alphabet: string, length: number): string =>
  Array.from({ length }, () => pick(alphabet)).join('');

export const generatePassword = (): string => {
  const all = UPPER + LOWER + DIGITS + SYMBOLS;
  const password = [
    pick(UPPER),
    pick(LOWER),
    pick(DIGITS),
    pick(SYMBOLS),
    randomString(all, PASSWORD_BODY_LENGTH),
  ].join('');
  // The auth service enforces the same rule; failing here is a generator bug.
  return NewPasswordSchema.parse(password);
};

const SAMPLE_PETS = [
  { name: 'Biscuit', type: 'PET_TYPE_DOG', gender: 'PET_GENDER_MALE', size: 'PET_SIZE_MEDIUM' },
  { name: 'Luna', type: 'PET_TYPE_CAT', gender: 'PET_GENDER_FEMALE', size: 'PET_SIZE_SMALL' },
  { name: 'Bramble', type: 'PET_TYPE_DOG', gender: 'PET_GENDER_FEMALE', size: 'PET_SIZE_LARGE' },
  { name: 'Otis', type: 'PET_TYPE_CAT', gender: 'PET_GENDER_MALE', size: 'PET_SIZE_SMALL' },
  { name: 'Pepper', type: 'PET_TYPE_RABBIT', gender: 'PET_GENDER_FEMALE', size: 'PET_SIZE_SMALL' },
] as const;

const AGE_GROUPS = ['PET_AGE_GROUP_YOUNG', 'PET_AGE_GROUP_ADULT', 'PET_AGE_GROUP_SENIOR'] as const;

export type SamplePet = {
  readonly name: string;
  readonly type: string;
  readonly gender: string;
  readonly size: string;
  readonly ageGroup: string;
  readonly ageYears?: number;
};

// The default sample: five fixed pets, then repeats of them numbered.
const defaultSample = (i: number): SamplePet => {
  const sample = SAMPLE_PETS[i % SAMPLE_PETS.length];
  return {
    ...sample,
    name: i < SAMPLE_PETS.length ? sample.name : `${sample.name} ${i + 1}`,
    ageGroup: AGE_GROUPS[i % AGE_GROUPS.length],
  };
};

const VARIED_NAMES = [
  'Biscuit',
  'Luna',
  'Bramble',
  'Otis',
  'Pepper',
  'Maple',
  'Juniper',
  'Rocket',
  'Nutmeg',
  'Willow',
  'Ziggy',
  'Clover',
  'Mochi',
  'Hazel',
  'Archie',
  'Poppy',
  'Basil',
  'Sage',
  'Teddy',
  'Olive',
  'Finn',
  'Daisy',
  'Waffles',
  'Pickle',
] as const;
const VARIED_TYPES = [
  'PET_TYPE_DOG',
  'PET_TYPE_CAT',
  'PET_TYPE_RABBIT',
  'PET_TYPE_SMALL_MAMMAL',
  'PET_TYPE_BIRD',
] as const;
const VARIED_GENDERS = ['PET_GENDER_MALE', 'PET_GENDER_FEMALE', 'PET_GENDER_UNKNOWN'] as const;
const VARIED_SIZES = [
  'PET_SIZE_EXTRA_SMALL',
  'PET_SIZE_SMALL',
  'PET_SIZE_MEDIUM',
  'PET_SIZE_LARGE',
  'PET_SIZE_EXTRA_LARGE',
] as const;
const VARIED_AGES = [
  { ageGroup: 'PET_AGE_GROUP_BABY', ageYears: 0 },
  { ageGroup: 'PET_AGE_GROUP_YOUNG', ageYears: 1 },
  { ageGroup: 'PET_AGE_GROUP_ADULT', ageYears: 4 },
  { ageGroup: 'PET_AGE_GROUP_SENIOR', ageYears: 9 },
] as const;

// Sample number `n` of a large run: each attribute cycles at its own period
// (5, 3, 5 shifted every 5, 4) so filters and search see many combinations, and
// every name is unique across the run.
export const variedSample = (n: number): SamplePet => {
  const base = VARIED_NAMES[n % VARIED_NAMES.length];
  return {
    name: n < VARIED_NAMES.length ? base : `${base} ${Math.floor(n / VARIED_NAMES.length) + 1}`,
    type: VARIED_TYPES[n % VARIED_TYPES.length],
    gender: VARIED_GENDERS[n % VARIED_GENDERS.length],
    size: VARIED_SIZES[(n + Math.floor(n / VARIED_SIZES.length)) % VARIED_SIZES.length],
    ...VARIED_AGES[n % VARIED_AGES.length],
  };
};

const CreateRequestSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  petCount: z.number().int().min(0).max(MAX_PETS).optional(),
  verified: z.boolean().optional(),
});

const DeleteRequestSchema = z.object({ rescueId: z.uuid() });

const parseRequest = <T>(schema: z.ZodType<T>, request: JsonObject): T => {
  const parsed = schema.safeParse(request);
  if (!parsed.success) {
    throw new OpsError(
      'INVALID_ARGUMENT',
      `Invalid request: ${parsed.error.issues.map(i => `${i.path.join('.')} ${i.message}`).join('; ')}`,
      `petCount is 0 to ${MAX_PETS}; verified is true or false; rescueId is a UUID.`
    );
  }
  return parsed.data;
};

export const validateCreateRequest = (request: JsonObject): void => {
  parseRequest(CreateRequestSchema, request);
};

export const validateDeleteRequest = (request: JsonObject): void => {
  parseRequest(DeleteRequestSchema, request);
};

export const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

export const objectAt = (json: JsonObject, key: string): JsonObject => {
  const value = json[key];
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonObject) // narrowed: a non-null, non-array object
    : {};
};

export const arrayAt = (json: JsonObject, key: string): readonly JsonObject[] => {
  const value = json[key];
  return Array.isArray(value)
    ? value.filter((v): v is JsonObject => typeof v === 'object' && v !== null)
    : [];
};

const RESCUE_CLEANUP =
  'Remove it with `pnpm ops demo delete-rescue <rescueId>` (or deactivate the owner with `pnpm ops auth deactivate-user <userId>` if no rescue was made).';

// Re-throw a step failure with the ids created so far in the hint.
const withCreated = async <T>(
  created: readonly string[],
  step: () => Promise<T>,
  cleanup: string = RESCUE_CLEANUP
): Promise<T> => {
  try {
    return await step();
  } catch (err) {
    if (created.length === 0) {
      throw err;
    }
    const base =
      err instanceof OpsError
        ? err
        : new OpsError('INTERNAL', 'Unexpected failure', 'Check the service.ops logs.');
    throw new OpsError(
      base.code,
      base.message,
      `Already created: ${created.join(', ')}. ${cleanup}`
    );
  }
};

// Tag put on every pet `demo create-pets` makes. pets.List has no tag filter,
// so delete-pets reads each pet's tagsJson and matches it itself.
export const DEMO_TAG = 'demo';

// Create `count` sample pets in a rescue, one pets.Create each. `created`
// lists what the caller already made, for the failure hint; `tags` and
// `cleanup` let a caller mark the pets and name its own cleanup command.
export const createSamplePets = async (
  call: CallDownstream,
  options: {
    readonly rescueId: string;
    readonly count: number;
    readonly created: readonly string[];
    readonly tags?: readonly string[];
    readonly cleanup?: string;
    // Pet number i of the run; defaults to the five fixed sample pets.
    readonly sample?: (i: number) => SamplePet;
  }
): Promise<string[]> => {
  const { rescueId, count, created, tags, cleanup, sample: sampleAt = defaultSample } = options;
  return Array.from({ length: count }, (_, i) => i).reduce<Promise<string[]>>(async (soFar, i) => {
    const ids = await soFar;
    const { name, type, gender, size, ageGroup, ageYears } = sampleAt(i);
    const pet = await withCreated(
      [...created, ...ids.map(p => `pet ${p}`)],
      () =>
        call(
          'pets.Create',
          {
            rescueId,
            name,
            type,
            gender,
            size,
            ageGroup,
            ...(ageYears === undefined ? {} : { ageYears }),
            shortDescription: 'A demo pet for testing.',
            ...(tags === undefined ? {} : { tagsJson: JSON.stringify(tags) }),
          },
          { permissions: [PETS_CREATE, PETS_MANAGE_ANY], rescueId }
        ),
      cleanup
    );
    const petId = str(objectAt(pet, 'pet').petId);
    return petId === undefined ? ids : [...ids, petId];
  }, Promise.resolve([]));
};

export type DemoRescue = {
  readonly rescueId: string;
  readonly rescueName: string;
  readonly ownerUserId: string;
  readonly ownerEmail: string;
  readonly ownerPassword: string;
  // What was made, for a caller's failure hint if a later step fails.
  readonly created: readonly string[];
};

// An active owner and a rescue, verified unless asked not to, no pets: the
// steps `create-rescue` and `create-volume` share.
export const createRescueWithOwner = async (
  call: CallDownstream,
  options: { readonly name?: string; readonly verified: boolean }
): Promise<DemoRescue> => {
  const id = randomString(ALPHANUMERIC, 10);
  const email = `demo-${id}@example.com`;
  const password = generatePassword();
  const rescueName = options.name ?? `Demo Rescue ${id.slice(0, 6)}`;
  const created: string[] = [];

  const registered = await call(
    'auth.RegisterRescueOwner',
    { email, password, firstName: 'Demo', lastName: 'Owner' },
    { permissions: [] }
  );
  const ownerUserId = str(objectAt(registered, 'user').userId);
  if (ownerUserId === undefined) {
    throw new OpsError(
      'ALREADY_EXISTS',
      'auth.RegisterRescueOwner created no owner account (the generated email is already in use)',
      'Run the command again; it generates a new address each time.'
    );
  }
  created.push(`owner user ${ownerUserId}`);

  await withCreated(created, () =>
    call(
      'auth.AdminUpdateUser',
      { userId: ownerUserId, status: 'USER_STATUS_ACTIVE', emailVerified: true },
      { permissions: [ADMIN_USERS_UPDATE] }
    )
  );

  const rescue = await withCreated(created, () =>
    call(
      'rescue.RegisterRescue',
      {
        ownerUserId,
        rescue: {
          name: rescueName,
          email,
          address: '1 Demo Street',
          city: 'London',
          postcode: 'SW1A 1AA',
          country: 'GB',
          description: 'A demo rescue for testing. Safe to delete.',
          contactPerson: 'Demo Owner',
          contactEmail: email,
        },
      },
      { permissions: [] }
    )
  );
  const rescueId = str(objectAt(rescue, 'rescue').rescueId);
  if (rescueId === undefined) {
    throw new OpsError(
      'INTERNAL',
      'rescue.RegisterRescue returned no rescue id',
      `Already created: owner user ${ownerUserId}. Deactivate it with \`pnpm ops auth deactivate-user ${ownerUserId}\`.`
    );
  }
  created.unshift(`rescue ${rescueId}`);

  if (options.verified) {
    await withCreated(created, () =>
      call(
        'rescue.Verify',
        {
          rescueId,
          toStatus: 'RESCUE_STATUS_VERIFIED',
          verificationSource: 'RESCUE_VERIFICATION_SOURCE_MANUAL',
        },
        { permissions: [ADMIN_SECURITY_MANAGE] }
      )
    );
  }

  return { rescueId, rescueName, ownerUserId, ownerEmail: email, ownerPassword: password, created };
};

export const createDemoRescue = async (
  request: JsonObject,
  call: CallDownstream
): Promise<JsonObject> => {
  const input = parseRequest(CreateRequestSchema, request);
  const verified = input.verified ?? true;
  const { created, ...ownerLogin } = await createRescueWithOwner(call, {
    name: input.name,
    verified,
  });
  const { rescueId } = ownerLogin;
  const signIn = 'Sign in to the rescue app with this email and password.';
  const removeLater = `Remove it later with \`pnpm ops demo delete-rescue ${rescueId}\`.`;

  // Left pending, the rescue waits in the admin verification queue. The pets
  // service refuses pets for a rescue that is not verified, so none are made.
  if (!verified) {
    return {
      ...ownerLogin,
      petIds: [],
      nextSteps: `${signIn} The rescue is pending verification: approve it in the admin app, and add pets with \`pnpm ops demo create-pets ${rescueId}\` once it is verified. ${removeLater}`,
    };
  }

  const petIds = await createSamplePets(call, {
    rescueId,
    count: input.petCount ?? DEFAULT_PETS,
    created,
  });

  return {
    ...ownerLogin,
    petIds,
    nextSteps: `${signIn} ${removeLater}`,
  };
};

export const listAllPets = async (
  call: CallDownstream,
  rescueId: string
): Promise<readonly JsonObject[]> => {
  const page = async (cursor: string | undefined, n: number): Promise<readonly JsonObject[]> => {
    const res = await call(
      'pets.List',
      { rescueIdFilter: rescueId, limit: PET_PAGE_LIMIT, ...(cursor ? { cursor } : {}) },
      { permissions: [PETS_VIEW], rescueId }
    );
    const pets = arrayAt(res, 'pets');
    const next = str(res.nextCursor);
    return next === undefined || n + 1 >= MAX_PET_PAGES
      ? pets
      : [...pets, ...(await page(next, n + 1))];
  };
  return page(undefined, 0);
};

const listAllPetIds = async (call: CallDownstream, rescueId: string): Promise<string[]> =>
  (await listAllPets(call, rescueId)).flatMap(p => str(p.petId) ?? []);

// A demo rescue is one whose staff are all demo accounts. The rescue's own
// email can't be checked: rescue.Get zeroes every field for an operator
// principal, which carries no roles. Returns the staff user ids; throws unless
// the rescue is a demo rescue. Staff lookups need the rescue, so read them
// before it is deleted.
export const demoRescueStaffUserIds = async (
  call: CallDownstream,
  rescueId: string,
  refusalHint: string
): Promise<string[]> => {
  const staff = await call(
    'rescue.ListStaffMembers',
    { rescueId },
    { permissions: [ADMIN_SECURITY_MANAGE] }
  );
  const staffUserIds = arrayAt(staff, 'staffMembers').flatMap(m => str(m.userId) ?? []);
  const staffEmails = await staffUserIds.reduce<Promise<string[]>>(async (soFar, userId) => {
    const emails = await soFar;
    const user = await call('auth.AdminGetUser', { userId }, { permissions: [ADMIN_USERS_READ] });
    return [...emails, str(objectAt(user, 'user').email) ?? ''];
  }, Promise.resolve([]));
  if (staffEmails.length === 0 || !staffEmails.every(email => DEMO_EMAIL_PATTERN.test(email))) {
    throw new OpsError('INVALID_ARGUMENT', `Rescue ${rescueId} is not a demo rescue`, refusalHint);
  }
  return staffUserIds;
};

export const deleteDemoRescue = async (
  request: JsonObject,
  call: CallDownstream
): Promise<JsonObject> => {
  const { rescueId } = parseRequest(DeleteRequestSchema, request);

  const demoUserIds = await demoRescueStaffUserIds(
    call,
    rescueId,
    'delete-rescue only removes rescues made by `pnpm ops demo create-rescue`, whose staff are all demo accounts.'
  );

  // Pets live in their own schema and do not see the rescue's soft delete, so
  // each is soft-deleted to take it off public listings.
  const petIds = await listAllPetIds(call, rescueId);
  await petIds.reduce<Promise<void>>(async (prev, petId) => {
    await prev;
    await call('pets.Delete', { petId }, { permissions: [PETS_DELETE, PETS_MANAGE_ANY], rescueId });
  }, Promise.resolve());

  // Accounts are deactivated before the rescue is deleted: deactivation is
  // idempotent, so if any step fails the command can simply be re-run, and the
  // rescue (with its staff list) is still there to find them.
  await demoUserIds.reduce<Promise<void>>(async (prev, userId) => {
    await prev;
    await call(
      'auth.DeactivateUser',
      { userId, reason: 'Demo rescue removed' },
      { permissions: [ADMIN_USERS_DEACTIVATE] }
    );
  }, Promise.resolve());

  await call('rescue.Delete', { rescueId }, { permissions: [ADMIN_SECURITY_MANAGE] });

  return { rescueId, deletedPetIds: petIds, deactivatedUserIds: demoUserIds };
};
