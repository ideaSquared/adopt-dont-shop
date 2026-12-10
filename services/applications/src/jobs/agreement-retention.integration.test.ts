// Real-Postgres coverage for the signed-agreement retention purge (#1954).
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createTestDatabase, makeNatsDouble, type TestDatabase } from '@adopt-dont-shop/test-utils';

import type { HandlerDeps } from '../grpc/adapter.js';
import { AGREEMENT_RETENTION_YEARS, purgeExpiredAgreements } from './agreement-retention.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

describe.skipIf(!process.env.DATABASE_URL)('agreement retention purge (real Postgres)', () => {
  let db: TestDatabase;
  let templateVersionId: string;

  beforeAll(async () => {
    db = await createTestDatabase({
      schemaPrefix: 'applications',
      migrationsDir: MIGRATIONS_DIR,
      registerTsxLoader: true,
    });
  }, 60_000);
  afterAll(async () => {
    await db.drop();
  });
  beforeEach(async () => {
    await db.pool.query(
      `TRUNCATE adoption_agreements, adoption_agreement_templates,
              adoption_agreement_template_versions, applications, event_outbox CASCADE`
    );
    const templateId = randomUUID();
    templateVersionId = randomUUID();
    await db.pool.query(
      `INSERT INTO adoption_agreement_templates (template_id, rescue_id) VALUES ($1, $2)`,
      [templateId, randomUUID()]
    );
    await db.pool.query(
      `INSERT INTO adoption_agreement_template_versions
         (version_id, template_id, version_number, title, body, body_sha256, created_by)
       VALUES ($1, $2, 1, 'Agreement', 'Body', $3, $4)`,
      [templateVersionId, templateId, 'a'.repeat(64), randomUUID()]
    );
  });

  // `decidedYearsAgo` is the application's actioned_at; the agreement itself was signed a day
  // later, so the purge must key on the decision date, not the signing date.
  const seedAgreement = async (decidedYearsAgo: number | null): Promise<string> => {
    const applicationId = randomUUID();
    const agreementId = randomUUID();
    await db.pool.query(
      `INSERT INTO applications (application_id, user_id, pet_id, rescue_id, status, actioned_at)
       VALUES ($1, $2, $3, $4, 'approved',
               CASE WHEN $5::int IS NULL THEN NULL
                    ELSE now() - make_interval(years => $5::int) END)`,
      [applicationId, randomUUID(), randomUUID(), randomUUID(), decidedYearsAgo]
    );
    await db.pool.query(
      `INSERT INTO adoption_agreements
         (agreement_id, application_id, rescue_id, signer_user_id, typed_name, signed_at,
          template_version_id, template_version_number, template_body_sha256, pdf, pdf_sha256)
       VALUES ($1, $2, $3, $4, 'Jamie Rivers',
               now() - make_interval(years => COALESCE($5::int, 0)) + interval '1 day',
               $6, 1, $7, $8, $9)`,
      [
        agreementId,
        applicationId,
        randomUUID(),
        randomUUID(),
        decidedYearsAgo,
        templateVersionId,
        'b'.repeat(64),
        Buffer.from('%PDF-1.4 test'),
        'c'.repeat(64),
      ]
    );
    return agreementId;
  };

  const exists = async (agreementId: string): Promise<boolean> =>
    (
      await db.pool.query(`SELECT 1 FROM adoption_agreements WHERE agreement_id = $1`, [
        agreementId,
      ])
    ).rowCount === 1;

  const makeDeps = () => {
    const nats = makeNatsDouble();
    const deps: HandlerDeps = { pool: db.pool, nats: nats.connection };
    return { nats, deps };
  };

  it('uses the owner-decided six year retention period', () => {
    expect(AGREEMENT_RETENTION_YEARS).toBe(6);
  });

  it('removes only agreements decided more than six years ago, PDF bytes included', async () => {
    const old = await seedAgreement(7);
    const recent = await seedAgreement(5);
    const { deps } = makeDeps();

    const result = await purgeExpiredAgreements(deps, { batchSize: 10 });

    expect(result).toEqual({ deletedCount: 1 });
    expect(await exists(old)).toBe(false);
    expect(await exists(recent)).toBe(true);
  });

  it('falls back to the signing date when the application has no decision date', async () => {
    const undecidedRecent = await seedAgreement(null);
    const { deps } = makeDeps();

    const result = await purgeExpiredAgreements(deps, { batchSize: 10 });

    expect(result.deletedCount).toBe(0);
    expect(await exists(undecidedRecent)).toBe(true);
  });

  it('is idempotent: a second run finds nothing', async () => {
    await seedAgreement(7);
    const { deps } = makeDeps();

    await purgeExpiredAgreements(deps, { batchSize: 10 });
    const second = await purgeExpiredAgreements(deps, { batchSize: 10 });

    expect(second).toEqual({ deletedCount: 0 });
  });

  it('keeps the append-only guard in force afterwards (the escape hatch is transaction-scoped)', async () => {
    await seedAgreement(7);
    const keep = await seedAgreement(1);
    const { deps } = makeDeps();

    await purgeExpiredAgreements(deps, { batchSize: 10 });

    await expect(
      db.pool.query(`DELETE FROM adoption_agreements WHERE agreement_id = $1`, [keep])
    ).rejects.toThrow(/append-only/);
  });

  it('drains a backlog larger than one batch and publishes one audit summary without personal data', async () => {
    for (let i = 0; i < 5; i += 1) {
      await seedAgreement(7);
    }
    const { nats, deps } = makeDeps();

    const result = await purgeExpiredAgreements(deps, { batchSize: 2 });

    expect(result.deletedCount).toBe(5);
    const audit = nats.publishSpy.mock.calls.filter(
      ([subject]) => subject === 'applications.actionTaken'
    );
    expect(audit).toHaveLength(1);
    const body = Buffer.from(audit[0]?.[1] as Uint8Array).toString('utf8');
    expect(body).toContain('agreement_retention_purge');
    expect(body).not.toContain('Jamie');
  });

  it('publishes nothing when there is nothing to purge', async () => {
    await seedAgreement(1);
    const { nats, deps } = makeDeps();

    const result = await purgeExpiredAgreements(deps, { batchSize: 10 });

    expect(result).toEqual({ deletedCount: 0 });
    expect(nats.publishSpy).not.toHaveBeenCalled();
  });
});
