// Behaviour of the passkey ceremonies, driven by a software authenticator that
// signs real WebAuthn responses. A small in-memory store stands in for the
// tables; handlers.integration.test.ts runs the same flows on real Postgres.

import { randomUUID } from 'node:crypto';

import type { NatsConnection } from 'nats';
import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';

import type { Principal } from '@adopt-dont-shop/authz';
import type { UserId } from '@adopt-dont-shop/lib.types';

import { createSoftwareAuthenticator } from '../../test/helpers/software-authenticator.js';

import type { HandlerDeps, UserRow } from './handlers.js';
import { createPasskeyHandlers } from './passkey-handlers.js';
import type { PasskeyRow } from './passkey-store.js';

const principalFor = (userId: string): Principal => ({
  // UserId is a branded string with no runtime form.
  userId: userId as UserId,
  roles: ['adopter'],
  permissions: [],
});
const ALEX = principalFor('usr-1');
const SAM = principalFor('usr-2');

const USER: UserRow = {
  user_id: 'usr-1',
  email: 'alex@example.com',
  password: 'hash',
  first_name: 'Alex',
  last_name: null,
  email_verified: true,
  phone_verified: false,
  two_factor_enabled: false,
  two_factor_secret: null,
  two_factor_last_step: null,
  backup_codes: null,
  status: 'active',
  user_type: 'adopter',
  profile_image_url: null,
  bio: null,
  timezone: null,
  language: null,
  country: null,
  city: null,
  county: null,
  last_login_at: null,
  locked_until: null,
  login_attempts: 0,
  created_at: new Date('2026-01-01T00:00:00Z'),
  updated_at: new Date('2026-01-01T00:00:00Z'),
};

const handlers = createPasskeyHandlers({
  rpId: 'localhost',
  origins: ['http://localhost:3000', 'http://localhost:3001'],
});

function makeWorld(userOverrides: Partial<UserRow> = {}) {
  const user: UserRow = { ...USER, ...userOverrides };
  const passkeys = new Map<string, PasskeyRow>();
  const challenges = new Map<string, unknown>();

  const route = async (sql: string, params: unknown[] = []) => {
    if (/INSERT INTO auth\.webauthn_challenges/.test(sql)) {
      challenges.set(String(params[0]), params[1]);
    }
    if (/DELETE FROM auth\.webauthn_challenges\s+WHERE challenge/.test(sql)) {
      const [challenge, userId] = params;
      const found =
        challenges.has(String(challenge)) && challenges.get(String(challenge)) === userId;
      challenges.delete(String(challenge));
      return { rows: [], rowCount: found ? 1 : 0 };
    }
    if (/INSERT INTO auth\.passkeys/.test(sql)) {
      const credentialId = String(params[1]);
      if (passkeys.has(credentialId)) {
        return { rows: [], rowCount: 0 };
      }
      const row: PasskeyRow = {
        passkey_id: randomUUID(),
        user_id: String(params[0]),
        credential_id: credentialId,
        public_key: params[2] as Buffer, // the handler always passes a Buffer
        counter: String(params[3]),
        transports: params[4] as string[], // and a string array
        backed_up: params[5] === true,
        name: String(params[6]),
        created_at: new Date('2026-12-01T00:00:00Z'),
        last_used_at: null,
      };
      passkeys.set(credentialId, row);
      return { rows: [row], rowCount: 1 };
    }
    if (/UPDATE auth\.passkeys/.test(sql)) {
      const row = [...passkeys.values()].find(p => p.passkey_id === params[0]);
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (/DELETE FROM auth\.passkeys/.test(sql)) {
      const row = [...passkeys.values()].find(
        p => p.passkey_id === params[0] && p.user_id === params[1]
      );
      if (row) {
        passkeys.delete(row.credential_id);
      }
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (/FROM auth\.passkeys WHERE credential_id/.test(sql)) {
      const row = passkeys.get(String(params[0]));
      return { rows: row ? [row] : [] };
    }
    if (/FROM auth\.passkeys WHERE user_id/.test(sql)) {
      return { rows: [...passkeys.values()].filter(p => p.user_id === params[0]) };
    }
    if (/FROM auth\.users WHERE user_id/.test(sql)) {
      return { rows: params[0] === user.user_id ? [user] : [] };
    }
    return { rows: [], rowCount: 0 };
  };

  const client = { query: vi.fn(route), release: vi.fn() };
  const publish = vi.fn();
  const passwordOk = vi.fn().mockResolvedValue(true);
  const deps: HandlerDeps = {
    // Only connect/query and publish are used by the code under test.
    pool: { query: vi.fn(route), connect: async () => client } as unknown as Pool,
    nats: { publish, jetstream: () => ({ publish }) } as unknown as NatsConnection,
    passwordHasher: { compare: passwordOk, hash: vi.fn() },
    tokenIssuer: {
      mint: async () => ({
        pair: {
          accessToken: 'access',
          refreshToken: 'refresh',
          accessExpiresAt: '2030-01-01T00:00:00Z',
          refreshExpiresAt: '2030-01-01T00:00:00Z',
        },
        accessJti: 'jti-a',
        accessExpiresAt: new Date('2030-01-01'),
        refreshJti: 'jti-r',
        refreshExpiresAt: new Date('2030-01-01'),
      }),
      verifyAccess: vi.fn(),
      verifyRefresh: vi.fn(),
    },
    encryptionKey: 'a'.repeat(64),
  };

  // The audit trail, as [action, outcome] pairs.
  const audited = (): unknown[] =>
    publish.mock.calls
      .filter(([subject]) => subject === 'auth.actionTaken')
      .map(([, data]) => {
        const event = JSON.parse(
          typeof data === 'string' ? data : new TextDecoder().decode(data)
        ) as Record<string, unknown>;
        const payload = (event.payload ?? event) as Record<string, unknown>;
        return [payload.action ?? event.action, payload.outcome ?? event.outcome];
      });

  return { deps, user, passwordOk, audited };
}

type World = ReturnType<typeof makeWorld>;
type Device = ReturnType<typeof createSoftwareAuthenticator>;

const beginRegistration = async ({ deps }: World): Promise<string> =>
  (await handlers.beginPasskeyRegistration(deps, ALEX, { password: 'pw' })).optionsJson;

const register = async (world: World, device: Device, name = 'Laptop') =>
  handlers.finishPasskeyRegistration(world.deps, ALEX, {
    name,
    credentialJson: device.create(await beginRegistration(world)),
  });

const beginLogin = async ({ deps }: World): Promise<string> =>
  (await handlers.beginPasskeyLogin(deps, null, {})).optionsJson;

const signIn = async (world: World, device: Device, ceremony?: Parameters<Device['get']>[1]) =>
  handlers.finishPasskeyLogin(world.deps, null, {
    credentialJson: device.get(await beginLogin(world), ceremony),
  });

describe('registering a passkey', () => {
  it('stores the passkey under the given name and audits it', async () => {
    const world = makeWorld();
    const { passkey } = await register(world, createSoftwareAuthenticator(), '  Work laptop ');

    expect(passkey?.name).toBe('Work laptop');
    const { passkeys } = await handlers.listPasskeys(world.deps, ALEX, {});
    expect(passkeys).toEqual([passkey]);
    expect(world.audited()).toContainEqual(['passkey.add', 'success']);
  });

  it('names an unnamed passkey "Passkey"', async () => {
    const { passkey } = await register(makeWorld(), createSoftwareAuthenticator(), ' ');
    expect(passkey?.name).toBe('Passkey');
  });

  it('gives no options when the password is wrong', async () => {
    const world = makeWorld();
    world.passwordOk.mockResolvedValue(false);
    const res = await handlers.beginPasskeyRegistration(world.deps, ALEX, { password: 'no' });
    expect(res).toEqual({ verified: false, twoFactorRequired: false, optionsJson: '' });
  });

  it('asks a 2FA account for its code first', async () => {
    const world = makeWorld({ two_factor_enabled: true });
    const res = await handlers.beginPasskeyRegistration(world.deps, ALEX, { password: 'pw' });
    expect(res).toEqual({ verified: false, twoFactorRequired: true, optionsJson: '' });
  });

  it('requires a password', async () => {
    const { deps } = makeWorld();
    await expect(
      handlers.beginPasskeyRegistration(deps, ALEX, { password: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('answers NOT_FOUND for a deleted account', async () => {
    const { deps } = makeWorld();
    await expect(
      handlers.beginPasskeyRegistration(deps, SAM, { password: 'pw' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('tells the browser which passkeys the account already has', async () => {
    const world = makeWorld();
    await register(world, createSoftwareAuthenticator());
    const options = JSON.parse(await beginRegistration(world));
    expect(options.excludeCredentials).toHaveLength(1);
  });

  it('refuses the same passkey twice', async () => {
    const world = makeWorld();
    const device = createSoftwareAuthenticator();
    await register(world, device);
    await expect(register(world, device)).rejects.toMatchObject({ code: 'ALREADY_EXISTS' });
  });

  it('refuses a name over 64 characters', async () => {
    await expect(
      register(makeWorld(), createSoftwareAuthenticator(), 'x'.repeat(65))
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it.each([
    ['another site', { origin: 'https://evil.example' }],
    ['a device that did not verify the user', { userVerified: false }],
  ])('refuses a credential from %s', async (_label, ceremony) => {
    const world = makeWorld();
    const credentialJson = createSoftwareAuthenticator().create(
      await beginRegistration(world),
      ceremony
    );
    await expect(
      handlers.finishPasskeyRegistration(world.deps, ALEX, { name: '', credentialJson })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it("refuses another user's challenge", async () => {
    const world = makeWorld();
    const credentialJson = createSoftwareAuthenticator().create(await beginRegistration(world));
    await expect(
      handlers.finishPasskeyRegistration(world.deps, SAM, { name: '', credentialJson })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('refuses a malformed credential', async () => {
    const { deps } = makeWorld();
    await expect(
      handlers.finishPasskeyRegistration(deps, ALEX, { name: '', credentialJson: 'not json' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });
});

describe('signing in with a passkey', () => {
  it('opens a session', async () => {
    const world = makeWorld();
    const device = createSoftwareAuthenticator();
    await register(world, device);

    const session = await signIn(world, device);

    expect(session.user?.userId).toBe('usr-1');
    expect(session.tokens?.accessToken).toBe('access');
    expect(world.audited()).toContainEqual(['login', 'success']);
  });

  it('needs no TOTP code on a 2FA account', async () => {
    const world = makeWorld();
    const device = createSoftwareAuthenticator();
    await register(world, device);
    world.user.two_factor_enabled = true;
    expect((await signIn(world, device)).tokens).toBeDefined();
  });

  it('works from every configured app', async () => {
    const world = makeWorld();
    const device = createSoftwareAuthenticator();
    await register(world, device);
    const session = await signIn(world, device, { origin: 'http://localhost:3001' });
    expect(session.tokens).toBeDefined();
  });

  it('refuses a replayed answer', async () => {
    const world = makeWorld();
    const device = createSoftwareAuthenticator();
    await register(world, device);
    const credentialJson = device.get(await beginLogin(world));
    await handlers.finishPasskeyLogin(world.deps, null, { credentialJson });
    await expect(
      handlers.finishPasskeyLogin(world.deps, null, { credentialJson })
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it.each([
    ['another site', { origin: 'https://evil.example' }],
    ['a device that did not verify the user', { userVerified: false }],
  ])('refuses and audits an answer from %s', async (_label, ceremony) => {
    const world = makeWorld();
    const device = createSoftwareAuthenticator();
    await register(world, device);
    await expect(signIn(world, device, ceremony)).rejects.toMatchObject({
      code: 'UNAUTHENTICATED',
    });
    expect(world.audited()).toContainEqual(['login', 'denied']);
  });

  it('refuses an answer signed by a different key', async () => {
    const world = makeWorld();
    const device = createSoftwareAuthenticator();
    await register(world, device);
    const optionsJson = await beginLogin(world);
    const forged = JSON.parse(createSoftwareAuthenticator().get(optionsJson));
    const { id, rawId } = JSON.parse(device.get(optionsJson));
    await expect(
      handlers.finishPasskeyLogin(world.deps, null, {
        credentialJson: JSON.stringify({ ...forged, id, rawId }),
      })
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('gives an unknown passkey and a malformed one the same answer', async () => {
    const world = makeWorld();
    const invalid = { code: 'UNAUTHENTICATED', message: 'invalid passkey' };
    await expect(signIn(world, createSoftwareAuthenticator())).rejects.toMatchObject(invalid);
    await expect(
      handlers.finishPasskeyLogin(world.deps, null, { credentialJson: '{}' })
    ).rejects.toMatchObject(invalid);
  });

  it.each<[string, Partial<UserRow>]>([
    ['locked', { locked_until: new Date(Date.now() + 60_000) }],
    ['suspended', { status: 'suspended', suspended_until: null }],
    ['deactivated', { status: 'deactivated' }],
    ['unverified', { email_verified: false }],
  ])('refuses a %s account', async (_label, state) => {
    const world = makeWorld();
    const device = createSoftwareAuthenticator();
    await register(world, device);
    Object.assign(world.user, state);
    await expect(signIn(world, device)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(world.audited()).toContainEqual(['login', 'denied']);
  });
});

describe('removing a passkey', () => {
  it('stops it signing in', async () => {
    const world = makeWorld();
    const device = createSoftwareAuthenticator();
    const { passkey } = await register(world, device);

    await handlers.deletePasskey(world.deps, ALEX, { passkeyId: passkey?.passkeyId ?? '' });

    await expect(signIn(world, device)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(world.audited()).toContainEqual(['passkey.remove', 'success']);
  });

  it("does not remove another user's passkey", async () => {
    const world = makeWorld();
    const { passkey } = await register(world, createSoftwareAuthenticator());
    await expect(
      handlers.deletePasskey(world.deps, SAM, { passkeyId: passkey?.passkeyId ?? '' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
