// Real-Postgres coverage for the signed-agreement retention purge (#1954).
//
// State is built through the real handlers and event store: draft events, approve, SignAgreement,
// then MarkAdopted. Only the clock is moved afterwards, by backdating the approval
// event and the signing time, because the purge keys on elapsed time.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  APPLICATIONS_APPROVE,
  APPLICATIONS_UPDATE,
  RESCUE_SETTINGS_UPDATE,
  type RescueId,
  type UserId,
} from '@adopt-dont-shop/lib.types';
import {
  createTestDatabase,
  makeNatsDouble,
  testPrincipal,
  type NatsDouble,
  type TestDatabase,
} from '@adopt-dont-shop/test-utils';

import type { HandlerDeps } from '../grpc/adapter.js';
import { agreementContentSha256, makeSignAgreement } from '../grpc/agreement-sign-handlers.js';
import {
  saveAgreementTemplateVersion,
  updateAgreementSettings,
} from '../grpc/agreement-template-handlers.js';
import { appendEvents, loadAggregate, projectReadModel } from '../grpc/event-store.js';
import { approve, markAdopted } from '../grpc/review-handlers.js';
import { AGREEMENT_RETENTION_YEARS, purgeExpiredAgreements } from './agreement-retention.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

const RESCUE_ID = randomUUID();
const ADOPTER_ID = randomUUID();
const STAFF_ID = randomUUID();

// UserId / RescueId are branded strings with no runtime form, so casts are the only way to build them.
const adopter = testPrincipal({
  userId: ADOPTER_ID as UserId,
  roles: ['adopter'],
  permissions: [APPLICATIONS_UPDATE],
});
const staff = testPrincipal({
  userId: STAFF_ID as UserId,
  roles: ['rescue_staff'],
  rescueId: RESCUE_ID as RescueId,
  permissions: [APPLICATIONS_APPROVE, APPLICATIONS_UPDATE, RESCUE_SETTINGS_UPDATE],
});

// The sign handler only calls getPet / getRescue, so partial doubles are cast to the client types
// (same approach as agreement-sign-handlers.integration.test.ts).
const signAgreement = makeSignAgreement({
  petsClient: {
    getPet: vi.fn().mockResolvedValue({ pet: { name: 'Biscuit', rescueId: RESCUE_ID } }),
    close: vi.fn(),
  } as never,
  rescueClient: {
    getRescue: vi.fn().mockResolvedValue({ rescue: { name: 'Happy Tails Rescue' } }),
    close: vi.fn(),
  } as never,
});

// An approved application can only move on to adopted (the domain refuses withdraw after approval).
type Outcome = 'adopted' | 'stays_approved';

describe.skipIf(!process.env.DATABASE_URL)('agreement retention purge (real Postgres)', () => {
  let db: TestDatabase;
  let nats: NatsDouble;
  let deps: HandlerDeps;
  let templateVersionId: string;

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
      `TRUNCATE adoption_agreements, adoption_agreement_templates,
              adoption_agreement_template_versions, rescue_agreement_settings,
              application_events, applications, adoption_check_ins, event_outbox CASCADE`
    );
    nats = makeNatsDouble();
    deps = { pool: db.pool, nats: nats.connection };
    await updateAgreementSettings(deps, staff, { rescueId: RESCUE_ID, enabled: true });
    const saved = await saveAgreementTemplateVersion(deps, staff, {
      rescueId: RESCUE_ID,
      title: 'Adoption Agreement',
      body: 'I will love {{pet_name}}.',
    });
    templateVersionId = saved.version?.versionId ?? '';
    nats.clearPublished();
  });

  const seedUnderReview = async (): Promise<string> => {
    const applicationId = randomUUID();
    const at = new Date().toISOString();
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      await appendEvents(
        client,
        applicationId,
        0,
        [
          {
            type: 'draftCreated',
            applicationId,
            adopterId: ADOPTER_ID,
            petId: randomUUID(),
            rescueId: RESCUE_ID,
            at,
          },
          { type: 'draftSubmitted', applicationId, at },
          { type: 'reviewStarted', applicationId, actorUserId: STAFF_ID, note: null, at },
        ],
        null
      );
      await projectReadModel(client, await loadAggregate(client, applicationId));
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    return applicationId;
  };

  // approve -> sign -> adopt (or stay approved), all through the handlers, then move the clock: the
  // approval event is set `yearsAgo` back and the signing a day after it.
  const agreementFor = async (yearsAgo: number, outcome: Outcome): Promise<string> => {
    const applicationId = await seedUnderReview();
    await approve(deps, staff, { applicationId });
    await signAgreement(deps, adopter, {
      applicationId,
      templateVersionId,
      contentSha256: agreementContentSha256(templateVersionId, {
        petName: 'Biscuit',
        rescueName: 'Happy Tails Rescue',
      }),
      typedName: 'Jamie Rivers',
      consent: true,
    });
    if (outcome === 'adopted') {
      await markAdopted(deps, staff, { applicationId });
    }
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SET LOCAL applications.allow_event_mutation = 'on'`);
      await client.query(`SET LOCAL applications.allow_agreement_mutation = 'on'`);
      await client.query(
        `UPDATE application_events
            SET occurred_at = now() - make_interval(years => $2)
          WHERE aggregate_id = $1 AND event_type = 'approved'`,
        [applicationId, yearsAgo]
      );
      await client.query(
        `UPDATE adoption_agreements
            SET signed_at = now() - make_interval(years => $2) + interval '1 day'
          WHERE application_id = $1`,
        [applicationId, yearsAgo]
      );
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    const { rows } = await db.pool.query<{ agreement_id: string }>(
      `SELECT agreement_id FROM adoption_agreements WHERE application_id = $1`,
      [applicationId]
    );
    return rows[0]?.agreement_id ?? '';
  };

  const exists = async (agreementId: string): Promise<boolean> =>
    (
      await db.pool.query(`SELECT 1 FROM adoption_agreements WHERE agreement_id = $1`, [
        agreementId,
      ])
    ).rowCount === 1;

  // Published audit events, read from the NATS double: the inline publish path deletes the outbox
  // row once the event is sent, so the outbox is empty after a successful publish.
  const auditedCounts = (nats: NatsDouble): number[] =>
    nats.publishSpy.mock.calls
      .filter(([subject]) => subject === 'applications.actionTaken')
      .map(([, data]) => JSON.parse(Buffer.from(data).toString('utf8')))
      .filter(msg => msg.payload?.action === 'agreement_retention_purge')
      .map(msg => Number(msg.payload.payload.deletedCount));

  it('uses the owner-decided six year retention period', () => {
    expect(AGREEMENT_RETENTION_YEARS).toBe(6);
  });

  it('counts six years from the approval, not from the later adoption', async () => {
    // Adoption happened just now (so actioned_at is now); the approval was seven years ago.
    const old = await agreementFor(7, 'adopted');
    const recent = await agreementFor(5, 'adopted');

    const result = await purgeExpiredAgreements(deps, { batchSize: 10 });

    expect(result).toEqual({ deletedCount: 1 });
    expect(await exists(old)).toBe(false);
    expect(await exists(recent)).toBe(true);
  });

  it('purges an agreement whose application is still approved, not adopted', async () => {
    const stillApproved = await agreementFor(7, 'stays_approved');
    const recent = await agreementFor(1, 'stays_approved');

    await purgeExpiredAgreements(deps, { batchSize: 10 });

    expect(await exists(stillApproved)).toBe(false);
    expect(await exists(recent)).toBe(true);
  });

  it('removes the PDF bytes with the row', async () => {
    await agreementFor(7, 'adopted');

    await purgeExpiredAgreements(deps, { batchSize: 10 });

    // The PDF lives in the row, so no row means no bytes anywhere in the table.
    const { rowCount } = await db.pool.query(`SELECT 1 FROM adoption_agreements`);
    expect(rowCount).toBe(0);
  });

  it('is idempotent: a second run finds nothing', async () => {
    await agreementFor(7, 'adopted');

    await purgeExpiredAgreements(deps, { batchSize: 10 });
    const second = await purgeExpiredAgreements(deps, { batchSize: 10 });

    expect(second).toEqual({ deletedCount: 0 });
  });

  it('keeps the append-only guard in force afterwards (the escape hatch is transaction-scoped)', async () => {
    await agreementFor(7, 'adopted');
    const keep = await agreementFor(1, 'adopted');

    await purgeExpiredAgreements(deps, { batchSize: 10 });

    await expect(
      db.pool.query(`DELETE FROM adoption_agreements WHERE agreement_id = $1`, [keep])
    ).rejects.toThrow(/append-only/);
  });

  it('audits every committed batch, with counts and no personal data', async () => {
    for (let i = 0; i < 5; i += 1) {
      await agreementFor(7, 'adopted');
    }
    nats.clearPublished();

    const result = await purgeExpiredAgreements(deps, { batchSize: 2 });

    expect(result.deletedCount).toBe(5);
    expect((await auditedCounts(nats)).sort()).toEqual([1, 2, 2]);
    const published = JSON.stringify(nats.publishSpy.mock.calls.map(([, data]) => String(data)));
    expect(published).not.toContain('Jamie');
  });

  it('keeps the audit trail equal to the deletions when a later batch fails', async () => {
    for (let i = 0; i < 5; i += 1) {
      await agreementFor(7, 'adopted');
    }
    nats.clearPublished();
    let connects = 0;
    const flakyPool = new Proxy(db.pool, {
      get(target, prop) {
        if (prop === 'connect') {
          return async () => {
            connects += 1;
            if (connects > 2) {
              throw new Error('connection lost');
            }
            return target.connect();
          };
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });

    await expect(
      purgeExpiredAgreements({ pool: flakyPool, nats: nats.connection }, { batchSize: 2 })
    ).rejects.toThrow('connection lost');

    const remaining = Number(
      (await db.pool.query<{ n: string }>('SELECT count(*) AS n FROM adoption_agreements')).rows[0]
        ?.n
    );
    const audited = (await auditedCounts(nats)).reduce((a, b) => a + b, 0);
    expect(remaining).toBe(1);
    expect(audited).toBe(4);
  });

  it('publishes nothing when there is nothing to purge', async () => {
    await agreementFor(1, 'adopted');
    nats.clearPublished();

    const result = await purgeExpiredAgreements(deps, { batchSize: 10 });

    expect(result).toEqual({ deletedCount: 0 });
    expect(await auditedCounts(nats)).toEqual([]);
  });
});
