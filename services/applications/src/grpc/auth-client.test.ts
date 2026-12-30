import { status, type Metadata } from '@grpc/grpc-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createAuthClient } from './auth-client';

type StubCallback = (err: unknown, res?: unknown) => void;

const stub = vi.hoisted(() => ({ getUserName: vi.fn(), close: vi.fn() }));

vi.mock('@adopt-dont-shop/proto', () => ({
  AuthV1: {
    AuthServiceClient: vi.fn(function AuthServiceClient() {
      return stub;
    }),
  },
}));

const metadata = {} as Metadata;
const failWith = (code: number) =>
  stub.getUserName.mockImplementation((_req, _md, _opts, cb: StubCallback) =>
    cb(Object.assign(new Error(`grpc ${code}`), { code }))
  );

describe('createAuthClient', () => {
  beforeEach(() => {
    stub.getUserName.mockReset();
    stub.close.mockReset();
  });

  it('returns the first name only, never the surname', async () => {
    stub.getUserName.mockImplementation((_req, _md, _opts, cb: StubCallback) =>
      cb(null, { userId: 'u1', firstName: 'Priya', lastName: 'Watson' })
    );

    const client = createAuthClient({ address: 'auth:6002' });

    await expect(client.getFirstName('u1', metadata)).resolves.toBe('Priya');
    expect(stub.getUserName.mock.calls[0][0]).toEqual({ userId: 'u1' });
  });

  it('returns an empty name for an account that is gone', async () => {
    failWith(status.NOT_FOUND);

    await expect(
      createAuthClient({ address: 'auth:6002' }).getFirstName('u1', metadata)
    ).resolves.toBe('');
  });

  it('rejects any other failure after one attempt', async () => {
    failWith(status.UNAVAILABLE);

    await expect(
      createAuthClient({ address: 'auth:6002' }).getFirstName('u1', metadata)
    ).rejects.toMatchObject({ code: status.UNAVAILABLE });
    expect(stub.getUserName).toHaveBeenCalledTimes(1);
  });

  it('sets a deadline on the call', async () => {
    failWith(status.NOT_FOUND);
    const before = Date.now();

    await createAuthClient({ address: 'auth:6002', deadlineMs: 1_000 }).getFirstName(
      'u1',
      metadata
    );

    const { deadline } = stub.getUserName.mock.calls[0][2] as { deadline: Date };
    expect(deadline.getTime()).toBeGreaterThanOrEqual(before + 1_000);
    expect(deadline.getTime()).toBeLessThanOrEqual(Date.now() + 1_000);
  });

  it('closes the underlying channel', () => {
    createAuthClient({ address: 'auth:6002' }).close();

    expect(stub.close).toHaveBeenCalledTimes(1);
  });
});
