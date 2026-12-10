// Real-Postgres coverage for getPublicEmbedConfig: the handler's single JOIN is the whole public
// gate (live + verified + embedding on), and a mocked pool cannot prove the SQL runs or filters.
// Skipped when DATABASE_URL isn't set; see docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { makeNatsDouble, type TestDatabase } from '@adopt-dont-shop/test-utils';

import { createExclusiveTestDatabase } from '../test-support/exclusive-test-database.js';

import { getPublicEmbedConfig } from './embed-settings-handlers.js';
import type { HandlerDeps } from './handlers.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const SETUP_TIMEOUT_MS = 120_000;
const THEME = { primary: '#1A2B3C', background: '#ffffff', text: '#000000' };

let db: TestDatabase;

beforeAll(async () => {
  db = await createExclusiveTestDatabase({
    schemaPrefix: 'rescue',
    exactSchemaName: true,
    migrationsDir: MIGRATIONS_DIR,
    registerTsxLoader: true,
  });
}, SETUP_TIMEOUT_MS);

afterAll(async () => {
  await db?.drop();
}, SETUP_TIMEOUT_MS);

beforeEach(async () => {
  await db.pool.query('TRUNCATE rescue.rescues, rescue.event_outbox CASCADE');
});

const deps = (): HandlerDeps => ({ pool: db.pool, nats: makeNatsDouble().connection });

const insertRescue = async (opts: {
  status: string;
  embedEnabled?: boolean;
  theme?: unknown;
  deleted?: boolean;
}): Promise<string> => {
  const rescueId = randomUUID();
  await db.pool.query(
    `INSERT INTO rescue.rescues (rescue_id, name, email, address, city, zip_code, contact_person, status, deleted_at)
     VALUES ($1, $2, $3, '1 High St', 'London', 'SW1A 1AA', 'Alex', $4, CASE WHEN $5::boolean THEN now() END)`,
    [rescueId, `Rescue ${rescueId}`, `${rescueId}@example.test`, opts.status, opts.deleted ?? false]
  );
  if (opts.embedEnabled !== undefined) {
    await db.pool.query(
      `INSERT INTO rescue.rescue_settings (rescue_id, embed_enabled, embed_theme)
       VALUES ($1, $2, $3::jsonb)`,
      [rescueId, opts.embedEnabled, opts.theme ? JSON.stringify(opts.theme) : null]
    );
  }
  return rescueId;
};

describe.skipIf(!process.env.DATABASE_URL)('getPublicEmbedConfig (real Postgres)', () => {
  it('returns the theme of a verified rescue with embedding on', async () => {
    const id = await insertRescue({ status: 'verified', embedEnabled: true, theme: THEME });

    const res = await getPublicEmbedConfig(deps(), null, { rescueId: id });

    expect(res.embedTheme).toEqual(THEME);
  });

  it.each([
    ['embedding is off', { status: 'verified', embedEnabled: false, theme: THEME }],
    ['it has no settings row', { status: 'verified' }],
    ['it is pending', { status: 'pending', embedEnabled: true, theme: THEME }],
    ['it is suspended', { status: 'suspended', embedEnabled: true, theme: THEME }],
    ['it is deleted', { status: 'verified', embedEnabled: true, theme: THEME, deleted: true }],
  ])('answers NOT_FOUND when %s', async (_label, opts) => {
    const id = await insertRescue(opts);

    await expect(getPublicEmbedConfig(deps(), null, { rescueId: id })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('answers NOT_FOUND for an unknown rescue', async () => {
    await expect(
      getPublicEmbedConfig(deps(), null, { rescueId: randomUUID() })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
