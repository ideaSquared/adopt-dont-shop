// Real-Postgres coverage for ListReferenceChecks (#1937), and for sending to the reference an
// adopter named in the application form.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  APPLICATIONS_CREATE,
  APPLICATIONS_PROCESS,
  APPLICATIONS_UPDATE,
  APPLICATIONS_VIEW,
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
import { makeStartDraft, makeSubmitDraft, saveDraftAnswers } from './handlers.js';
import type { NotificationsClient } from './notifications-client.js';
import type { PetsClient } from './pets-client.js';
import { FORM_REFERENCE_ID, updateReferenceCheck } from './reference-check-handlers.js';
import { listReferenceChecks } from './reference-check-list-handlers.js';
import {
  makeSendReferenceRequest,
  MAX_REFERENCE_REQUEST_SENDS,
  REFERENCE_REQUEST_NO_EMAIL,
} from './reference-request-send-handlers.js';
import type { RescueClient } from './rescue-client.js';
import type { ServiceLogger } from '../logger.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

const DB_OPTIONS = {
  schemaPrefix: 'applications',
  migrationsDir: MIGRATIONS_DIR,
  registerTsxLoader: true,
} as const;

const RESCUE_ID = randomUUID();
const REFEREE_EMAIL = 'sam.referee@example.com';

// randomUUID() is a plain string; UserId/RescueId are branded strings with no runtime
// representation, so casts are the only way to build them.
const adopter = testPrincipal({
  userId: randomUUID() as UserId,
  roles: ['adopter'],
  permissions: [APPLICATIONS_CREATE, APPLICATIONS_UPDATE, APPLICATIONS_VIEW],
});
const staffOf = (rescueId: string, permissions: Permission[] = [APPLICATIONS_PROCESS]) =>
  testPrincipal({
    userId: randomUUID() as UserId,
    roles: ['rescue_staff'],
    rescueId: rescueId as RescueId,
    permissions,
  });
const staff = staffOf(RESCUE_ID);

// Only getPet is used here; the cast is for the unused gRPC surface.
const petsClient = {
  getPet: vi.fn().mockResolvedValue({ pet: { rescueId: RESCUE_ID } }),
} as unknown as PetsClient;
const startDraft = makeStartDraft(petsClient);
const submitDraft = makeSubmitDraft(petsClient);

describe.skipIf(!process.env.DATABASE_URL)('listReferenceChecks (real Postgres)', () => {
  let db: TestDatabase;
  let deps: HandlerDeps;
  const sendEmail = vi.fn<NotificationsClient['sendEmail']>();
  const send = makeSendReferenceRequest({
    rescueClient: {
      getRescue: vi.fn().mockResolvedValue({ rescue: { name: 'Happy Tails Rescue' } }),
    } as unknown as RescueClient,
    authClient: { getFirstName: vi.fn().mockResolvedValue('Alex'), close: vi.fn() },
    notificationsClient: { sendEmail, close: vi.fn() },
    frontendUrl: 'https://adopt.example.org',
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as ServiceLogger,
  });

  beforeAll(async () => {
    db = await createTestDatabase(DB_OPTIONS);
    deps = { pool: db.pool, nats: makeNatsDouble().connection };
  }, 120_000);
  afterAll(async () => {
    await db.drop();
  });
  beforeEach(async () => {
    sendEmail.mockReset().mockResolvedValue({ emailId: randomUUID(), alreadyQueued: false });
    await db.pool.query('TRUNCATE applications, application_events, event_outbox CASCADE');
  });

  // The three calls POST /api/v1/applications makes, with the body the adopter app posts.
  const submitThroughForm = async (reference: Record<string, string>): Promise<string> => {
    const petId = randomUUID();
    const body = {
      petId,
      answers: { why_adopt: 'We have a big garden.', ...reference },
      referencesConsented: true,
    };
    const draft = await startDraft(deps, adopter, { adopterId: adopter.userId, petId });
    const applicationId = draft.application?.applicationId ?? '';
    const saved = await saveDraftAnswers(deps, adopter, {
      applicationId,
      expectedVersion: draft.application?.version ?? 0,
      answersPatchJson: JSON.stringify(body),
    });
    await submitDraft(deps, adopter, {
      applicationId,
      expectedVersion: saved.application?.version ?? 0,
    });
    return applicationId;
  };

  const formReference = (contact: string) => ({
    reference_name: 'Sam Referee',
    reference_contact: contact,
    reference_relationship: 'Neighbour',
  });

  const seedApplication = async (
    references: ReadonlyArray<Record<string, string>>,
    status = 'submitted'
  ): Promise<string> => {
    const applicationId = randomUUID();
    await db.pool.query(
      `INSERT INTO applications (application_id, user_id, pet_id, rescue_id, status, documents)
       VALUES ($1, $2, $3, $4, $5::application_status, $6::jsonb)`,
      [
        applicationId,
        randomUUID(),
        randomUUID(),
        RESCUE_ID,
        status,
        JSON.stringify({ answers: {}, references }),
      ]
    );
    return applicationId;
  };

  const ADA = { name: 'Ada Lovelace', email: 'ada@example.com', relationship: 'Friend' };
  const GRACE = { name: 'Grace Hopper', email: 'grace@example.com', relationship: 'Colleague' };

  it('lets staff send to the email address given in a form the adopter submitted', async () => {
    const applicationId = await submitThroughForm(formReference(REFEREE_EMAIL));

    const before = await listReferenceChecks(deps, staff, { applicationId });
    expect(before).toEqual({
      references: [
        {
          referenceId: FORM_REFERENCE_ID,
          name: 'Sam Referee',
          relationship: 'Neighbour',
          status: 'pending',
          sendCount: 0,
          canSendRequest: true,
        },
      ],
      maxSends: MAX_REFERENCE_REQUEST_SENDS,
    });

    await send(deps, staff, { applicationId, referenceId: before.references[0].referenceId });

    expect(sendEmail.mock.calls.map(([email]) => email.toEmail)).toEqual([REFEREE_EMAIL]);
    const after = await listReferenceChecks(deps, staff, { applicationId });
    expect(after.references).toMatchObject([
      {
        referenceId: FORM_REFERENCE_ID,
        status: 'contacted',
        sendCount: 1,
        canSendRequest: true,
      },
    ]);
  });

  it.each(['07700 900123', 'sam@example.com or kim@example.com', ''])(
    'lists a reference with the contact "%s" as one that cannot be emailed, and refuses the send',
    async contact => {
      const applicationId = await submitThroughForm(formReference(contact));

      const { references } = await listReferenceChecks(deps, staff, { applicationId });

      expect(references).toMatchObject([
        { referenceId: FORM_REFERENCE_ID, name: 'Sam Referee', canSendRequest: false },
      ]);
      await expect(
        send(deps, staff, { applicationId, referenceId: FORM_REFERENCE_ID })
      ).rejects.toMatchObject({
        code: 'FAILED_PRECONDITION',
        message: REFERENCE_REQUEST_NO_EMAIL,
      });
      expect(sendEmail).not.toHaveBeenCalled();
    }
  );

  it('lists nothing when the adopter named no reference', async () => {
    const applicationId = await submitThroughForm({});

    const { references } = await listReferenceChecks(deps, staff, { applicationId });

    expect(references).toEqual([]);
  });

  it('keeps a tracked reference on the same person when the form answers change', async () => {
    const applicationId = await submitThroughForm(formReference(REFEREE_EMAIL));
    await send(deps, staff, { applicationId, referenceId: FORM_REFERENCE_ID });
    await db.pool.query(
      `UPDATE applications
          SET documents = jsonb_set(
                jsonb_set(documents, '{answers,answers,reference_contact}', '"kim@example.com"'),
                '{answers,answers,reference_name}', '"Kim Other"')
        WHERE application_id = $1`,
      [applicationId]
    );

    const { references } = await listReferenceChecks(deps, staff, { applicationId });
    await send(deps, staff, { applicationId, referenceId: FORM_REFERENCE_ID });

    expect(references).toMatchObject([{ name: 'Sam Referee', sendCount: 1 }]);
    expect(sendEmail.mock.calls.map(([email]) => email.toEmail)).toEqual([
      REFEREE_EMAIL,
      REFEREE_EMAIL,
    ]);
  });

  it('keeps ref-<index> ids for a references list, with each status and count', async () => {
    const applicationId = await seedApplication([ADA, GRACE]);
    await send(deps, staff, { applicationId, referenceId: 'ref-1' });
    await send(deps, staff, { applicationId, referenceId: 'ref-1' });

    const { references } = await listReferenceChecks(deps, staff, { applicationId });

    expect(references).toEqual([
      {
        referenceId: 'ref-0',
        name: 'Ada Lovelace',
        relationship: 'Friend',
        status: 'pending',
        sendCount: 0,
        canSendRequest: true,
      },
      {
        referenceId: 'ref-1',
        name: 'Grace Hopper',
        relationship: 'Colleague',
        status: 'contacted',
        sendCount: 2,
        canSendRequest: true,
      },
    ]);
    expect(sendEmail.mock.calls.map(([email]) => email.toEmail)).toEqual([
      GRACE.email,
      GRACE.email,
    ]);
  });

  it('says a reference cannot be sent to once the cap is reached', async () => {
    const applicationId = await seedApplication([ADA]);
    for (let i = 0; i < MAX_REFERENCE_REQUEST_SENDS; i += 1) {
      await send(deps, staff, { applicationId, referenceId: 'ref-0' });
    }

    const { references } = await listReferenceChecks(deps, staff, { applicationId });

    expect(references).toMatchObject([
      { sendCount: MAX_REFERENCE_REQUEST_SENDS, canSendRequest: false },
    ]);
  });

  it.each(['completed', 'failed'])('says a %s check cannot be sent to', async status => {
    const applicationId = await seedApplication([ADA]);
    await updateReferenceCheck(deps, staff, { applicationId, referenceId: 'ref-0', status });

    const { references } = await listReferenceChecks(deps, staff, { applicationId });

    expect(references).toMatchObject([{ status, canSendRequest: false }]);
  });

  it.each(['withdrawn', 'rejected'])(
    'says a reference on a %s application cannot be sent to',
    async status => {
      const applicationId = await seedApplication([ADA], status);

      const { references } = await listReferenceChecks(deps, staff, { applicationId });

      expect(references).toMatchObject([{ status: 'pending', canSendRequest: false }]);
    }
  );

  it('includes the status of a check whose id is not on the references list', async () => {
    const applicationId = await seedApplication([]);
    await updateReferenceCheck(deps, staff, {
      applicationId,
      referenceId: 'ref-0',
      status: 'contacted',
    });

    const { references } = await listReferenceChecks(deps, staff, { applicationId });

    expect(references).toMatchObject([
      { referenceId: 'ref-0', name: '', status: 'contacted', canSendRequest: false },
    ]);
  });

  it('never returns the email address of a referee', async () => {
    const applicationId = await submitThroughForm(formReference(REFEREE_EMAIL));

    const res = await listReferenceChecks(deps, staff, { applicationId });

    expect(JSON.stringify(res)).not.toContain(REFEREE_EMAIL);
  });

  it.each([
    ["another rescue's staff", staffOf(randomUUID())],
    ['staff who can only view applications', staffOf(RESCUE_ID, [APPLICATIONS_VIEW])],
    ['the adopter who applied', adopter],
  ])('refuses %s', async (_name, principal) => {
    const applicationId = await submitThroughForm(formReference(REFEREE_EMAIL));

    await expect(listReferenceChecks(deps, principal, { applicationId })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('refuses a draft, which is private to the adopter', async () => {
    const applicationId = await seedApplication([ADA], 'draft');

    await expect(listReferenceChecks(deps, staff, { applicationId })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('reports an unknown application as not found, and a malformed id as invalid', async () => {
    await expect(
      listReferenceChecks(deps, staff, { applicationId: randomUUID() })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      listReferenceChecks(deps, staff, { applicationId: 'not-a-uuid' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });
});
