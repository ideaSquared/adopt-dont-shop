// Real-Postgres coverage for GetAgreementToSign (#1956): the text an adopter is asked to sign, and
// every reason there is nothing to sign.
//
// Skipped (not silently passed) when DATABASE_URL is not set; see docs/testing.md.
import { randomUUID } from 'node:crypto';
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
  type TestDatabase,
} from '@adopt-dont-shop/test-utils';

import type { HandlerDeps } from './adapter.js';
import { makeSignAgreement } from './agreement-sign-handlers.js';
import {
  saveAgreementTemplateVersion,
  updateAgreementSettings,
} from './agreement-template-handlers.js';
import { makeGetAgreementToSign } from './agreement-to-sign-handlers.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

const RESCUE_ID = randomUUID();
const ADOPTER_ID = randomUUID();
const STAFF_ID = randomUUID();

// UserId / RescueId are branded strings with no runtime form, so casts are the only way to build them.
const adopter = (userId = ADOPTER_ID) =>
  testPrincipal({
    userId: userId as UserId,
    roles: ['adopter'],
    permissions: [APPLICATIONS_VIEW, APPLICATIONS_UPDATE],
  });
const staff = testPrincipal({
  userId: STAFF_ID as UserId,
  roles: ['rescue_staff'],
  rescueId: RESCUE_ID as RescueId,
  permissions: [APPLICATIONS_VIEW, APPLICATIONS_UPDATE, RESCUE_SETTINGS_UPDATE],
});

const clients = {
  petsClient: {
    getPet: vi.fn().mockResolvedValue({ pet: { name: 'Biscuit' } }),
    close: vi.fn(),
  },
  rescueClient: {
    getRescue: vi.fn().mockResolvedValue({ rescue: { name: 'Happy Tails Rescue' } }),
    close: vi.fn(),
  },
};
const getAgreementToSign = makeGetAgreementToSign(clients as never);
const signAgreement = makeSignAgreement(clients as never);

describe.skipIf(!process.env.DATABASE_URL)('GetAgreementToSign (real Postgres)', () => {
  let db: TestDatabase;
  let deps: HandlerDeps;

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
                application_events, applications, event_outbox CASCADE`
    );
    deps = { pool: db.pool, nats: makeNatsDouble().connection };
  });

  const seedApplication = async (status = 'approved'): Promise<string> => {
    const applicationId = randomUUID();
    await db.pool.query(
      `INSERT INTO applications (application_id, user_id, pet_id, rescue_id, status)
       VALUES ($1, $2, $3, $4, $5)`,
      [applicationId, ADOPTER_ID, randomUUID(), RESCUE_ID, status]
    );
    await db.pool.query(
      `INSERT INTO application_events
         (event_id, aggregate_id, version, event_type, event_data, occurred_at, actor_user_id)
       VALUES ($1, $2, 1, 'approved', '{}'::jsonb, '2026-03-01T10:00:00Z', $3)`,
      [randomUUID(), applicationId, STAFF_ID]
    );
    return applicationId;
  };
  const publish = async (body: string): Promise<string> => {
    const res = await saveAgreementTemplateVersion(deps, staff, {
      rescueId: RESCUE_ID,
      title: 'Adopting {{pet_name}}',
      body,
    });
    return res.version?.versionId ?? '';
  };
  const enable = (enabled = true) =>
    updateAgreementSettings(deps, staff, { rescueId: RESCUE_ID, enabled });

  it('returns the newest version with the names to fill in', async () => {
    await enable();
    await publish('Old text.');
    const current = await publish('I, {{adopter_name}}, will love {{pet_name}}.');

    const res = await getAgreementToSign(deps, adopter(), {
      applicationId: await seedApplication(),
    });

    expect(res.agreement).toEqual({
      templateVersionId: current,
      title: 'Adopting {{pet_name}}',
      body: 'I, {{adopter_name}}, will love {{pet_name}}.',
      petName: 'Biscuit',
      rescueName: 'Happy Tails Rescue',
      contentSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
  });

  it('returns a version that signing accepts, and nothing once it is signed', async () => {
    await enable();
    await publish('I will love {{pet_name}}.');
    const applicationId = await seedApplication();

    const shown = await getAgreementToSign(deps, adopter(), { applicationId });
    await signAgreement(deps, adopter(), {
      applicationId,
      templateVersionId: shown.agreement?.templateVersionId ?? '',
      contentSha256: shown.agreement?.contentSha256,
      typedName: 'Jamie Rivers',
      consent: true,
    });

    expect(
      (await getAgreementToSign(deps, adopter(), { applicationId })).agreement
    ).toBeUndefined();
  });

  it.each(['submitted', 'rejected', 'withdrawn', 'adopted'])(
    'returns nothing for an application that is %s',
    async status => {
      await enable();
      await publish('Text.');

      const res = await getAgreementToSign(deps, adopter(), {
        applicationId: await seedApplication(status),
      });
      expect(res.agreement).toBeUndefined();
    }
  );

  it('returns nothing when the rescue never enabled agreements or turned them off', async () => {
    await publish('Text.');
    const applicationId = await seedApplication();
    expect(
      (await getAgreementToSign(deps, adopter(), { applicationId })).agreement
    ).toBeUndefined();

    await enable();
    await enable(false);
    expect(
      (await getAgreementToSign(deps, adopter(), { applicationId })).agreement
    ).toBeUndefined();
  });

  it('returns nothing when the rescue has no saved agreement', async () => {
    await enable();
    const res = await getAgreementToSign(deps, adopter(), {
      applicationId: await seedApplication(),
    });
    expect(res.agreement).toBeUndefined();
  });

  it('answers staff, other adopters and a deleted application as if it did not exist', async () => {
    await enable();
    await publish('Text.');
    const applicationId = await seedApplication();
    const notFound = { code: 'NOT_FOUND', message: 'application not found' };

    await expect(getAgreementToSign(deps, staff, { applicationId })).rejects.toMatchObject(
      notFound
    );
    await expect(
      getAgreementToSign(deps, adopter(randomUUID()), { applicationId })
    ).rejects.toMatchObject(notFound);

    await db.pool.query(`UPDATE applications SET deleted_at = now() WHERE application_id = $1`, [
      applicationId,
    ]);
    await expect(getAgreementToSign(deps, adopter(), { applicationId })).rejects.toMatchObject(
      notFound
    );
  });
});
