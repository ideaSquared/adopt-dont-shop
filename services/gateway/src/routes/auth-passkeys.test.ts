import { Metadata, status as grpcStatus, type ServiceError } from '@grpc/grpc-js';
import cookie from '@fastify/cookie';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthV1 } from '@adopt-dont-shop/proto';

import { stubClient } from '../../test/helpers/stub-client.js';
import type { AuthClient } from '../grpc-clients/auth-client.js';

import { registerPasskeyRoutes } from './auth-passkeys.js';

const grpcError = (code: grpcStatus, details: string): ServiceError =>
  Object.assign(new Error(details), { code, details, metadata: new Metadata() });

const CREDENTIAL = { id: 'cred', type: 'public-key', response: { clientDataJSON: 'abc' } };
const PASSKEY = {
  passkeyId: 'pk-1',
  name: 'Laptop',
  backedUp: true,
  createdAt: '2026-12-01T00:00:00Z',
};

const rpc = {
  beginPasskeyLogin: vi.fn(),
  finishPasskeyLogin: vi.fn(),
  beginPasskeyRegistration: vi.fn(),
  finishPasskeyRegistration: vi.fn(),
  listPasskeys: vi.fn(),
  deletePasskey: vi.fn(),
};
const publicRoutes = new Set<string>();
let app: FastifyInstance;

const post = (path: string, payload?: object) =>
  app.inject({ method: 'POST', url: `/api/v1/auth/passkeys/${path}`, payload });

beforeEach(async () => {
  vi.resetAllMocks();
  publicRoutes.clear();
  app = Fastify({ logger: false });
  app.addHook('onRoute', route => {
    if (route.config?.public) {
      publicRoutes.add(route.url);
    }
  });
  await app.register(cookie);
  await registerPasskeyRoutes(app, { client: stubClient<AuthClient>(rpc) });
});

afterEach(() => app.close());

it('leaves only the two login routes open to signed-out visitors', () => {
  expect([...publicRoutes]).toEqual([
    '/api/v1/auth/passkeys/login/options',
    '/api/v1/auth/passkeys/login/verify',
  ]);
});

describe('passkey login', () => {
  it('returns the WebAuthn options unchanged', async () => {
    const options = { challenge: 'c', rpId: 'localhost', userVerification: 'required' };
    rpc.beginPasskeyLogin.mockResolvedValue({ optionsJson: JSON.stringify(options) });
    const res = await post('login/options');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ options });
  });

  it('sets the session cookies and keeps the tokens out of the body', async () => {
    rpc.finishPasskeyLogin.mockResolvedValue({
      user: {
        userId: 'usr-1',
        email: 'alex@example.com',
        userType: AuthV1.UserRole.USER_ROLE_ADOPTER,
        status: AuthV1.UserStatus.USER_STATUS_ACTIVE,
        emailVerified: true,
        phoneVerified: false,
        twoFactorEnabled: false,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      tokens: {
        accessToken: 'a.jwt',
        refreshToken: 'r.jwt',
        accessExpiresAt: '2030-01-01T00:00:00Z',
        refreshExpiresAt: '2030-01-01T00:00:00Z',
      },
      permissions: ['pets.read'],
    });

    const res = await post('login/verify', { credential: CREDENTIAL });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      user: { userId: 'usr-1', userType: 'adopter', status: 'active' },
      permissions: ['pets.read'],
    });
    expect(res.body).not.toContain('.jwt');
    expect(res.cookies.map(c => c.value)).toEqual(expect.arrayContaining(['a.jwt', 'r.jwt']));
    expect(JSON.parse(rpc.finishPasskeyLogin.mock.calls[0]?.[0].credentialJson)).toEqual(
      CREDENTIAL
    );
  });

  it('answers 401 without cookies for an invalid passkey', async () => {
    rpc.finishPasskeyLogin.mockRejectedValue(
      grpcError(grpcStatus.UNAUTHENTICATED, 'invalid passkey')
    );
    const res = await post('login/verify', { credential: CREDENTIAL });
    expect(res.statusCode).toBe(401);
    expect(res.cookies).toEqual([]);
  });

  it('rejects a body without a credential', async () => {
    expect((await post('login/verify', {})).statusCode).toBe(400);
    expect(rpc.finishPasskeyLogin).not.toHaveBeenCalled();
  });
});

describe('adding a passkey', () => {
  it('returns the creation options once the password checks out', async () => {
    rpc.beginPasskeyRegistration.mockResolvedValue({
      verified: true,
      twoFactorRequired: false,
      optionsJson: '{"challenge":"c"}',
    });
    const res = await post('register/options', { password: 'pw', twoFactorToken: '123456' });
    expect(res.json()).toEqual({ options: { challenge: 'c' } });
    expect(rpc.beginPasskeyRegistration.mock.calls[0]?.[0]).toEqual({
      password: 'pw',
      twoFactorToken: '123456',
    });
  });

  it.each([
    [true, 'two_factor_required'],
    [false, 'credential_verification_failed'],
  ])('answers 401 when step-up fails (2FA needed: %s)', async (twoFactorRequired, error) => {
    rpc.beginPasskeyRegistration.mockResolvedValue({
      verified: false,
      twoFactorRequired,
      optionsJson: '',
    });
    const res = await post('register/options', { password: 'pw' });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ success: false, error });
  });

  it('answers 201 with the new passkey', async () => {
    rpc.finishPasskeyRegistration.mockResolvedValue({ passkey: PASSKEY });
    const res = await post('register/verify', { name: 'Laptop', credential: CREDENTIAL });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ passkey: PASSKEY });
  });

  it('answers 409 when the passkey is already registered', async () => {
    rpc.finishPasskeyRegistration.mockRejectedValue(
      grpcError(grpcStatus.ALREADY_EXISTS, 'passkey is already registered')
    );
    const res = await post('register/verify', { credential: CREDENTIAL });
    expect(res.statusCode).toBe(409);
  });
});

describe('managing passkeys', () => {
  it('lists them', async () => {
    rpc.listPasskeys.mockResolvedValue({ passkeys: [PASSKEY] });
    const res = await app.inject({ method: 'GET', url: '/api/v1/auth/passkeys' });
    expect(res.json()).toEqual({ passkeys: [PASSKEY] });
  });

  it('removes one with a 204', async () => {
    rpc.deletePasskey.mockResolvedValue({ deleted: true });
    const res = await app.inject({ method: 'DELETE', url: '/api/v1/auth/passkeys/pk-1' });
    expect(res.statusCode).toBe(204);
    expect(rpc.deletePasskey.mock.calls[0]?.[0]).toEqual({ passkeyId: 'pk-1' });
  });

  it.each(['GET', 'DELETE'] as const)('passes a %s failure through', async method => {
    const failure = grpcError(grpcStatus.NOT_FOUND, 'passkey not found');
    rpc.listPasskeys.mockRejectedValue(failure);
    rpc.deletePasskey.mockRejectedValue(failure);
    const url = `/api/v1/auth/passkeys${method === 'DELETE' ? '/pk-1' : ''}`;
    expect((await app.inject({ method, url })).statusCode).toBe(404);
  });
});
