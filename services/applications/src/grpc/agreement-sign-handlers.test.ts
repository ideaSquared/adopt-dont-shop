// Request validation and authorisation for SignAgreement that need no database. State rules,
// the PDF record, events and concurrency are covered against real Postgres in
// agreement-sign-handlers.integration.test.ts.
import { randomUUID } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { APPLICATIONS_UPDATE, type UserId } from '@adopt-dont-shop/lib.types';
import { makeNatsDouble, testPrincipal } from '@adopt-dont-shop/test-utils';

import type { HandlerDeps } from './adapter.js';
import { makeSignAgreement } from './agreement-sign-handlers.js';

const ADOPTER_ID = randomUUID();
const clients = {
  petsClient: { getPet: vi.fn(), close: vi.fn() },
  rescueClient: { getRescue: vi.fn(), close: vi.fn() },
};
const signAgreement = makeSignAgreement(clients as never);

const makeDeps = (rows: unknown[]): HandlerDeps => ({
  pool: { query: vi.fn().mockResolvedValue({ rows }) } as never,
  nats: makeNatsDouble().connection,
});
const request = (overrides = {}) => ({
  applicationId: randomUUID(),
  templateVersionId: randomUUID(),
  typedName: 'Jamie Rivers',
  consent: true,
  ...overrides,
});
// UserId is a branded string with no runtime form, so a cast is the only way to build one.
const adopter = (userId: string = ADOPTER_ID) =>
  testPrincipal({
    userId: userId as UserId,
    roles: ['adopter'],
    permissions: [APPLICATIONS_UPDATE],
  });

describe('signAgreement request checks', () => {
  it.each([
    ['a blank typed name', { typedName: '  ' }],
    ['a one character typed name', { typedName: 'J' }],
    ['a typed name with control characters', { typedName: 'Ja\u0000mie' }],
    ['a 201 character typed name', { typedName: 'x'.repeat(201) }],
    ['consent not given', { consent: false }],
    ['a non-UUID application id', { applicationId: 'abc' }],
    ['a non-UUID template version id', { templateVersionId: '' }],
  ])('rejects %s before touching the database', async (_label, overrides) => {
    const deps = makeDeps([]);

    await expect(signAgreement(deps, adopter(), request(overrides))).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
    expect(deps.pool.query).not.toHaveBeenCalled();
  });

  it('answers NOT_FOUND for an unknown application', async () => {
    await expect(signAgreement(makeDeps([]), adopter(), request())).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('denies someone who is not the owning adopter', async () => {
    const deps = makeDeps([
      { application_id: 'a', user_id: ADOPTER_ID, pet_id: 'p', rescue_id: 'r', status: 'approved' },
    ]);

    await expect(signAgreement(deps, adopter(randomUUID()), request())).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('denies a super_admin: nobody signs on the adopter behalf', async () => {
    const deps = makeDeps([
      { application_id: 'a', user_id: ADOPTER_ID, pet_id: 'p', rescue_id: 'r', status: 'approved' },
    ]);
    const admin = testPrincipal({ userId: randomUUID() as UserId, roles: ['super_admin'] });

    await expect(signAgreement(deps, admin, request())).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('does not call pets or rescue for an application that is not approved', async () => {
    const deps = makeDeps([
      {
        application_id: 'a',
        user_id: ADOPTER_ID,
        pet_id: 'p',
        rescue_id: 'r',
        status: 'submitted',
      },
    ]);

    await expect(signAgreement(deps, adopter(), request())).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
    });
    expect(clients.petsClient.getPet).not.toHaveBeenCalled();
    expect(clients.rescueClient.getRescue).not.toHaveBeenCalled();
  });
});
