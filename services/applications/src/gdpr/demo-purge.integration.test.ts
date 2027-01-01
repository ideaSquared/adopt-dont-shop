// Real-Postgres coverage for the applications slice of the staging demo purge: what a
// purged demo user or rescue takes with it, and what it must leave alone.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
import { createHash, randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  APPLICATIONS_PROCESS,
  APPLICATIONS_UPDATE,
  type RescueId,
  type UserId,
} from '@adopt-dont-shop/lib.types';
import {
  createTestDatabase,
  makeNatsDouble,
  testPrincipal,
  type TestDatabase,
} from '@adopt-dont-shop/test-utils';

import { purgeDemoRescues, purgeDemoUsers } from './demo-purge.js';
import { eraseApplications } from './erase.js';
import type { ApplicationEvent } from '../domain/index.js';
import type { HandlerDeps } from '../grpc/adapter.js';
import { APPLICATION_ADOPTER_ERASED, saveDraftAnswers } from '../grpc/handlers.js';
import type { NotificationsClient } from '../grpc/notifications-client.js';
import { FORM_REFERENCE_ID, updateReferenceCheck } from '../grpc/reference-check-handlers.js';
import { listReferenceChecks } from '../grpc/reference-check-list-handlers.js';
import {
  makeSendReferenceRequest,
  REFERENCE_REQUEST_ADOPTER_ERASED,
} from '../grpc/reference-request-send-handlers.js';
import {
  getReferenceRequest,
  submitReferenceResponse,
} from '../grpc/reference-response-handlers.js';
import type { RescueClient } from '../grpc/rescue-client.js';
import { startReview } from '../grpc/review-handlers.js';
import { sendReferenceRequestReminders } from '../jobs/reference-request-reminders.js';
import type { ServiceLogger } from '../logger.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const SETUP_TIMEOUT_MS = 120_000;
let db: TestDatabase;
const AGREEMENT_PDF = Buffer.from('%PDF-1.4 signed agreement bytes');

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

// Erasure vs signed agreements (#1954). Same file as the demo purge because both need the exact
// `applications` schema, so they cannot run as parallel files.
describe.skipIf(!process.env.DATABASE_URL)('erasure and signed agreements (real Postgres)', () => {
  beforeAll(async () => {
    db = await createTestDatabase({
      schemaPrefix: 'applications',
      exactSchemaName: true,
      migrationsDir: MIGRATIONS_DIR,
      registerTsxLoader: true,
    });
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
  });

  const eraseUser = async (userId: string): Promise<number> => {
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      const total = await eraseApplications(client, {
        userId,
        correlationId: randomUUID(),
        requestedAt: new Date().toISOString(),
      });
      await client.query('COMMIT');
      return total;
    } finally {
      client.release();
    }
  };

  const seedSignedApplication = async (userId: string) => {
    const applicationId = randomUUID();
    const agreementId = randomUUID();
    const templateId = randomUUID();
    const versionId = randomUUID();
    const rescueId = randomUUID();
    await db.pool.query(
      `INSERT INTO applications
         (application_id, user_id, pet_id, rescue_id, status, applicant_name, applicant_email, notes)
       VALUES ($1, $2, $3, $4, 'approved', 'Jamie Rivers', 'jamie@example.com', 'a note')`,
      [applicationId, userId, randomUUID(), rescueId]
    );
    await db.pool.query(
      `INSERT INTO adoption_agreement_templates (template_id, rescue_id) VALUES ($1, $2)`,
      [templateId, rescueId]
    );
    await db.pool.query(
      `INSERT INTO adoption_agreement_template_versions
         (version_id, template_id, version_number, title, body, body_sha256, created_by)
       VALUES ($1, $2, 1, 'Agreement', 'Body', $3, $4)`,
      [versionId, templateId, 'a'.repeat(64), randomUUID()]
    );
    await db.pool.query(
      `INSERT INTO adoption_agreements
         (agreement_id, application_id, rescue_id, signer_user_id, typed_name, signed_at,
          template_version_id, template_version_number, template_body_sha256, pdf, pdf_sha256)
       VALUES ($1, $2, $3, $4, 'Jamie Rivers', now(), $5, 1, $6, $7, $8)`,
      [
        agreementId,
        applicationId,
        rescueId,
        userId,
        versionId,
        'b'.repeat(64),
        AGREEMENT_PDF,
        createHash('sha256').update(AGREEMENT_PDF).digest('hex'),
      ]
    );
    return { applicationId, agreementId };
  };

  it('leaves the signed agreement row and its AGREEMENT_PDF bytes intact', async () => {
    const userId = randomUUID();
    const { agreementId } = await seedSignedApplication(userId);

    await eraseUser(userId);

    const { rows } = await db.pool.query<{ typed_name: string; pdf: Buffer; pdf_sha256: string }>(
      `SELECT typed_name, pdf, pdf_sha256 FROM adoption_agreements WHERE agreement_id = $1`,
      [agreementId]
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.typed_name).toBe('Jamie Rivers');
    expect(Buffer.from(rows[0]?.pdf ?? '').equals(AGREEMENT_PDF)).toBe(true);
    expect(rows[0]?.pdf_sha256).toBe(createHash('sha256').update(AGREEMENT_PDF).digest('hex'));
  });

  it('still anonymises the application the agreement belongs to', async () => {
    const userId = randomUUID();
    const { applicationId } = await seedSignedApplication(userId);

    await eraseUser(userId);

    const { rows } = await db.pool.query<{
      applicant_name: string | null;
      applicant_email: string | null;
      notes: string | null;
    }>(
      `SELECT applicant_name, applicant_email, notes FROM applications WHERE application_id = $1`,
      [applicationId]
    );
    expect(rows[0]).toEqual({ applicant_name: null, applicant_email: null, notes: null });
  });

  it('does not count the retained agreement in the erasure total', async () => {
    const withAgreement = randomUUID();
    const without = randomUUID();
    await seedSignedApplication(withAgreement);
    await db.pool.query(
      `INSERT INTO applications (application_id, user_id, pet_id, rescue_id, status)
       VALUES ($1, $2, $3, $4, 'submitted')`,
      [randomUUID(), without, randomUUID(), randomUUID()]
    );

    // One application row each, nothing else to delete: the agreement adds nothing.
    expect(await eraseUser(withAgreement)).toBe(await eraseUser(without));
  });
});

// Erasure vs the referee an adopter named (#1937, the referee part of #2500). In this file for the
// same reason as the agreements above: erasure names the exact `applications` schema.
describe.skipIf(!process.env.DATABASE_URL)('erasure and referee details (real Postgres)', () => {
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

  const REFEREE_NAME = 'Sam Referee';
  const REFEREE_EMAIL = 'sam.referee@example.com';
  const RESCUE_ID = randomUUID();
  // UserId / RescueId are branded strings with no runtime form, so a cast is the only way in.
  const staff = testPrincipal({
    userId: randomUUID() as UserId,
    roles: ['rescue_staff'],
    rescueId: RESCUE_ID as RescueId,
    permissions: [APPLICATIONS_PROCESS, APPLICATIONS_UPDATE],
  });

  const erasureOf = (userId: string) => ({
    userId,
    correlationId: randomUUID(),
    requestedAt: new Date().toISOString(),
  });
  const erase = (userId: string): Promise<void> =>
    run(async client => {
      await eraseApplications(client, erasureOf(userId));
    });

  const setup = () => {
    const deps: HandlerDeps = { pool: db.pool, nats: makeNatsDouble().connection };
    const sendEmail = vi
      .fn<NotificationsClient['sendEmail']>()
      .mockResolvedValue({ emailId: randomUUID(), alreadyQueued: false });
    const getRescue = vi.fn().mockResolvedValue({ rescue: { name: 'Happy Tails Rescue' } });
    const emailDeps = {
      rescueClient: { getRescue } as unknown as RescueClient,
      authClient: { getFirstName: vi.fn().mockResolvedValue('Alex'), close: vi.fn() },
      notificationsClient: { sendEmail, close: vi.fn() },
      frontendUrl: 'https://adopt.example.org',
      logger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        debug: vi.fn(),
      } as unknown as ServiceLogger,
    };
    return { deps, sendEmail, getRescue, emailDeps, send: makeSendReferenceRequest(emailDeps) };
  };

  const formAnswers = {
    personalInfo: { firstName: 'Alex', lastName: 'Adopter', email: 'alex.adopter@example.com' },
    answers: {
      reference_name: REFEREE_NAME,
      reference_contact: REFEREE_EMAIL,
      reference_relationship: 'Neighbour',
    },
    referencesConsented: true,
  };

  // An application sent through the adopter form, in the event store and the read model.
  const seedApplication = async (userId: string = randomUUID()) => {
    const applicationId = randomUUID();
    const petId = randomUUID();
    const at = new Date().toISOString();
    const events: ApplicationEvent[] = [
      {
        type: 'draftCreated',
        applicationId,
        adopterId: userId,
        petId,
        rescueId: RESCUE_ID,
        at,
      },
      { type: 'draftAnswersSaved', applicationId, answersPatch: formAnswers, references: null, at },
      { type: 'draftSubmitted', applicationId, at },
    ];
    for (const [index, event] of events.entries()) {
      await db.pool.query(
        `INSERT INTO application_events
           (event_id, aggregate_id, version, event_type, event_data, occurred_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4::jsonb, $5)`,
        [applicationId, index + 1, event.type, JSON.stringify(event), at]
      );
    }
    await db.pool.query(
      `INSERT INTO applications
         (application_id, user_id, pet_id, rescue_id, status, documents, version,
          applicant_name, applicant_email)
       VALUES ($1, $2, $3, $4, 'submitted', $5::jsonb, 3, 'Alex Adopter', $6)`,
      [
        applicationId,
        userId,
        petId,
        RESCUE_ID,
        JSON.stringify({ answers: formAnswers, references: [] }),
        formAnswers.personalInfo.email,
      ]
    );
    return { applicationId, userId };
  };

  const checksOf = async (applicationId: string) =>
    (
      await db.pool.query<{ name: string; email: string; status: string; notes: string | null }>(
        `SELECT name, email, status::text AS status, notes FROM application_reference_checks
          WHERE application_id = $1`,
        [applicationId]
      )
    ).rows;

  // Everything this schema holds for an application or its adopter, as text.
  const heldText = async (applicationId: string, userId: string): Promise<string> => {
    const { rows } = await db.pool.query<{ held: string }>(
      `SELECT concat_ws(' ',
         (SELECT string_agg(a::text, ' ') FROM applications a WHERE application_id = $1),
         (SELECT string_agg(e::text, ' ') FROM application_events e WHERE aggregate_id = $1),
         (SELECT string_agg(c::text, ' ') FROM application_reference_checks c
           WHERE application_id = $1),
         (SELECT string_agg(r::text, ' ') FROM application_reference_requests r
           WHERE application_id = $1),
         (SELECT string_agg(d::text, ' ') FROM application_drafts d WHERE user_id = $2),
         (SELECT string_agg(d::text, ' ') FROM application_defaults d WHERE user_id = $2),
         (SELECT string_agg(o::text, ' ') FROM event_outbox o)) AS held`,
      [applicationId, userId]
    );
    return rows[0].held;
  };

  // Resolves once a query waits on a lock.
  const untilLockWait = (): Promise<void> =>
    vi.waitFor(
      async () => {
        const { rows } = await db.pool.query<{ waiting: number }>(
          `SELECT count(*)::int AS waiting FROM pg_locks WHERE NOT granted`
        );
        expect(rows[0].waiting).toBeGreaterThan(0);
      },
      { timeout: 5_000, interval: 20 }
    );

  // Runs `action` against an erasure that has done its work but not committed, waits until the
  // action is held up by it, then commits.
  const duringErasure = async (userId: string, action: () => Promise<unknown>): Promise<void> => {
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      await eraseApplications(client, erasureOf(userId));
      const acting = action();
      await untilLockWait();
      await client.query('COMMIT');
      await acting;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  };

  it("clears the referee's name and email everywhere, and keeps the check and the staff's work", async () => {
    const { deps, send } = setup();
    const { applicationId, userId } = await seedApplication();
    await send(deps, staff, { applicationId, referenceId: FORM_REFERENCE_ID });
    await updateReferenceCheck(deps, staff, {
      applicationId,
      referenceId: FORM_REFERENCE_ID,
      notes: 'rang twice',
    });
    await db.pool.query(
      `INSERT INTO application_drafts (draft_id, user_id, pet_id, answers)
       VALUES (gen_random_uuid(), $1, gen_random_uuid(), $2::jsonb)`,
      [userId, JSON.stringify({ ...formAnswers.answers, housing_type: 'house' })]
    );
    await db.pool.query(`INSERT INTO application_defaults (user_id, data) VALUES ($1, $2::jsonb)`, [
      userId,
      JSON.stringify({
        references: {
          personal: [
            { name: REFEREE_NAME, email: REFEREE_EMAIL, relationship: 'Neighbour' },
            'unexpected',
          ],
        },
      }),
    ]);
    const before = await heldText(applicationId, userId);
    expect(before).toContain(REFEREE_NAME);
    expect(before).toContain(REFEREE_EMAIL);

    await erase(userId);

    const after = await heldText(applicationId, userId);
    expect(after).not.toContain(REFEREE_NAME);
    expect(after).not.toContain(REFEREE_EMAIL);
    expect(await checksOf(applicationId)).toEqual([
      { name: '', email: '', status: 'contacted', notes: 'rang twice' },
    ]);
    const { rows } = await db.pool.query(
      `SELECT d.answers, f.data FROM application_drafts d
         JOIN application_defaults f USING (user_id) WHERE d.user_id = $1`,
      [userId]
    );
    expect(rows).toEqual([
      {
        answers: { reference_relationship: 'Neighbour', housing_type: 'house' },
        data: { references: { personal: [{ relationship: 'Neighbour' }, 'unexpected'] } },
      },
    ]);
  });

  it("leaves other adopters' referees alone, and requests for them can still be sent", async () => {
    const { deps, send, sendEmail } = setup();
    const erased = await seedApplication();
    const other = await seedApplication();
    await send(deps, staff, {
      applicationId: other.applicationId,
      referenceId: FORM_REFERENCE_ID,
    });
    await db.pool.query(
      `INSERT INTO application_drafts (draft_id, user_id, pet_id, answers)
       VALUES (gen_random_uuid(), $1, gen_random_uuid(), $2::jsonb)`,
      [other.userId, JSON.stringify(formAnswers.answers)]
    );

    await erase(erased.userId);

    expect(await checksOf(other.applicationId)).toMatchObject([
      { name: REFEREE_NAME, email: REFEREE_EMAIL },
    ]);
    const { rows } = await db.pool.query(
      `SELECT answers FROM application_drafts WHERE user_id = $1`,
      [other.userId]
    );
    expect(rows).toEqual([{ answers: formAnswers.answers }]);
    await send(deps, staff, {
      applicationId: other.applicationId,
      referenceId: FORM_REFERENCE_ID,
    });
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['a check that was already contacted', true],
    ['no check yet', false],
  ])('refuses a send after erasure, with %s', async (_label, sentBefore) => {
    const { deps, send, sendEmail } = setup();
    const { applicationId, userId } = await seedApplication();
    if (sentBefore) {
      await send(deps, staff, { applicationId, referenceId: FORM_REFERENCE_ID });
    }
    await erase(userId);
    sendEmail.mockClear();

    await expect(
      send(deps, staff, { applicationId, referenceId: FORM_REFERENCE_ID })
    ).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
      message: REFERENCE_REQUEST_ADOPTER_ERASED,
    });

    expect(sendEmail).not.toHaveBeenCalled();
    const { references } = await listReferenceChecks(deps, staff, { applicationId });
    expect(references.map(r => r.canSendRequest)).toEqual(sentBefore ? [false] : []);
  });

  it('refuses a send even if the application comes to name a referee again', async () => {
    const { deps, send, sendEmail } = setup();
    const { applicationId, userId } = await seedApplication();
    await erase(userId);
    await db.pool.query(`UPDATE applications SET documents = $2::jsonb WHERE application_id = $1`, [
      applicationId,
      JSON.stringify({ answers: formAnswers, references: [] }),
    ]);

    const { references } = await listReferenceChecks(deps, staff, { applicationId });
    expect(references).toMatchObject([{ canSendRequest: false }]);
    await expect(
      send(deps, staff, { applicationId, referenceId: FORM_REFERENCE_ID })
    ).rejects.toMatchObject({ message: REFERENCE_REQUEST_ADOPTER_ERASED });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('refuses a send that had already read the details when the erasure ran', async () => {
    const { deps, send, sendEmail, getRescue } = setup();
    const { applicationId, userId } = await seedApplication();
    // The rescue lookup sits between the send's first read and its transaction.
    getRescue.mockImplementationOnce(async () => {
      await erase(userId);
      return { rescue: { name: 'Happy Tails Rescue' } };
    });

    await expect(
      send(deps, staff, { applicationId, referenceId: FORM_REFERENCE_ID })
    ).rejects.toMatchObject({ message: REFERENCE_REQUEST_ADOPTER_ERASED });

    expect(sendEmail).not.toHaveBeenCalled();
    expect(await checksOf(applicationId)).toEqual([]);
  });

  it('clears what a send wrote when the erasure starts while the email is being queued', async () => {
    const { deps, send, sendEmail } = setup();
    const { applicationId, userId } = await seedApplication();
    let erasing: Promise<void> | undefined;
    sendEmail.mockImplementationOnce(async () => {
      erasing = erase(userId);
      await untilLockWait();
      return { emailId: randomUUID(), alreadyQueued: false };
    });

    await send(deps, staff, { applicationId, referenceId: FORM_REFERENCE_ID });
    await erasing;

    const held = await heldText(applicationId, userId);
    expect(held).not.toContain(REFEREE_NAME);
    expect(held).not.toContain(REFEREE_EMAIL);
    await expect(
      send(deps, staff, { applicationId, referenceId: FORM_REFERENCE_ID })
    ).rejects.toMatchObject({ message: REFERENCE_REQUEST_ADOPTER_ERASED });
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it('makes a link the referee already has read as invalid', async () => {
    const { deps, send, sendEmail } = setup();
    const { applicationId, userId } = await seedApplication();
    await send(deps, staff, { applicationId, referenceId: FORM_REFERENCE_ID });
    const { responseUrl } = JSON.parse(sendEmail.mock.calls[0][0].templateDataJson) as {
      responseUrl: string;
    };
    const token = responseUrl.slice(responseUrl.lastIndexOf('/') + 1);

    await erase(userId);

    await expect(getReferenceRequest(deps, undefined, { token })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(
      submitReferenceResponse(deps, undefined, {
        token,
        knownForMonths: 12,
        relationship: 'Neighbour',
        suitabilityRating: 5,
        concerns: '',
        consentToContact: true,
      })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  const dueForReminder = async () => {
    const context = setup();
    const application = await seedApplication();
    await context.send(context.deps, staff, {
      applicationId: application.applicationId,
      referenceId: FORM_REFERENCE_ID,
    });
    await db.pool.query(
      `UPDATE application_reference_requests
          SET sent_at = now() - interval '7 days', expires_at = now() + interval '7 days'
        WHERE application_id = $1`,
      [application.applicationId]
    );
    context.sendEmail.mockClear();
    return { ...context, ...application };
  };

  it('sends no reminder for an erased adopter', async () => {
    const { deps, emailDeps, sendEmail, userId } = await dueForReminder();
    await erase(userId);

    const result = await sendReferenceRequestReminders(deps, emailDeps, { batchSize: 50 });

    expect(result).toEqual({ remindedCount: 0, failedCount: 0 });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('sends no reminder when the erasure runs after the job picked the request', async () => {
    const { deps, emailDeps, sendEmail, getRescue, userId } = await dueForReminder();
    getRescue.mockImplementationOnce(async () => {
      await erase(userId);
      return { rescue: { name: 'Happy Tails Rescue' } };
    });

    const result = await sendReferenceRequestReminders(deps, emailDeps, { batchSize: 50 });

    expect(result).toEqual({ remindedCount: 0, failedCount: 0 });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('makes an erasure wait for a reminder that is being sent', async () => {
    const { deps, emailDeps, sendEmail, applicationId, userId } = await dueForReminder();
    let erased = false;
    let erasing: Promise<void> | undefined;
    sendEmail.mockImplementationOnce(async () => {
      erasing = erase(userId).then(() => {
        erased = true;
      });
      await untilLockWait();
      expect(erased).toBe(false);
      return { emailId: randomUUID(), alreadyQueued: false };
    });

    await expect(
      sendReferenceRequestReminders(deps, emailDeps, { batchSize: 50 })
    ).resolves.toEqual({ remindedCount: 1, failedCount: 0 });
    await erasing;

    expect(await heldText(applicationId, userId)).not.toContain(REFEREE_EMAIL);
  });

  it('does not seed the details into a check staff touch while the erasure runs', async () => {
    const { deps } = setup();
    const { applicationId, userId } = await seedApplication();
    await duringErasure(userId, () =>
      updateReferenceCheck(deps, staff, {
        applicationId,
        referenceId: FORM_REFERENCE_ID,
        status: 'contacted',
      })
    );

    expect(await checksOf(applicationId)).toEqual([
      { name: '', email: '', status: 'contacted', notes: null },
    ]);
  });

  it('does not bring the details back when a command loaded them before the erasure', async () => {
    const { deps } = setup();
    const { applicationId, userId } = await seedApplication();
    await duringErasure(userId, () => startReview(deps, staff, { applicationId }));

    const { rows } = await db.pool.query(
      `SELECT status::text AS status, documents, applicant_name, applicant_email
         FROM applications WHERE application_id = $1`,
      [applicationId]
    );
    // The staff's action still counts; only the details stay gone.
    expect(rows).toEqual([
      {
        status: 'under_review',
        documents: { answers: {}, references: [] },
        applicant_name: null,
        applicant_email: null,
      },
    ]);
    expect(await heldText(applicationId, userId)).not.toContain(REFEREE_EMAIL);
  });

  it('refuses answers that name a referee once the adopter is erased', async () => {
    const { deps } = setup();
    const { applicationId, userId } = await seedApplication();
    await startReview(deps, staff, { applicationId });
    const save = () =>
      saveDraftAnswers(deps, staff, {
        applicationId,
        expectedVersion: 4,
        answersPatchJson: JSON.stringify(formAnswers),
        referencesJson: JSON.stringify([
          { name: REFEREE_NAME, email: REFEREE_EMAIL, relationship: 'Neighbour' },
        ]),
      });
    await duringErasure(userId, () =>
      expect(save()).rejects.toMatchObject({
        code: 'FAILED_PRECONDITION',
        message: APPLICATION_ADOPTER_ERASED,
      })
    );
    await expect(save()).rejects.toMatchObject({ message: APPLICATION_ADOPTER_ERASED });

    expect(await heldText(applicationId, userId)).not.toContain(REFEREE_EMAIL);
  });

  it('is safe to repeat, and changes nothing about the referee the second time', async () => {
    const { deps, send } = setup();
    const { applicationId, userId } = await seedApplication();
    await send(deps, staff, { applicationId, referenceId: FORM_REFERENCE_ID });
    const stamps = async () =>
      (
        await db.pool.query(
          `SELECT a.adopter_erased_at, c.* FROM applications a
             JOIN application_reference_checks c USING (application_id)
            WHERE application_id = $1`,
          [applicationId]
        )
      ).rows;

    await erase(userId);
    const first = await stamps();
    await erase(userId);

    expect(first).toHaveLength(1);
    expect(first[0].adopter_erased_at).not.toBeNull();
    expect(await stamps()).toEqual(first);
  });
});
