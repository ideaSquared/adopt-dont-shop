// Real-Postgres coverage for the "agreement required on approval" check (#1957).
//
// Skipped (not silently passed) when DATABASE_URL is not set; see docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createTestDatabase, type TestDatabase } from '@adopt-dont-shop/test-utils';

import { isAgreementReady } from './agreement-ready.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

describe.skipIf(!process.env.DATABASE_URL)('isAgreementReady (real Postgres)', () => {
  let db: TestDatabase;
  const rescueId = randomUUID();

  beforeAll(async () => {
    db = await createTestDatabase({
      schemaPrefix: 'applications',
      migrationsDir: MIGRATIONS_DIR,
      registerTsxLoader: true,
    });
  }, 120_000);
  afterAll(async () => {
    await db.drop();
  });
  beforeEach(async () => {
    await db.pool.query(
      `TRUNCATE adoption_agreement_templates, adoption_agreement_template_versions,
                rescue_agreement_settings CASCADE`
    );
  });

  const setEnabled = (enabled: boolean, id = rescueId) =>
    db.pool.query(
      `INSERT INTO rescue_agreement_settings (rescue_id, enabled, updated_by) VALUES ($1, $2, $3)`,
      [id, enabled, randomUUID()]
    );

  const publishTemplate = async (id = rescueId) => {
    const templateId = randomUUID();
    await db.pool.query(
      `INSERT INTO adoption_agreement_templates (template_id, rescue_id) VALUES ($1, $2)`,
      [templateId, id]
    );
    await db.pool.query(
      `INSERT INTO adoption_agreement_template_versions
         (version_id, template_id, version_number, title, body, body_sha256, created_by)
       VALUES ($1, $2, 1, 'Agreement', 'Body', $3, $4)`,
      [randomUUID(), templateId, 'a'.repeat(64), randomUUID()]
    );
  };

  const ready = async (id = rescueId) => {
    const client = await db.pool.connect();
    try {
      return await isAgreementReady(client, id);
    } finally {
      client.release();
    }
  };

  it('is false by default', async () => {
    expect(await ready()).toBe(false);
  });

  it('is false when enabled but no template is published', async () => {
    await setEnabled(true);
    expect(await ready()).toBe(false);
  });

  it('is false when a template is published but the setting is off', async () => {
    await setEnabled(false);
    await publishTemplate();
    expect(await ready()).toBe(false);
  });

  it('is true when enabled with a published template', async () => {
    await setEnabled(true);
    await publishTemplate();
    expect(await ready()).toBe(true);
  });

  it("ignores another rescue's setting and template", async () => {
    const other = randomUUID();
    await setEnabled(true, other);
    await publishTemplate(other);
    expect(await ready()).toBe(false);
  });
});
