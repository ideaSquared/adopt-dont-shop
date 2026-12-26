// Real-Postgres coverage for SignAgreement (#1952): the row, the PDF hash, the events, every
// rejection, the append-only trigger and the concurrent-sign race.
//
// Skipped (not silently passed) when DATABASE_URL is not set; see docs/testing.md.
import { createHash, randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  APPLICATIONS_UPDATE,
  APPLICATIONS_VIEW,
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

import type { HandlerDeps } from './adapter.js';
import { agreementContentSha256, makeSignAgreement } from './agreement-sign-handlers.js';
import { makeGetAgreementToSign } from './agreement-to-sign-handlers.js';
import {
  saveAgreementTemplateVersion,
  updateAgreementSettings,
} from './agreement-template-handlers.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const DB_OPTIONS = {
  schemaPrefix: 'applications',
  migrationsDir: MIGRATIONS_DIR,
  registerTsxLoader: true,
} as const;

const RESCUE_ID = randomUUID();
const ADOPTER_ID = randomUUID();
const APPROVER_ID = randomUUID();
const PET_ID = randomUUID();

// UserId / RescueId are branded strings with no runtime form, so casts are the only way to build them.
const adopter = (userId = ADOPTER_ID) =>
  testPrincipal({
    userId: userId as UserId,
    roles: ['adopter'],
    permissions: [APPLICATIONS_UPDATE, APPLICATIONS_VIEW],
  });
const staff = testPrincipal({
  userId: APPROVER_ID as UserId,
  roles: ['rescue_staff'],
  rescueId: RESCUE_ID as RescueId,
  permissions: [APPLICATIONS_UPDATE, RESCUE_SETTINGS_UPDATE],
});
const admin = testPrincipal({ userId: randomUUID() as UserId, roles: ['super_admin'] });

const petsClient = {
  getPet: vi.fn().mockResolvedValue({ pet: { name: 'Biscuit', rescueId: RESCUE_ID } }),
  close: vi.fn(),
};
const rescueClient = {
  getRescue: vi.fn().mockResolvedValue({ rescue: { name: 'Happy Tails Rescue' } }),
  close: vi.fn(),
};
const clients = { petsClient: petsClient as never, rescueClient: rescueClient as never };
const signAgreement = makeSignAgreement(clients);
const getAgreementToSign = makeGetAgreementToSign(clients);

describe.skipIf(!process.env.DATABASE_URL)('SignAgreement (real Postgres)', () => {
  let db: TestDatabase;
  let nats: NatsDouble;
  let deps: HandlerDeps;
  beforeAll(async () => {
    db = await createTestDatabase(DB_OPTIONS);
  }, 120_000);
  afterAll(async () => {
    await db.drop();
  });

  const seedApplication = async (status = 'approved', withApproval = true): Promise<string> => {
    const applicationId = randomUUID();
    await db.pool.query(
      `INSERT INTO applications (application_id, user_id, pet_id, rescue_id, status)
       VALUES ($1, $2, $3, $4, $5)`,
      [applicationId, ADOPTER_ID, PET_ID, RESCUE_ID, status]
    );
    if (withApproval) {
      await db.pool.query(
        `INSERT INTO application_events
           (event_id, aggregate_id, version, event_type, event_data, occurred_at, actor_user_id)
         VALUES ($1, $2, 1, 'approved', '{}'::jsonb, '2026-03-01T10:00:00Z', $3)`,
        [randomUUID(), applicationId, APPROVER_ID]
      );
    }
    return applicationId;
  };

  const publishTemplate = async (body = 'I will love {{pet_name}}.'): Promise<string> => {
    const res = await saveAgreementTemplateVersion(deps, staff, {
      rescueId: RESCUE_ID,
      title: 'Adoption Agreement',
      body,
    });
    return res.version?.versionId ?? '';
  };

  const enable = (enabled = true) =>
    updateAgreementSettings(deps, staff, { rescueId: RESCUE_ID, enabled });

  const sign = (applicationId: string, templateVersionId: string, overrides = {}) =>
    signAgreement(deps, adopter(), {
      applicationId,
      templateVersionId,
      typedName: 'Jamie Rivers',
      consent: true,
      contentSha256: agreementContentSha256(templateVersionId, {
        petName: 'Biscuit',
        rescueName: 'Happy Tails Rescue',
      }),
      ...overrides,
    });

  const agreementCount = async (): Promise<number> =>
    Number(
      (await db.pool.query<{ count: string }>('SELECT count(*) FROM adoption_agreements')).rows[0]
        .count
    );

  beforeEach(async () => {
    await db.pool.query(
      `TRUNCATE adoption_agreements, adoption_agreement_templates,
                adoption_agreement_template_versions, rescue_agreement_settings,
                application_events, applications, event_outbox CASCADE`
    );
    nats = makeNatsDouble();
    deps = { pool: db.pool, nats: nats.connection };
  });

  it('signs an approved application and stores a PDF whose hash matches its bytes', async () => {
    await enable();
    const versionId = await publishTemplate();
    const applicationId = await seedApplication();

    const res = await sign(applicationId, versionId);

    const { rows } = await db.pool.query<{
      typed_name: string;
      signer_user_id: string;
      template_version_number: number;
      pdf: Buffer;
      pdf_sha256: string;
      signed_at: Date;
    }>('SELECT * FROM adoption_agreements WHERE application_id = $1', [applicationId]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      typed_name: 'Jamie Rivers',
      signer_user_id: ADOPTER_ID,
      template_version_number: 1,
    });
    expect(createHash('sha256').update(rows[0].pdf).digest('hex')).toBe(rows[0].pdf_sha256);
    expect(res.agreement).toMatchObject({
      applicationId,
      rescueId: RESCUE_ID,
      templateVersionId: versionId,
      pdfSha256: rows[0].pdf_sha256,
    });
    expect(res.agreement?.signedAt).toBe(rows[0].signed_at.toISOString());
    expect(rows[0].pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it('does not change the application status', async () => {
    await enable();
    const versionId = await publishTemplate();
    const applicationId = await seedApplication();

    await sign(applicationId, versionId);

    const { rows } = await db.pool.query<{ status: string }>(
      'SELECT status FROM applications WHERE application_id = $1',
      [applicationId]
    );
    expect(rows[0].status).toBe('approved');
  });

  it('publishes the audit event and the domain event with ids and hash only', async () => {
    await enable();
    const versionId = await publishTemplate();
    const applicationId = await seedApplication();
    nats.publishSpy.mockClear();

    const res = await sign(applicationId, versionId);

    const published = nats.publishSpy.mock.calls.map(([subject, body]) => ({
      subject: String(subject),
      text: Buffer.from(body as Uint8Array).toString('utf8'),
    }));
    const audit = published.find(p => p.subject.includes('applications.actionTaken'));
    const domain = published.find(p => p.subject.includes('applications.agreementSigned'));
    expect(audit?.text).toContain('agreementSigned');
    expect(audit?.text).toContain(res.agreement?.pdfSha256);
    expect(domain?.text).toContain(res.agreement?.agreementId);
    for (const p of [audit, domain]) {
      expect(p?.text).not.toContain('Jamie');
      expect(p?.text).not.toContain('Rivers');
      expect(p?.text).not.toContain('%PDF');
    }
  });

  it('publishes nothing and stores nothing when the transaction fails after the events are staged', async () => {
    await enable();
    const versionId = await publishTemplate();
    const applicationId = await seedApplication();
    // Staging an event inserts into event_outbox; make that insert fail, so the handler has
    // already inserted the agreement row and reached publish() when the transaction aborts.
    await db.pool.query(`
      CREATE FUNCTION fail_outbox_insert() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'outbox down'; END; $$ LANGUAGE plpgsql;
      CREATE TRIGGER fail_outbox BEFORE INSERT ON event_outbox
        FOR EACH ROW EXECUTE FUNCTION fail_outbox_insert();
    `);
    nats.publishSpy.mockClear();
    try {
      await expect(sign(applicationId, versionId)).rejects.toThrow(/outbox down/);
    } finally {
      await db.pool.query(`
        DROP TRIGGER fail_outbox ON event_outbox;
        DROP FUNCTION fail_outbox_insert();
      `);
    }

    expect(await agreementCount()).toBe(0);
    expect(nats.publishSpy).not.toHaveBeenCalled();
  });

  it('refuses when the application has no approval on record, storing nothing', async () => {
    await enable();
    const versionId = await publishTemplate();
    const applicationId = await seedApplication('approved', false);

    await expect(sign(applicationId, versionId)).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
    });
    expect(await agreementCount()).toBe(0);
  });

  it.each(['Zoë Müller', 'Zoe\u0308 Mu\u0308ller'])(
    'signs as %j and stores the NFC form',
    async typedName => {
      await enable();
      const versionId = await publishTemplate();
      const applicationId = await seedApplication();

      await sign(applicationId, versionId, { typedName });

      const { rows } = await db.pool.query<{ typed_name: string; pdf: Buffer }>(
        'SELECT typed_name, pdf FROM adoption_agreements'
      );
      expect(rows[0].typed_name).toBe('Zoë Müller');
      expect(rows[0].pdf.toString('latin1')).toContain('Zo\u00eb M\u00fcller');
    }
  );

  it.each(['Łukasz', 'Rhŷs'])('signs as %s and stores a PDF with that name', async typedName => {
    await enable();
    const versionId = await publishTemplate('Croeso i’r cŵn bach');
    const applicationId = await seedApplication();

    await sign(applicationId, versionId, { typedName });

    const { rows } = await db.pool.query<{ typed_name: string; pdf: Buffer }>(
      'SELECT typed_name, pdf FROM adoption_agreements'
    );
    expect(rows[0].typed_name).toBe(typedName);
    expect(rows[0].pdf.toString('latin1')).toContain('NotoSans');
  });

  it.each(['王芳', 'Rex 🐕'])(
    'refuses the typed name %s with INVALID_ARGUMENT and stores nothing',
    async typedName => {
      await enable();
      const versionId = await publishTemplate();
      const applicationId = await seedApplication();

      await expect(sign(applicationId, versionId, { typedName })).rejects.toMatchObject({
        code: 'INVALID_ARGUMENT',
      });
      expect(await agreementCount()).toBe(0);
    }
  );

  it('refuses a template the PDF font cannot draw, storing nothing', async () => {
    await enable();
    const versionId = await publishTemplate();
    // Saving now refuses this text, so store it as a version saved before that check existed.
    const { rows } = await db.pool.query<{ version_id: string }>(
      `INSERT INTO adoption_agreement_template_versions
         (version_id, template_id, version_number, title, body, body_sha256, created_by)
       SELECT $1, template_id, version_number + 1, title, '欢迎', body_sha256, created_by
         FROM adoption_agreement_template_versions
        WHERE version_id = $2
       RETURNING version_id`,
      [randomUUID(), versionId]
    );
    const applicationId = await seedApplication();

    await expect(sign(applicationId, rows[0].version_id)).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
    });
    expect(await agreementCount()).toBe(0);
  });

  it('prints a typed name that looks like a merge field literally', async () => {
    await enable();
    const versionId = await publishTemplate('Signed by {{adopter_name}}.');
    const applicationId = await seedApplication();

    await sign(applicationId, versionId, { typedName: '{{rescue_name}}' });

    const { rows } = await db.pool.query<{ pdf: Buffer }>('SELECT pdf FROM adoption_agreements');
    const pdf = rows[0].pdf.toString('latin1');
    expect(pdf).toContain('Signed by {{rescue_name}}.');
    expect(pdf).not.toContain('Signed by Happy Tails Rescue');
  });

  it('rejects a second signature with ALREADY_EXISTS', async () => {
    await enable();
    const versionId = await publishTemplate();
    const applicationId = await seedApplication();
    await sign(applicationId, versionId);

    await expect(sign(applicationId, versionId)).rejects.toMatchObject({
      code: 'ALREADY_EXISTS',
    });
    expect(await agreementCount()).toBe(1);
  });

  it('lets exactly one of two concurrent sign requests win', async () => {
    await enable();
    const versionId = await publishTemplate();
    const applicationId = await seedApplication();

    const results = await Promise.allSettled([
      sign(applicationId, versionId),
      sign(applicationId, versionId),
    ]);

    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.filter(r => r.status === 'rejected');
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: 'ALREADY_EXISTS',
    });
    expect(await agreementCount()).toBe(1);
  });

  it.each(['submitted', 'under_review', 'rejected', 'withdrawn', 'adopted', 'draft'])(
    'rejects an application in status %s with FAILED_PRECONDITION',
    async status => {
      await enable();
      const versionId = await publishTemplate();
      const applicationId = await seedApplication(status);

      await expect(sign(applicationId, versionId)).rejects.toMatchObject({
        code: 'FAILED_PRECONDITION',
      });
      expect(await agreementCount()).toBe(0);
    }
  );

  it('rejects when the rescue has never enabled agreements', async () => {
    const versionId = await publishTemplate();
    const applicationId = await seedApplication();

    await expect(sign(applicationId, versionId)).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
    });
  });

  it('rejects when the rescue switched agreements off again', async () => {
    await enable();
    const versionId = await publishTemplate();
    await enable(false);
    const applicationId = await seedApplication();

    await expect(sign(applicationId, versionId)).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
    });
  });

  it('rejects when the rescue has no published template', async () => {
    await enable();
    const applicationId = await seedApplication();

    await expect(sign(applicationId, randomUUID())).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
    });
  });

  it('rejects a stale template version, so the adopter signs only what they were shown', async () => {
    await enable();
    const staleVersionId = await publishTemplate('Old wording');
    await publishTemplate('New wording');
    const applicationId = await seedApplication();

    await expect(sign(applicationId, staleVersionId)).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
    });
    expect(await agreementCount()).toBe(0);
  });

  describe('when a name in the text changes between reading and signing', () => {
    const rename = {
      pet: () => petsClient.getPet.mockResolvedValueOnce({ pet: { name: 'Rex' } }),
      rescue: () => rescueClient.getRescue.mockResolvedValueOnce({ rescue: { name: 'New Name' } }),
    };
    const read = async (applicationId: string) => {
      const { agreement } = await getAgreementToSign(deps, adopter(), { applicationId });
      if (agreement === undefined) throw new Error('expected an agreement to sign');
      return agreement;
    };

    it.each(['pet', 'rescue'] as const)(
      'refuses the signature after a %s rename, storing nothing',
      async renamed => {
        await enable();
        await publishTemplate();
        const applicationId = await seedApplication();
        const { templateVersionId, contentSha256 } = await read(applicationId);

        rename[renamed]();
        await expect(
          sign(applicationId, templateVersionId, { contentSha256 })
        ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
        expect(await agreementCount()).toBe(0);
      }
    );

    it('refuses a signature that does not say which text was read, storing nothing', async () => {
      await enable();
      const versionId = await publishTemplate();
      const applicationId = await seedApplication();

      await expect(
        sign(applicationId, versionId, { contentSha256: undefined })
      ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
      expect(await agreementCount()).toBe(0);
    });

    it('signs when nothing has changed', async () => {
      await enable();
      await publishTemplate();
      const applicationId = await seedApplication();
      const { templateVersionId, contentSha256 } = await read(applicationId);

      await sign(applicationId, templateVersionId, { contentSha256 });
      expect(await agreementCount()).toBe(1);
    });
  });

  it('rejects an unknown application with NOT_FOUND', async () => {
    await expect(sign(randomUUID(), randomUUID())).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('rejects another adopter, rescue staff and admins: nobody signs on the adopter behalf', async () => {
    await enable();
    const versionId = await publishTemplate();
    const applicationId = await seedApplication();
    const request = {
      applicationId,
      templateVersionId: versionId,
      typedName: 'Not The Adopter',
      consent: true,
    };

    for (const principal of [adopter(randomUUID()), staff, admin]) {
      await expect(signAgreement(deps, principal, request)).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      });
    }
    expect(await agreementCount()).toBe(0);
  });

  it.each([
    ['blank typed name', { typedName: '   ' }],
    ['one character typed name', { typedName: ' J ' }],
    ['consent not given', { consent: false }],
    ['malformed template version id', { templateVersionId: 'nope' }],
  ])('rejects %s with INVALID_ARGUMENT', async (_label, overrides) => {
    await enable();
    const versionId = await publishTemplate();
    const applicationId = await seedApplication();

    await expect(sign(applicationId, versionId, overrides)).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
    expect(await agreementCount()).toBe(0);
  });

  it('records the typed name trimmed but otherwise exactly as typed', async () => {
    await enable();
    const versionId = await publishTemplate();
    const applicationId = await seedApplication();

    await sign(applicationId, versionId, { typedName: '  jAmIe  riVERS ' });

    const { rows } = await db.pool.query<{ typed_name: string }>(
      'SELECT typed_name FROM adoption_agreements'
    );
    expect(rows[0].typed_name).toBe('jAmIe  riVERS');
  });

  it('refuses to UPDATE or DELETE a signed agreement', async () => {
    await enable();
    const versionId = await publishTemplate();
    const applicationId = await seedApplication();
    await sign(applicationId, versionId);

    await expect(
      db.pool.query(`UPDATE adoption_agreements SET typed_name = 'Someone Else'`)
    ).rejects.toThrow(/append-only/);
    await expect(db.pool.query('DELETE FROM adoption_agreements')).rejects.toThrow(/append-only/);
    expect(await agreementCount()).toBe(1);
  });

  it('is unaffected when the rescue later publishes a new template version', async () => {
    await enable();
    const versionId = await publishTemplate('Signed wording');
    const applicationId = await seedApplication();
    await sign(applicationId, versionId);

    await publishTemplate('Later wording');

    const { rows } = await db.pool.query<{
      template_version_id: string;
      template_version_number: number;
    }>('SELECT template_version_id, template_version_number FROM adoption_agreements');
    expect(rows[0]).toEqual({ template_version_id: versionId, template_version_number: 1 });
  });
});
