// Real-Postgres coverage for ExportUserAgreements (#1954): the adopter's own signed agreements
// (metadata, typed name, PDF bytes) for the data export. Skipped when DATABASE_URL is not set.
import { createHash, randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  RESCUE_SETTINGS_UPDATE,
  type RescueId,
  type UserId,
  type UserRole,
} from '@adopt-dont-shop/lib.types';
import {
  createTestDatabase,
  makeNatsDouble,
  testPrincipal,
  type TestDatabase,
} from '@adopt-dont-shop/test-utils';

import type { HandlerDeps } from './adapter.js';
import { exportUserAgreements, MAX_EXPORT_PDF_BYTES } from './agreement-export-handlers.js';
import { purgeExpiredAgreements } from '../jobs/agreement-retention.js';
import { saveAgreementTemplateVersion } from './agreement-template-handlers.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

const RESCUE_ID = randomUUID();
const ADOPTER_ID = randomUUID();
const OTHER_ADOPTER_ID = randomUUID();
const SIGNED_AT = new Date('2026-03-02T12:00:00Z');

// UserId / RescueId are branded strings with no runtime form, so casts are the only way to build them.
const principalFor = (userId: string, roles: UserRole[] = ['adopter']) =>
  testPrincipal({ userId: userId as UserId, roles });

describe.skipIf(!process.env.DATABASE_URL)('ExportUserAgreements (real Postgres)', () => {
  let db: TestDatabase;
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

  const seedSigned = async (
    userId: string,
    typedName: string,
    pdf: Buffer,
    signedAt: Date = SIGNED_AT
  ) => {
    const applicationId = randomUUID();
    const petId = randomUUID();
    const agreementId = randomUUID();
    await db.pool.query(
      `INSERT INTO applications (application_id, user_id, pet_id, rescue_id, status)
       VALUES ($1, $2, $3, $4, 'approved')`,
      [applicationId, userId, petId, RESCUE_ID]
    );
    await db.pool.query(
      `INSERT INTO adoption_agreements
         (agreement_id, application_id, rescue_id, signer_user_id, typed_name, signed_at,
          template_version_id, template_version_number, template_body_sha256, pdf, pdf_sha256)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 3, $8, $9, $10)`,
      [
        agreementId,
        applicationId,
        RESCUE_ID,
        userId,
        typedName,
        signedAt,
        templateVersionId,
        'b'.repeat(64),
        pdf,
        createHash('sha256').update(pdf).digest('hex'),
      ]
    );
    return { applicationId, petId, agreementId };
  };

  beforeEach(async () => {
    await db.pool.query(
      `TRUNCATE adoption_agreements, adoption_agreement_templates,
                adoption_agreement_template_versions, applications, event_outbox CASCADE`
    );
    deps = { pool: db.pool, nats: makeNatsDouble().connection };
    const saved = await saveAgreementTemplateVersion(
      deps,
      testPrincipal({
        userId: randomUUID() as UserId,
        roles: ['rescue_staff'],
        rescueId: RESCUE_ID as RescueId,
        permissions: [RESCUE_SETTINGS_UPDATE],
      }),
      { rescueId: RESCUE_ID, title: 'Adoption Agreement', body: 'I will love {{pet_name}}.' }
    );
    templateVersionId = saved.version?.versionId ?? '';
  });

  it('returns the adopter own agreements with metadata, typed name and the exact PDF bytes', async () => {
    const pdf = Buffer.from('%PDF-1.4 mine');
    const mine = await seedSigned(ADOPTER_ID, 'Jamie Rivers', pdf);

    const res = await exportUserAgreements(deps, principalFor(ADOPTER_ID), {
      userId: ADOPTER_ID,
    });

    expect(res.agreements).toHaveLength(1);
    const [entry] = res.agreements;
    expect(entry).toMatchObject({
      petId: mine.petId,
      typedName: 'Jamie Rivers',
      agreement: {
        agreementId: mine.agreementId,
        applicationId: mine.applicationId,
        rescueId: RESCUE_ID,
        templateVersionId,
        templateVersionNumber: 3,
        signedAt: SIGNED_AT.toISOString(),
        pdfSha256: createHash('sha256').update(pdf).digest('hex'),
        signerUserId: ADOPTER_ID,
      },
    });
    expect(Buffer.from(entry.pdf).equals(pdf)).toBe(true);
  });

  it('returns several agreements and none of another adopter', async () => {
    const first = await seedSigned(ADOPTER_ID, 'Jamie Rivers', Buffer.from('%PDF one'));
    const second = await seedSigned(ADOPTER_ID, 'Jamie Rivers', Buffer.from('%PDF two'));
    await seedSigned(OTHER_ADOPTER_ID, 'Someone Else', Buffer.from('%PDF theirs'));

    const res = await exportUserAgreements(deps, principalFor(ADOPTER_ID), {
      userId: ADOPTER_ID,
    });

    expect(res.agreements.map(a => a.agreement?.agreementId).sort()).toEqual(
      [first.agreementId, second.agreementId].sort()
    );
    expect(JSON.stringify(res)).not.toContain('Someone Else');
  });

  it('returns an empty list when the adopter signed nothing', async () => {
    const res = await exportUserAgreements(deps, principalFor(ADOPTER_ID), {
      userId: ADOPTER_ID,
    });
    expect(res.agreements).toEqual([]);
  });

  it('omits agreements the retention purge already removed', async () => {
    const sevenYearsAgo = new Date(Date.now() - 7 * 365 * 24 * 60 * 60 * 1000);
    await seedSigned(ADOPTER_ID, 'Old Signer', Buffer.from('%PDF old'), sevenYearsAgo);
    const recent = await seedSigned(
      ADOPTER_ID,
      'Jamie Rivers',
      Buffer.from('%PDF recent'),
      new Date()
    );

    await purgeExpiredAgreements(deps, { batchSize: 10 });
    const res = await exportUserAgreements(deps, principalFor(ADOPTER_ID), {
      userId: ADOPTER_ID,
    });

    expect(res.agreements.map(a => a.agreement?.agreementId)).toEqual([recent.agreementId]);
  });

  it('returns metadata without PDF bytes once the PDFs exceed the export budget', async () => {
    const big = Buffer.alloc(MAX_EXPORT_PDF_BYTES + 1, 1);
    const first = await seedSigned(ADOPTER_ID, 'Jamie Rivers', big);
    const second = await seedSigned(ADOPTER_ID, 'Jamie Rivers', Buffer.from('%PDF small'));

    const res = await exportUserAgreements(deps, principalFor(ADOPTER_ID), {
      userId: ADOPTER_ID,
    });

    expect(res.agreements).toHaveLength(2);
    for (const entry of res.agreements) {
      expect(entry.pdfOmitted).toBe(true);
      expect(entry.pdf.length).toBe(0);
      expect(entry.typedName).toBe('Jamie Rivers');
    }
    expect(res.agreements.map(a => a.agreement?.applicationId).sort()).toEqual(
      [first.applicationId, second.applicationId].sort()
    );
  });

  it('keeps the bytes for PDFs exactly at the export budget', async () => {
    const atBudget = Buffer.alloc(MAX_EXPORT_PDF_BYTES, 1);
    await seedSigned(ADOPTER_ID, 'Jamie Rivers', atBudget);
    const res = await exportUserAgreements(deps, principalFor(ADOPTER_ID), {
      userId: ADOPTER_ID,
    });
    expect(res.agreements[0]?.pdfOmitted).toBe(false);
    expect(res.agreements[0]?.pdf.length).toBe(MAX_EXPORT_PDF_BYTES);
  });

  it('refuses to export another user agreements, even for an admin', async () => {
    await seedSigned(OTHER_ADOPTER_ID, 'Someone Else', Buffer.from('%PDF theirs'));
    for (const caller of [principalFor(ADOPTER_ID), principalFor(randomUUID(), ['super_admin'])]) {
      await expect(
        exportUserAgreements(deps, caller, { userId: OTHER_ADOPTER_ID })
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    }
  });

  it('rejects a missing or malformed user id', async () => {
    await expect(
      exportUserAgreements(deps, principalFor(ADOPTER_ID), { userId: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await expect(
      exportUserAgreements(deps, principalFor(ADOPTER_ID), { userId: 'nope' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });
});
