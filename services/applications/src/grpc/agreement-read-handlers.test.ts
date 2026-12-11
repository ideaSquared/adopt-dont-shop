// Access and integrity rules for GetAgreement / DownloadAgreement that need no database. The
// real-Postgres suite is agreement-read-handlers.integration.test.ts.
import { createHash, randomUUID } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { APPLICATIONS_VIEW, type UserId } from '@adopt-dont-shop/lib.types';
import { makeNatsDouble, testPrincipal } from '@adopt-dont-shop/test-utils';

import type { HandlerDeps } from './adapter.js';
import { downloadAgreement, getAgreement } from './agreement-read-handlers.js';

const ADOPTER_ID = randomUUID();
const APPLICATION_ID = randomUUID();
const PDF = Buffer.from('%PDF-1.4 test');

const row = (overrides = {}) => ({
  agreement_id: randomUUID(),
  application_id: APPLICATION_ID,
  rescue_id: randomUUID(),
  signer_user_id: ADOPTER_ID,
  signed_at: new Date('2026-03-02T12:00:00Z'),
  template_version_id: randomUUID(),
  template_version_number: 2,
  pdf_sha256: createHash('sha256').update(PDF).digest('hex'),
  adopter_id: ADOPTER_ID,
  pdf: PDF,
  ...overrides,
});
// First query is the metadata row; a second (download only) returns the stored bytes.
const makeDeps = (rows: unknown[]): HandlerDeps => ({
  pool: {
    query: vi
      .fn()
      .mockResolvedValueOnce({ rows })
      .mockResolvedValue({ rows: rows.map(r => ({ pdf: (r as { pdf: Buffer }).pdf })) }),
  } as never,
  nats: makeNatsDouble().connection,
});
// UserId is a branded string with no runtime form, so a cast is the only way to build one.
const adopter = (userId: string) =>
  testPrincipal({
    userId: userId as UserId,
    roles: ['adopter'],
    permissions: [APPLICATIONS_VIEW],
  });

describe('agreement read handlers', () => {
  it('returns the bytes to the owner when the hash matches', async () => {
    const res = await downloadAgreement(makeDeps([row()]), adopter(ADOPTER_ID), {
      applicationId: APPLICATION_ID,
    });
    expect(Buffer.from(res.pdf).equals(PDF)).toBe(true);
  });

  it('fails with INTERNAL when the stored bytes do not match the recorded hash', async () => {
    const deps = makeDeps([row({ pdf: Buffer.from('%PDF-1.4 tampered') })]);
    await expect(
      downloadAgreement(deps, adopter(ADOPTER_ID), { applicationId: APPLICATION_ID })
    ).rejects.toMatchObject({ code: 'INTERNAL' });
  });

  it('does not read the PDF bytes for a refused caller', async () => {
    const deps = makeDeps([row()]);
    await downloadAgreement(deps, adopter(randomUUID()), { applicationId: APPLICATION_ID }).catch(
      () => undefined
    );
    expect(deps.pool.query).toHaveBeenCalledTimes(1);
  });

  it('answers a stranger exactly as it answers a missing agreement', async () => {
    const missing = await getAgreement(makeDeps([]), adopter(randomUUID()), {
      applicationId: APPLICATION_ID,
    }).catch((e: unknown) => e);
    const stranger = await getAgreement(makeDeps([row()]), adopter(randomUUID()), {
      applicationId: APPLICATION_ID,
    }).catch((e: unknown) => e);
    expect(stranger).toMatchObject({ code: 'NOT_FOUND' });
    expect(stranger).toEqual(missing);
  });

  it('rejects an anonymous caller', async () => {
    await expect(
      getAgreement(makeDeps([row()]), testPrincipal({ permissions: [] }), {
        applicationId: APPLICATION_ID,
      })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
