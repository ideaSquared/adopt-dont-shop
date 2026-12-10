// Real-Postgres coverage for the applications slice of the staging demo purge: what a
// purged demo user or rescue takes with it, and what it must leave alone.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { purgeDemoRescues, purgeDemoUsers } from './demo-purge.js';
import { eraseApplications } from './erase.js';
import { createTestDatabase, type TestDatabase } from '@adopt-dont-shop/test-utils';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const SETUP_TIMEOUT_MS = 120_000;
let db: TestDatabase;

const run = async (purge: (client: import('pg').PoolClient) => Promise<void>): Promise<void> => {
  const client = await db.pool.connect();
  try {
    // The subscriber runs each purge in a transaction; so does this.
    await client.query('BEGIN');
    await purge(client);
    await client.query('COMMIT');
  } finally {
    client.release();
  }
};

const ids = async (sql: string): Promise<string[]> =>
  (await db.pool.query<{ id: string }>(sql)).rows.map(r => r.id).sort();

describe.skipIf(!process.env.DATABASE_URL)('applications demo purge', () => {
  beforeAll(async () => {
    db = await createTestDatabase({
      schemaPrefix: 'applications',
      exactSchemaName: true,
      migrationsDir: MIGRATIONS_DIR,
      registerTsxLoader: true,
    });
  }, SETUP_TIMEOUT_MS);

  afterAll(async () => {
    await db?.drop();
  }, SETUP_TIMEOUT_MS);

  it('deletes applications by a purged user or to a purged rescue, with their documents and events', async () => {
    const demoUser = randomUUID();
    const demoRescue = randomUUID();
    const byDemoUser = randomUUID();
    const toDemoRescue = randomUUID();
    const real = randomUUID();
    await db.pool.query(
      `INSERT INTO applications (application_id, user_id, pet_id, rescue_id)
       VALUES ($1, $2, gen_random_uuid(), $6), ($3, $7, gen_random_uuid(), $4), ($5, $7, gen_random_uuid(), $6)`,
      [byDemoUser, demoUser, toDemoRescue, demoRescue, real, randomUUID(), randomUUID()]
    );
    for (const applicationId of [byDemoUser, toDemoRescue, real]) {
      await db.pool.query(
        `INSERT INTO application_documents (document_id, application_id, type, filename, url)
         VALUES ($1, $2, 'id', 'f', 'u')`,
        [randomUUID(), applicationId]
      );
      await db.pool.query(
        `INSERT INTO application_events (event_id, aggregate_id, version, event_type, event_data, occurred_at)
         VALUES ($1, $2, 1, 'created', '{}', now())`,
        [randomUUID(), applicationId]
      );
    }
    await db.pool.query(`INSERT INTO application_preferences (user_id) VALUES ($1)`, [demoUser]);
    const realRescue = randomUUID();
    const slotValues = `now() + interval '3 days', 60, 'home_check', 'in_person', gen_random_uuid()`;
    await db.pool.query(
      `INSERT INTO visit_slots (slot_id, rescue_id, starts_at, duration_minutes, visit_type, mode, created_by)
       VALUES ($1, $2, ${slotValues}), ($3, $4, ${slotValues})`,
      [randomUUID(), demoRescue, randomUUID(), realRescue]
    );

    await run(client => purgeDemoUsers(client, { userIds: [demoUser], emails: [] }));
    await run(client => purgeDemoRescues(client, { rescueIds: [demoRescue] }));

    expect(await ids('SELECT rescue_id AS id FROM visit_slots')).toEqual([realRescue]);

    expect(await ids('SELECT application_id AS id FROM applications')).toEqual([real]);
    expect(await ids('SELECT application_id AS id FROM application_documents')).toEqual([real]);
    expect(await ids('SELECT aggregate_id AS id FROM application_events')).toEqual([real]);
    expect(await ids('SELECT user_id AS id FROM application_preferences')).toEqual([]);
  });

  // Inserts an application plus its template version and signed agreement; returns the ids.
  const seedSignedApplication = async (userId: string, rescueId: string) => {
    const applicationId = randomUUID();
    const templateId = randomUUID();
    const versionId = randomUUID();
    await db.pool.query(
      `INSERT INTO applications (application_id, user_id, pet_id, rescue_id, status)
       VALUES ($1, $2, gen_random_uuid(), $3, 'approved')`,
      [applicationId, userId, rescueId]
    );
    await db.pool.query(
      `INSERT INTO adoption_agreement_templates (template_id, rescue_id) VALUES ($1, $2)
       ON CONFLICT (rescue_id) DO NOTHING`,
      [templateId, rescueId]
    );
    await db.pool.query(
      `INSERT INTO adoption_agreement_template_versions
         (version_id, template_id, version_number, title, body, body_sha256, created_by)
       SELECT $1, template_id, 1, 'T', 'B', repeat('a', 64), gen_random_uuid()
         FROM adoption_agreement_templates WHERE rescue_id = $2`,
      [versionId, rescueId]
    );
    await db.pool.query(
      `INSERT INTO adoption_agreements
         (agreement_id, application_id, rescue_id, signer_user_id, typed_name, signed_at,
          template_version_id, template_version_number, template_body_sha256, pdf, pdf_sha256)
       VALUES (gen_random_uuid(), $1, $2, $3, 'Jamie Rivers', now(), $4, 1, repeat('a', 64),
               '\\x25504446', repeat('b', 64))`,
      [applicationId, rescueId, userId, versionId]
    );
    return applicationId;
  };

  const agreementApplicationIds = async (): Promise<string[]> =>
    ids('SELECT application_id AS id FROM adoption_agreements');

  it('removes the signed agreement of a purged demo adopter and leaves real ones', async () => {
    const demoUser = randomUUID();
    const demoSigned = await seedSignedApplication(demoUser, randomUUID());
    const realSigned = await seedSignedApplication(randomUUID(), randomUUID());

    await run(client => purgeDemoUsers(client, { userIds: [demoUser], emails: [] }));

    expect(await agreementApplicationIds()).toContain(realSigned);
    expect(await agreementApplicationIds()).not.toContain(demoSigned);
    expect(await ids('SELECT application_id AS id FROM applications')).not.toContain(demoSigned);
  });

  it('removes the signed agreement of an application to a purged demo rescue', async () => {
    const demoRescue = randomUUID();
    const demoSigned = await seedSignedApplication(randomUUID(), demoRescue);
    const realSigned = await seedSignedApplication(randomUUID(), randomUUID());

    await run(client => purgeDemoRescues(client, { rescueIds: [demoRescue] }));

    expect(await agreementApplicationIds()).toContain(realSigned);
    expect(await agreementApplicationIds()).not.toContain(demoSigned);
  });

  it('still refuses a plain UPDATE or DELETE of a signed agreement after a purge ran', async () => {
    const realSigned = await seedSignedApplication(randomUUID(), randomUUID());
    await run(client => purgeDemoUsers(client, { userIds: [randomUUID()], emails: [] }));

    await expect(
      db.pool.query(`UPDATE adoption_agreements SET typed_name = 'X Y'`)
    ).rejects.toThrow(/append-only/);
    await expect(db.pool.query('DELETE FROM adoption_agreements')).rejects.toThrow(/append-only/);
    expect(await agreementApplicationIds()).toContain(realSigned);
  });

  it('does not leave the escape hatch open for the rest of the purge transaction', async () => {
    const demoUser = randomUUID();
    const realSigned = await seedSignedApplication(randomUUID(), randomUUID());

    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      await purgeDemoUsers(client, { userIds: [demoUser], emails: [] });
      await expect(client.query('DELETE FROM adoption_agreements')).rejects.toThrow(/append-only/);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
    expect(await agreementApplicationIds()).toContain(realSigned);
  });

  it('lets GDPR erasure succeed for an adopter who signed, and keeps the signed agreement', async () => {
    const adopter = randomUUID();
    const signed = await seedSignedApplication(adopter, randomUUID());

    await run(async client => {
      await eraseApplications(client, {
        userId: adopter,
        correlationId: randomUUID(),
        requestedAt: new Date().toISOString(),
      });
    });

    expect(await agreementApplicationIds()).toContain(signed);
  });
});
