// Real-Postgres coverage for the cap on documents per application: a scripted pool cannot
// show that uploads arriving together are serialised, or that removed documents still count.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  APPLICATIONS_CREATE,
  APPLICATIONS_UPDATE,
  APPLICATIONS_VIEW,
  type UserId,
} from '@adopt-dont-shop/lib.types';
import {
  createTestDatabase,
  makeNatsDouble,
  testPrincipal,
  type TestDatabase,
} from '@adopt-dont-shop/test-utils';

import type { HandlerDeps } from './adapter.js';
import { addDocument, MAX_DOCUMENTS_PER_APPLICATION, removeDocument } from './document-handlers.js';
import { makeStartDraft } from './handlers.js';
import type { PetsClient } from './pets-client.js';

const DB_OPTIONS = {
  schemaPrefix: 'applications',
  migrationsDir: join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations'),
  registerTsxLoader: true,
} as const;

// randomUUID() returns a plain string; UserId is a branded string with no runtime
// representation, so a cast is the only way to construct one.
const adopter = testPrincipal({
  userId: randomUUID() as UserId,
  roles: ['adopter'],
  permissions: [APPLICATIONS_CREATE, APPLICATIONS_UPDATE, APPLICATIONS_VIEW],
});

// Only getPet is used; the cast is for the unused gRPC surface.
const petsClient = {
  getPet: vi.fn().mockResolvedValue({ pet: { rescueId: randomUUID() } }),
} as unknown as PetsClient;

describe.skipIf(!process.env.DATABASE_URL)('document cap (real Postgres)', () => {
  let db: TestDatabase;
  let deps: HandlerDeps;
  let applicationId: string;

  const add = () =>
    addDocument(deps, adopter, {
      applicationId,
      type: 'reference',
      filename: 'ref.pdf',
      url: `documents/${randomUUID()}.pdf`,
    });

  const fillTo = (total: number) =>
    db.pool.query(
      `INSERT INTO application_documents (document_id, application_id, type, filename, url)
       SELECT gen_random_uuid(), $1, 'reference', 'ref.pdf', 'documents/ref.pdf'
         FROM generate_series(1, $2::int)`,
      [applicationId, total]
    );

  beforeAll(async () => {
    db = await createTestDatabase(DB_OPTIONS);
    deps = { pool: db.pool, nats: makeNatsDouble().connection };
  }, 120_000);
  afterAll(async () => {
    await db.drop();
  });
  beforeEach(async () => {
    const draft = await makeStartDraft(petsClient)(deps, adopter, {
      adopterId: adopter.userId,
      petId: randomUUID(),
    });
    applicationId = draft.application?.applicationId ?? '';
  });

  it('lets exactly one of two uploads through when one place is left', async () => {
    await fillTo(MAX_DOCUMENTS_PER_APPLICATION - 1);

    const results = await Promise.allSettled([add(), add()]);

    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(r => r.status === 'rejected')).toMatchObject({
      reason: { code: 'FAILED_PRECONDITION' },
    });
  });

  it('gives no place back when a document is removed', async () => {
    await fillTo(MAX_DOCUMENTS_PER_APPLICATION - 1);
    const added = await add();

    await removeDocument(deps, adopter, {
      applicationId,
      documentId: added.document?.documentId ?? '',
    });

    await expect(add()).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
  });

  it('counts each application on its own', async () => {
    await fillTo(MAX_DOCUMENTS_PER_APPLICATION);
    const full = applicationId;
    const other = await makeStartDraft(petsClient)(deps, adopter, {
      adopterId: adopter.userId,
      petId: randomUUID(),
    });
    applicationId = other.application?.applicationId ?? '';

    expect(applicationId).not.toBe(full);
    await expect(add()).resolves.toMatchObject({ document: { applicationId } });
  });
});
