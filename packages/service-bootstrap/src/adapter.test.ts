import { Metadata, status, type ServerUnaryCall, type sendUnaryData } from '@grpc/grpc-js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  BASE_LOG_FIELDS,
  captureError,
  createLogger,
  memorySink,
} from '@adopt-dont-shop/observability';

import { adapt, adaptUnauth, HandlerError, type HandlerDeps } from './adapter.js';
import {
  PRINCIPAL_TOKEN_HEADER,
  resetDefaultPrincipalSigningKeyForTests,
  signPrincipalToken,
} from './principal-token.js';

vi.mock('@adopt-dont-shop/observability', async importOriginal => ({
  ...(await importOriginal<typeof import('@adopt-dont-shop/observability')>()),
  captureError: vi.fn(),
}));

function makeLogger() {
  const sink = memorySink();
  const logger = createLogger({ serviceName: 'test', fields: BASE_LOG_FIELDS, sink });
  return { logger, events: sink.events };
}

function buildMetadata(headers: Record<string, string>): Metadata {
  const m = new Metadata();
  for (const [k, v] of Object.entries(headers)) m.set(k, v);
  return m;
}

const VALID_HEADERS = {
  'x-user-id': 'usr-1',
  'x-user-roles': 'rescue_staff',
  'x-user-permissions': 'pets.read',
};

const deps = { pool: {}, nats: {} } as unknown as HandlerDeps;

function makeCall<Req>(request: Req, metadata: Metadata): ServerUnaryCall<Req, unknown> {
  return {
    request,
    metadata,
    sendMetadata: () => undefined,
  } as unknown as ServerUnaryCall<Req, unknown>;
}

describe('adapt — happy path', () => {
  it('passes the request and extracted principal to the handler', async () => {
    const handler = vi.fn(async (_d, principal, req: { ping: string }) => ({
      pong: req.ping,
      asUser: principal.userId,
    }));
    const { logger } = makeLogger();
    const wrapped = adapt('service.test', handler, { deps, logger });

    const callback = vi.fn() as unknown as sendUnaryData<unknown>;
    wrapped(makeCall({ ping: 'hi' }, buildMetadata(VALID_HEADERS)), callback);
    await new Promise(r => setImmediate(r));

    const [err, res] = vi.mocked(callback).mock.calls[0];
    expect(err).toBeNull();
    expect(res).toEqual({ pong: 'hi', asUser: 'usr-1' });
  });
});

describe('adapt — call metadata forwarding (ADS-931)', () => {
  it('passes the call metadata as the fourth handler argument', async () => {
    const handler = vi.fn(
      async (_d: HandlerDeps, _principal: unknown, _req: unknown, metadata: Metadata) => ({
        clientIp: metadata.get('x-client-ip')[0] ?? null,
      })
    );
    const { logger } = makeLogger();
    const wrapped = adapt('service.test', handler, { deps, logger });

    const callback = vi.fn() as unknown as sendUnaryData<unknown>;
    wrapped(
      makeCall({}, buildMetadata({ ...VALID_HEADERS, 'x-client-ip': '203.0.113.9' })),
      callback
    );
    await new Promise(r => setImmediate(r));

    const [err, res] = vi.mocked(callback).mock.calls[0];
    expect(err).toBeNull();
    expect(res).toEqual({ clientIp: '203.0.113.9' });
  });
});

describe('adapt — error code mapping (canonical CODE_TO_GRPC table)', () => {
  it('UNAUTHENTICATED when principal headers are missing', async () => {
    const handler = vi.fn();
    const { logger } = makeLogger();
    const wrapped = adapt('service.test', handler, { deps, logger });

    const callback = vi.fn() as unknown as sendUnaryData<unknown>;
    wrapped(makeCall({}, buildMetadata({})), callback);
    await new Promise(r => setImmediate(r));

    expect(handler).not.toHaveBeenCalled();
    const [err] = vi.mocked(callback).mock.calls[0];
    expect(err).toMatchObject({ code: status.UNAUTHENTICATED });
  });

  it.each([
    ['INVALID_ARGUMENT', status.INVALID_ARGUMENT],
    ['UNAUTHENTICATED', status.UNAUTHENTICATED],
    ['PERMISSION_DENIED', status.PERMISSION_DENIED],
    ['NOT_FOUND', status.NOT_FOUND],
    ['ALREADY_EXISTS', status.ALREADY_EXISTS],
    ['FAILED_PRECONDITION', status.FAILED_PRECONDITION],
    ['UNAVAILABLE', status.UNAVAILABLE],
    ['INTERNAL', status.INTERNAL],
  ] as const)('HandlerError("%s") → gRPC status %i', async (code, grpcCode) => {
    const handler = vi.fn(async () => {
      throw new HandlerError(code, 'oops');
    });
    const { logger } = makeLogger();
    const wrapped = adapt('service.test', handler, { deps, logger });

    const callback = vi.fn() as unknown as sendUnaryData<unknown>;
    wrapped(makeCall({}, buildMetadata(VALID_HEADERS)), callback);
    await new Promise(r => setImmediate(r));

    const [err] = vi.mocked(callback).mock.calls[0];
    expect(err).toMatchObject({ code: grpcCode, details: 'oops' });
  });

  it('ALREADY_EXISTS maps to gRPC status 6', async () => {
    const handler = vi.fn(async () => {
      throw new HandlerError('ALREADY_EXISTS', 'duplicate slug');
    });
    const { logger } = makeLogger();
    const wrapped = adapt('service.test', handler, { deps, logger });

    const callback = vi.fn() as unknown as sendUnaryData<unknown>;
    wrapped(makeCall({}, buildMetadata(VALID_HEADERS)), callback);
    await new Promise(r => setImmediate(r));

    const [err] = vi.mocked(callback).mock.calls[0];
    expect(err).toMatchObject({ code: 6 }); // status.ALREADY_EXISTS === 6
  });

  it('unknown errors → INTERNAL with scrubbed message AND logger.error', async () => {
    const handler = vi.fn(async () => {
      throw new Error('pg: connection lost');
    });
    const { logger, events } = makeLogger();
    const wrapped = adapt('service.test', handler, { deps, logger });

    const callback = vi.fn() as unknown as sendUnaryData<unknown>;
    wrapped(makeCall({}, buildMetadata(VALID_HEADERS)), callback);
    await new Promise(r => setImmediate(r));

    const [err] = vi.mocked(callback).mock.calls[0];
    expect(err).toMatchObject({ code: status.INTERNAL, details: 'internal error' });
    expect((err as Error).message).toBe('internal error');
    expect(events.find(e => e.level === 'error')).toMatchObject({
      message: 'unhandled handler error',
      error: { message: 'pg: connection lost' },
    });
  });
});

describe('adapt — error reports carry the request id', () => {
  afterEach(() => {
    vi.mocked(captureError).mockReset();
  });

  it('reports an unknown error tagged with the request id from the call metadata', async () => {
    const boom = new Error('pg: connection lost');
    const handler = vi.fn(async () => {
      throw boom;
    });
    const { logger, events } = makeLogger();
    const wrapped = adapt('service.test', handler, { deps, logger });

    const callback = vi.fn() as unknown as sendUnaryData<unknown>;
    wrapped(
      makeCall({}, buildMetadata({ ...VALID_HEADERS, 'x-request-id': 'req-from-gateway' })),
      callback
    );
    await new Promise(r => setImmediate(r));

    expect(captureError).toHaveBeenCalledWith(boom, 'req-from-gateway');
    expect(events.find(e => e.level === 'error')?.meta).toMatchObject({
      requestId: 'req-from-gateway',
    });
  });

  it('reports an unknown error from an unauthenticated handler too', async () => {
    const boom = new Error('boom');
    const handler = vi.fn(async () => {
      throw boom;
    });
    const { logger } = makeLogger();
    const wrapped = adaptUnauth('service.test', handler, { deps, logger });

    const callback = vi.fn() as unknown as sendUnaryData<unknown>;
    wrapped(makeCall({}, buildMetadata({ 'x-request-id': 'req-unauth' })), callback);
    await new Promise(r => setImmediate(r));

    expect(captureError).toHaveBeenCalledWith(boom, 'req-unauth');
  });

  it('does not report caller errors (HandlerError)', async () => {
    const handler = vi.fn(async () => {
      throw new HandlerError('NOT_FOUND', 'pet not found');
    });
    const { logger } = makeLogger();
    const wrapped = adapt('service.test', handler, { deps, logger });

    const callback = vi.fn() as unknown as sendUnaryData<unknown>;
    wrapped(makeCall({}, buildMetadata(VALID_HEADERS)), callback);
    await new Promise(r => setImmediate(r));

    expect(captureError).not.toHaveBeenCalled();
  });
});

describe('adapt — signed principal verification (ADS-800)', () => {
  const SIGNING_KEY = 'adapter-test-key';
  const TOKEN_PRINCIPAL = {
    userId: 'usr-signed',
    roles: ['admin'],
    permissions: ['pets.read'],
  };

  afterEach(() => {
    delete process.env.PRINCIPAL_SIGNING_KEY;
    resetDefaultPrincipalSigningKeyForTests();
  });

  it('takes the principal from a valid token, ignoring forged headers', async () => {
    const handler = vi.fn(async (_d, principal) => ({ userId: principal.userId }));
    const { logger } = makeLogger();
    const wrapped = adapt('service.test', handler, {
      deps,
      logger,
      principalVerification: { signingKey: SIGNING_KEY },
    });

    const callback = vi.fn() as unknown as sendUnaryData<unknown>;
    const metadata = buildMetadata({
      ...VALID_HEADERS, // forged / informational headers say usr-1
      [PRINCIPAL_TOKEN_HEADER]: signPrincipalToken(TOKEN_PRINCIPAL, SIGNING_KEY),
    });
    wrapped(makeCall({}, metadata), callback);
    await new Promise(r => setImmediate(r));

    const [err, res] = vi.mocked(callback).mock.calls[0];
    expect(err).toBeNull();
    expect(res).toEqual({ userId: 'usr-signed' });
  });

  it('UNAUTHENTICATED when verification is configured and the token is missing', async () => {
    const handler = vi.fn();
    const { logger } = makeLogger();
    const wrapped = adapt('service.test', handler, {
      deps,
      logger,
      principalVerification: { signingKey: SIGNING_KEY },
    });

    const callback = vi.fn() as unknown as sendUnaryData<unknown>;
    wrapped(makeCall({}, buildMetadata(VALID_HEADERS)), callback);
    await new Promise(r => setImmediate(r));

    expect(handler).not.toHaveBeenCalled();
    const [err] = vi.mocked(callback).mock.calls[0];
    expect(err).toMatchObject({ code: status.UNAUTHENTICATED });
  });

  it('UNAUTHENTICATED when the token is signed with the wrong key', async () => {
    const handler = vi.fn();
    const { logger } = makeLogger();
    const wrapped = adapt('service.test', handler, {
      deps,
      logger,
      principalVerification: { signingKey: SIGNING_KEY },
    });

    const callback = vi.fn() as unknown as sendUnaryData<unknown>;
    const metadata = buildMetadata({
      [PRINCIPAL_TOKEN_HEADER]: signPrincipalToken(TOKEN_PRINCIPAL, 'wrong-key'),
    });
    wrapped(makeCall({}, metadata), callback);
    await new Promise(r => setImmediate(r));

    expect(handler).not.toHaveBeenCalled();
    const [err] = vi.mocked(callback).mock.calls[0];
    expect(err).toMatchObject({ code: status.UNAUTHENTICATED });
  });

  it('picks up PRINCIPAL_SIGNING_KEY from the environment when no explicit config is passed', async () => {
    process.env.PRINCIPAL_SIGNING_KEY = SIGNING_KEY;
    resetDefaultPrincipalSigningKeyForTests();

    const handler = vi.fn(async (_d, principal) => ({ userId: principal.userId }));
    const { logger } = makeLogger();
    const wrapped = adapt('service.test', handler, { deps, logger });

    // Headers alone are no longer enough…
    const rejected = vi.fn() as unknown as sendUnaryData<unknown>;
    wrapped(makeCall({}, buildMetadata(VALID_HEADERS)), rejected);
    await new Promise(r => setImmediate(r));
    expect(vi.mocked(rejected).mock.calls[0][0]).toMatchObject({
      code: status.UNAUTHENTICATED,
    });

    // …but a signed token is.
    const accepted = vi.fn() as unknown as sendUnaryData<unknown>;
    wrapped(
      makeCall(
        {},
        buildMetadata({
          [PRINCIPAL_TOKEN_HEADER]: signPrincipalToken(TOKEN_PRINCIPAL, SIGNING_KEY),
        })
      ),
      accepted
    );
    await new Promise(r => setImmediate(r));
    const [err, res] = vi.mocked(accepted).mock.calls[0];
    expect(err).toBeNull();
    expect(res).toEqual({ userId: 'usr-signed' });
  });

  it('adaptUnauth with verification: forged headers without a token → null principal', async () => {
    const handler = vi.fn(async (_d, principal) => ({ principal }));
    const { logger } = makeLogger();
    const wrapped = adaptUnauth('service.test', handler, {
      deps,
      logger,
      principalVerification: { signingKey: SIGNING_KEY },
    });

    const callback = vi.fn() as unknown as sendUnaryData<unknown>;
    wrapped(makeCall({}, buildMetadata(VALID_HEADERS)), callback);
    await new Promise(r => setImmediate(r));

    const [err, res] = vi.mocked(callback).mock.calls[0];
    expect(err).toBeNull();
    expect((res as { principal: null }).principal).toBeNull();
  });
});

describe('adaptUnauth — principal optional', () => {
  it('passes null principal when no headers present', async () => {
    const handler = vi.fn(async (_d, principal) => ({ principal }));
    const { logger } = makeLogger();
    const wrapped = adaptUnauth('service.test', handler, { deps, logger });

    const callback = vi.fn() as unknown as sendUnaryData<unknown>;
    wrapped(makeCall({}, buildMetadata({})), callback);
    await new Promise(r => setImmediate(r));

    const [err, res] = vi.mocked(callback).mock.calls[0];
    expect(err).toBeNull();
    expect((res as { principal: null }).principal).toBeNull();
  });

  it('passes extracted principal when headers are present', async () => {
    const handler = vi.fn(async (_d, principal) => ({ userId: principal?.userId ?? null }));
    const { logger } = makeLogger();
    const wrapped = adaptUnauth('service.test', handler, { deps, logger });

    const callback = vi.fn() as unknown as sendUnaryData<unknown>;
    wrapped(makeCall({}, buildMetadata(VALID_HEADERS)), callback);
    await new Promise(r => setImmediate(r));

    const [err, res] = vi.mocked(callback).mock.calls[0];
    expect(err).toBeNull();
    expect((res as { userId: string }).userId).toBe('usr-1');
  });

  it('maps HandlerError codes including ALREADY_EXISTS', async () => {
    const handler = vi.fn(async () => {
      throw new HandlerError('ALREADY_EXISTS', 'slug taken');
    });
    const { logger } = makeLogger();
    const wrapped = adaptUnauth('service.test', handler, { deps, logger });

    const callback = vi.fn() as unknown as sendUnaryData<unknown>;
    wrapped(makeCall({}, buildMetadata({})), callback);
    await new Promise(r => setImmediate(r));

    const [err] = vi.mocked(callback).mock.calls[0];
    expect(err).toMatchObject({ code: status.ALREADY_EXISTS });
  });
});
