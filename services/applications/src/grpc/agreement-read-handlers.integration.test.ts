// Real-Postgres coverage for GetAgreement / DownloadAgreement (#1953): access scoping, the
// no-existence-oracle rule and the tamper check. Skipped when DATABASE_URL is not set.
import { createHash, randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  APPLICATIONS_VIEW,
  RESCUE_SETTINGS_UPDATE,
  type Permission,
  type RescueId,
  type UserId,
} from '@adopt-dont-shop/lib.types';
import {
  createTestDatabase,
  makeNatsDouble,
  testPrincipal,
  type TestDatabase,
} from '@adopt-dont-shop/test-utils';

import type { HandlerDeps } from './adapter.js';
import { downloadAgreement, getAgreement } from './agreement-read-handlers.js';
import { saveAgreementTemplateVersion } from './agreement-template-handlers.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

const RESCUE_ID = randomUUID();
const OTHER_RESCUE_ID = randomUUID();
const ADOPTER_ID = randomUUID();
const SIGNED_AT = new Date('2026-03-02T12:00:00Z');
const PDF = Buffer.from('%PDF-1.4 stored agreement bytes');

// UserId / RescueId are branded strings with no runtime form, so casts are the only way to build them.
const adopter = (userId: string) =>
  testPrincipal({
    userId: userId as UserId,
    roles: ['adopter'],
    permissions: [APPLICATIONS_VIEW],
  });
const staffOf = (rescueId: string, permissions: Permission[] = [APPLICATIONS_VIEW]) =>
  testPrincipal({
    userId: randomUUID() as UserId,
    roles: ['rescue_staff'],
    rescueId: rescueId as RescueId,
    permissions,
  });
const admin = testPrincipal({ userId: randomUUID() as UserId, roles: ['super_admin'] });

describe.skipIf(!process.env.DATABASE_URL)(
  'GetAgreement / DownloadAgreement (real Postgres)',
  () => {
    let db: TestDatabase;
    let deps: HandlerDeps;
    let applicationId: string;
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

    const seedApplication = async (signed = true, pdfSha256?: string): Promise<string> => {
      const id = randomUUID();
      await db.pool.query(
        `INSERT INTO applications (application_id, user_id, pet_id, rescue_id, status)
       VALUES ($1, $2, $3, $4, 'approved')`,
        [id, ADOPTER_ID, randomUUID(), RESCUE_ID]
      );
      if (!signed) {
        return id;
      }
      await db.pool.query(
        `INSERT INTO adoption_agreements
         (agreement_id, application_id, rescue_id, signer_user_id, typed_name, signed_at,
          template_version_id, template_version_number, template_body_sha256, pdf, pdf_sha256)
       VALUES ($1, $2, $3, $4, 'Jamie Rivers', $5, $6, 3, $7, $8, $9)`,
        [
          randomUUID(),
          id,
          RESCUE_ID,
          ADOPTER_ID,
          SIGNED_AT,
          templateVersionId,
          'b'.repeat(64),
          PDF,
          pdfSha256 ?? createHash('sha256').update(PDF).digest('hex'),
        ]
      );
      return id;
    };

    beforeEach(async () => {
      await db.pool.query(
        `TRUNCATE adoption_agreements, adoption_agreement_templates,
                adoption_agreement_template_versions, applications, event_outbox CASCADE`
      );
      deps = { pool: db.pool, nats: makeNatsDouble().connection };
      const saved = await saveAgreementTemplateVersion(
        deps,
        staffOf(RESCUE_ID, [RESCUE_SETTINGS_UPDATE]),
        { rescueId: RESCUE_ID, title: 'Adoption Agreement', body: 'I will love {{pet_name}}.' }
      );
      templateVersionId = saved.version?.versionId ?? '';
      applicationId = await seedApplication();
    });

    it('lets the owning adopter download the exact stored bytes', async () => {
      const res = await downloadAgreement(deps, adopter(ADOPTER_ID), { applicationId });
      expect(Buffer.from(res.pdf).equals(PDF)).toBe(true);
      expect(res.pdfSha256).toBe(createHash('sha256').update(PDF).digest('hex'));
    });

    it('returns metadata without the typed name', async () => {
      const res = await getAgreement(deps, adopter(ADOPTER_ID), { applicationId });
      expect(res.agreement).toMatchObject({
        applicationId,
        rescueId: RESCUE_ID,
        templateVersionNumber: 3,
        signedAt: SIGNED_AT.toISOString(),
        signerUserId: ADOPTER_ID,
      });
      expect(JSON.stringify(res)).not.toContain('Jamie');
    });

    it('lets staff of the owning rescue with APPLICATIONS_VIEW read and download', async () => {
      const staff = staffOf(RESCUE_ID);
      await expect(getAgreement(deps, staff, { applicationId })).resolves.toBeDefined();
      const res = await downloadAgreement(deps, staff, { applicationId });
      expect(Buffer.from(res.pdf).equals(PDF)).toBe(true);
    });

    it('lets an admin read and download', async () => {
      await expect(getAgreement(deps, admin, { applicationId })).resolves.toBeDefined();
      await expect(downloadAgreement(deps, admin, { applicationId })).resolves.toBeDefined();
    });

    it('denies staff of the owning rescue who lack APPLICATIONS_VIEW', async () => {
      await expect(
        getAgreement(deps, staffOf(RESCUE_ID, []), { applicationId })
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('refuses staff without APPLICATIONS_VIEW on download too', async () => {
      await expect(
        downloadAgreement(deps, staffOf(RESCUE_ID, []), { applicationId })
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('returns NOT_FOUND once the application is soft-deleted', async () => {
      await db.pool.query('UPDATE applications SET deleted_at = now() WHERE application_id = $1', [
        applicationId,
      ]);
      await expect(
        getAgreement(deps, adopter(ADOPTER_ID), { applicationId })
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(
        downloadAgreement(deps, adopter(ADOPTER_ID), { applicationId })
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('denies staff of another rescue', async () => {
      const other = staffOf(OTHER_RESCUE_ID);
      await expect(getAgreement(deps, other, { applicationId })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      await expect(downloadAgreement(deps, other, { applicationId })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    });

    it('gives another adopter the same answer as an unsigned or missing application', async () => {
      const stranger = adopter(randomUUID());
      const unsigned = await seedApplication(false);
      const answers = await Promise.all(
        [applicationId, unsigned, randomUUID()].map(id =>
          downloadAgreement(deps, stranger, { applicationId: id }).catch((e: unknown) => e)
        )
      );
      for (const answer of answers) {
        expect(answer).toMatchObject({ code: 'NOT_FOUND', message: 'agreement not found' });
      }
    });

    it('returns NOT_FOUND for an application with no signature', async () => {
      const unsigned = await seedApplication(false);
      await expect(
        getAgreement(deps, adopter(ADOPTER_ID), { applicationId: unsigned })
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('rejects a malformed application id', async () => {
      await expect(
        getAgreement(deps, adopter(ADOPTER_ID), { applicationId: 'nope' })
      ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    });

    it('fails with INTERNAL and returns no bytes when the stored hash differs', async () => {
      const tampered = await seedApplication(true, 'c'.repeat(64));
      const result = await downloadAgreement(deps, adopter(ADOPTER_ID), {
        applicationId: tampered,
      }).catch((e: unknown) => e);
      expect(result).toMatchObject({ code: 'INTERNAL' });
      expect(result).not.toHaveProperty('pdf');
    });
  }
);
