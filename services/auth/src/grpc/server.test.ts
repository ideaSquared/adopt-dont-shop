import { Metadata } from '@grpc/grpc-js';
import type { NatsConnection } from 'nats';
import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';

import { AuthV1 } from '@adopt-dont-shop/proto';

import type { AuthConfig } from '../config.js';

import type { HandlerDeps } from './handlers.js';
import { createGrpcServer } from './server.js';

const quietLogger = {
  info: () => undefined,
  error: () => undefined,
  warn: () => undefined,
  debug: () => undefined,
  silly: () => undefined,
} as unknown as ReturnType<typeof import('@adopt-dont-shop/observability').createLogger>;

const config: AuthConfig = {
  port: 5002,
  grpcPort: 6002,
  host: '127.0.0.1',
  environment: 'test',
  databaseUrl: 'postgres://test',
  schema: 'auth',
  natsUrl: 'nats://localhost:4222',
  applicationsGrpcUrl: 'localhost:6005',
  rescueGrpcUrl: 'localhost:6004',
  jwtSecret: 'access-secret',
  jwtRefreshSecret: 'refresh-secret',
  encryptionKey: 'a'.repeat(64),
  webauthn: { rpId: 'localhost', origins: ['http://localhost:3000'] },
};

const pool = {} as unknown as Pool;
const nats = {} as unknown as NatsConnection;
const passwordHasher: HandlerDeps['passwordHasher'] = { compare: vi.fn(), hash: vi.fn() };
const tokenIssuer: HandlerDeps['tokenIssuer'] = {
  mint: vi.fn(),
  verifyAccess: vi.fn(),
  verifyRefresh: vi.fn(),
};

describe('createGrpcServer', () => {
  it('registers all six AuthService methods on the grpc.Server', () => {
    const server = createGrpcServer({
      config,
      pool,
      nats,
      passwordHasher,
      tokenIssuer,
      logger: quietLogger,
    });

    const handlers = (server as unknown as { handlers: Map<string, unknown> }).handlers;

    expect(handlers.has('/adopt_dont_shop.auth.v1.AuthService/Login')).toBe(true);
    expect(handlers.has('/adopt_dont_shop.auth.v1.AuthService/Logout')).toBe(true);
    expect(handlers.has('/adopt_dont_shop.auth.v1.AuthService/RefreshToken')).toBe(true);
    expect(handlers.has('/adopt_dont_shop.auth.v1.AuthService/ValidateToken')).toBe(true);
    expect(handlers.has('/adopt_dont_shop.auth.v1.AuthService/GetMe')).toBe(true);
    expect(handlers.has('/adopt_dont_shop.auth.v1.AuthService/AssignRole')).toBe(true);
  });

  it('matches every path from the canonical AuthServiceService Definition table', () => {
    const definition = AuthV1.AuthServiceService;
    const expectedPaths = Object.values(definition).map(d => (d as { path: string }).path);

    const server = createGrpcServer({
      config,
      pool,
      nats,
      passwordHasher,
      tokenIssuer,
      logger: quietLogger,
    });
    const handlers = (server as unknown as { handlers: Map<string, unknown> }).handlers;

    for (const p of expectedPaths) {
      expect(handlers.has(p)).toBe(true);
    }
  });

  it('revokes the refresh token on logout when the caller has no valid access token', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ jti: 'jti-1' }] });
    const verifyRefresh = vi.fn().mockResolvedValue({ sub: 'usr-1', jti: 'jti-1', iat: 0, exp: 1 });
    const server = createGrpcServer({
      config,
      pool: { query } as unknown as Pool,
      nats,
      passwordHasher,
      tokenIssuer: { ...tokenIssuer, verifyRefresh },
      logger: quietLogger,
    });
    const { handlers } = server as unknown as {
      handlers: Map<string, { func: (call: unknown, callback: unknown) => void }>;
    };

    const response = await new Promise((resolve, reject) => {
      handlers
        .get('/adopt_dont_shop.auth.v1.AuthService/Logout')
        ?.func(
          { request: { refreshToken: 'refresh' }, metadata: new Metadata() },
          (err: unknown, res: unknown) => (err ? reject(err) : resolve(res))
        );
    });

    expect(verifyRefresh).toHaveBeenCalledWith('refresh');
    expect(response).toEqual({ revoked: true });
  });
});
