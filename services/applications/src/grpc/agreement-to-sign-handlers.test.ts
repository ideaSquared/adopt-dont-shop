// Access checks for GetAgreementToSign that need no database. What is returned, and when, is
// covered against real Postgres in agreement-to-sign-handlers.integration.test.ts.
import { randomUUID } from 'node:crypto';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { APPLICATIONS_VIEW, type UserId } from '@adopt-dont-shop/lib.types';
import { makeNatsDouble, testPrincipal } from '@adopt-dont-shop/test-utils';

import type { HandlerDeps } from './adapter.js';
import { makeGetAgreementToSign } from './agreement-to-sign-handlers.js';

const ADOPTER_ID = randomUUID();
const APPLICATION = {
  user_id: ADOPTER_ID,
  pet_id: 'p',
  rescue_id: 'r',
  status: 'approved',
};
const VERSION = { version_id: 'v1', title: 'Agreement', body: 'Text.' };

const clients = {
  petsClient: { getPet: vi.fn(), close: vi.fn() },
  rescueClient: { getRescue: vi.fn(), close: vi.fn() },
};
const getAgreementToSign = makeGetAgreementToSign(clients as never);

const makeDeps = (...results: unknown[][]): HandlerDeps => ({
  pool: {
    query: results.reduce<ReturnType<typeof vi.fn>>(
      (query, rows) => query.mockResolvedValueOnce({ rows }),
      vi.fn()
    ),
  } as never,
  nats: makeNatsDouble().connection,
});
// UserId is a branded string with no runtime form, so a cast is the only way to build one.
const principal = (overrides = {}) =>
  testPrincipal({
    userId: ADOPTER_ID as UserId,
    roles: ['adopter'],
    permissions: [APPLICATIONS_VIEW],
    ...overrides,
  });
const request = () => ({ applicationId: randomUUID() });

describe('getAgreementToSign', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clients.petsClient.getPet.mockResolvedValue({ pet: { name: 'Biscuit' } });
    clients.rescueClient.getRescue.mockResolvedValue({ rescue: { name: 'Happy Tails' } });
  });

  it('gives the owning adopter the text and the names to fill in', async () => {
    const res = await getAgreementToSign(
      makeDeps([APPLICATION], [VERSION]),
      principal(),
      request()
    );
    expect(res.agreement).toEqual({
      templateVersionId: 'v1',
      title: 'Agreement',
      body: 'Text.',
      petName: 'Biscuit',
      rescueName: 'Happy Tails',
      contentSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
  });

  it('rejects a malformed application id before touching the database', async () => {
    const deps = makeDeps();
    await expect(
      getAgreementToSign(deps, principal(), { applicationId: 'abc' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(deps.pool.query).not.toHaveBeenCalled();
  });

  it.each([
    ['a missing application', [], principal()],
    ['another adopter', [APPLICATION], principal({ userId: randomUUID() })],
    ['a super_admin', [APPLICATION], principal({ userId: randomUUID(), roles: ['super_admin'] })],
    ['the owner without the view permission', [APPLICATION], principal({ permissions: [] })],
  ])('answers NOT_FOUND for %s and reads no agreement text', async (_label, rows, caller) => {
    const deps = makeDeps(rows);
    await expect(getAgreementToSign(deps, caller, request())).rejects.toMatchObject({
      code: 'NOT_FOUND',
      message: 'application not found',
    });
    expect(deps.pool.query).toHaveBeenCalledTimes(1);
  });

  it('returns nothing, and asks no other service, when there is nothing to sign', async () => {
    const unapproved = makeDeps([{ ...APPLICATION, status: 'submitted' }]);
    expect(await getAgreementToSign(unapproved, principal(), request())).toEqual({});

    const noVersion = makeDeps([APPLICATION], []);
    expect(await getAgreementToSign(noVersion, principal(), request())).toEqual({});
    expect(clients.petsClient.getPet).not.toHaveBeenCalled();
  });

  it('reports UNAVAILABLE when the names cannot be read', async () => {
    clients.petsClient.getPet.mockRejectedValue({ code: 14 });
    await expect(
      getAgreementToSign(makeDeps([APPLICATION], [VERSION]), principal(), request())
    ).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });
});
