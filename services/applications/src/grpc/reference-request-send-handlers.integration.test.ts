// Real-Postgres coverage for SendReferenceRequest (#1937): the email content, resend
// invalidation, the per-referee cap, the audit event, the permission and state gates, and that the
// raw token and the referee's details reach nothing but the email.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { APPLICATIONS_PROCESS, type RescueId, type UserId } from '@adopt-dont-shop/lib.types';
import {
  createTestDatabase,
  makeNatsDouble,
  testPrincipal,
  type TestDatabase,
} from '@adopt-dont-shop/test-utils';
import type { SendEmailRequest } from '@adopt-dont-shop/proto';

import type { HandlerDeps } from './adapter.js';
import type { AuthClient } from './auth-client.js';
import type { NotificationsClient } from './notifications-client.js';
import {
  makeSendReferenceRequest,
  MAX_REFERENCE_REQUEST_SENDS,
  REFERENCE_REQUEST_APPLICATION_CLOSED,
  REFERENCE_REQUEST_CHECK_FINISHED,
  REFERENCE_REQUEST_LIMIT_REACHED,
  REFERENCE_REQUEST_NO_EMAIL,
  REFERENCE_REQUEST_TEMPLATE,
} from './reference-request-send-handlers.js';
import { hashReferenceToken } from './reference-request-tokens.js';
import { getReferenceRequest } from './reference-response-handlers.js';
import type { RescueClient } from './rescue-client.js';
import type { ServiceLogger } from '../logger.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

const DB_OPTIONS = {
  schemaPrefix: 'applications',
  migrationsDir: MIGRATIONS_DIR,
  registerTsxLoader: true,
} as const;

const RESCUE_ID = randomUUID();
const RESCUE_NAME = 'Happy Tails Rescue';
const REFEREE_EMAIL = 'pat.referee@example.com';
const REFEREE_NAME = 'Pat Referee';
const FRONTEND_URL = 'https://adopt.example.org';

// randomUUID() is a plain string; UserId/RescueId are branded strings with no runtime
// representation, so casts are the only way to build them.
const staff = testPrincipal({
  userId: randomUUID() as UserId,
  roles: ['rescue_staff'],
  rescueId: RESCUE_ID as RescueId,
  permissions: [APPLICATIONS_PROCESS],
});

const tokenFromEmail = (req: SendEmailRequest): string => {
  const url = (JSON.parse(req.templateDataJson) as { responseUrl: string }).responseUrl;
  return url.slice(url.lastIndexOf('/') + 1);
};

describe.skipIf(!process.env.DATABASE_URL)('sendReferenceRequest (real Postgres)', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase(DB_OPTIONS);
  }, 120_000);
  afterAll(async () => {
    await db.drop();
  });
  beforeEach(async () => {
    await db.pool.query(
      'TRUNCATE applications, application_reference_checks, event_outbox CASCADE'
    );
  });

  const setup = () => {
    const nats = makeNatsDouble();
    const deps: HandlerDeps = { pool: db.pool, nats: nats.connection };
    const sendEmail = vi.fn<NotificationsClient['sendEmail']>().mockResolvedValue({
      emailId: randomUUID(),
      alreadyQueued: false,
    });
    const getRescue = vi.fn().mockResolvedValue({ rescue: { name: RESCUE_NAME } });
    const getFirstName = vi.fn<AuthClient['getFirstName']>().mockResolvedValue('Alex');
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const send = makeSendReferenceRequest({
      rescueClient: { getRescue } as unknown as RescueClient,
      notificationsClient: { sendEmail, close: vi.fn() },
      authClient: { getFirstName, close: vi.fn() },
      frontendUrl: FRONTEND_URL,
      logger: logger as unknown as ServiceLogger,
    });
    return { deps, nats, sendEmail, send, getRescue, getFirstName, logger };
  };

  const seedApplication = async (
    opts: {
      status?: string;
      rescueId?: string;
      email?: string;
      checkStatus?: string;
      answers?: Record<string, unknown>;
      applicantName?: string;
      userId?: string;
    } = {}
  ) => {
    const applicationId = randomUUID();
    const documents = {
      // What the adopter form saves: question keys, and no name.
      answers: opts.answers ?? { housing_type: 'House' },
      references: [
        { name: REFEREE_NAME, email: opts.email ?? REFEREE_EMAIL, relationship: 'Neighbour' },
      ],
    };
    await db.pool.query(
      `INSERT INTO applications
         (application_id, user_id, pet_id, rescue_id, status, documents, applicant_name)
       VALUES ($1, $2, $3, $4, $5::application_status, $6::jsonb, $7)`,
      [
        applicationId,
        opts.userId ?? randomUUID(),
        randomUUID(),
        opts.rescueId ?? RESCUE_ID,
        opts.status ?? 'submitted',
        JSON.stringify(documents),
        opts.applicantName ?? null,
      ]
    );
    if (opts.checkStatus !== undefined) {
      await db.pool.query(
        `INSERT INTO application_reference_checks (application_id, reference_id, name, email, status)
         VALUES ($1, 'ref-0', $2, $3, $4::reference_check_status)`,
        [applicationId, REFEREE_NAME, opts.email ?? REFEREE_EMAIL, opts.checkStatus]
      );
    }
    return applicationId;
  };

  it('emails the referee the rescue name, the first name only and a response link', async () => {
    const { deps, send, sendEmail } = setup();
    const applicationId = await seedApplication();

    await send(deps, staff, { applicationId, referenceId: 'ref-0' });

    expect(sendEmail).toHaveBeenCalledTimes(1);
    const email = sendEmail.mock.calls[0][0];
    expect(email.toEmail).toBe(REFEREE_EMAIL);
    expect(email.templateId).toBe(REFERENCE_REQUEST_TEMPLATE);
    const data = JSON.parse(email.templateDataJson) as Record<string, unknown>;
    expect(data.rescueName).toBe(RESCUE_NAME);
    expect(data.applicantFirstName).toBe('Alex');
    expect(data.responseUrl).toMatch(
      new RegExp(`^${FRONTEND_URL}/reference-response/[A-Za-z0-9_-]{43}$`)
    );
    expect(email.templateDataJson).not.toContain('Applicant');
    expect(email.idempotencyKey).toMatch(/^reference-request\./);
  });

  it('issues a link the referee can open, and moves the check to contacted', async () => {
    const { deps, send, sendEmail } = setup();
    const applicationId = await seedApplication();

    const res = await send(deps, staff, { applicationId, referenceId: 'ref-0' });

    const token = tokenFromEmail(sendEmail.mock.calls[0][0]);
    await expect(getReferenceRequest(deps, null, { token })).resolves.toMatchObject({
      expiresAt: res.expiresAt,
    });
    expect(res.reference?.status).toBe('contacted');
    expect(res.reference?.contactedBy).toBe(staff.userId);
    expect(res.sendCount).toBe(1);
    expect(res.maxSends).toBe(MAX_REFERENCE_REQUEST_SENDS);
    const { rows } = await db.pool.query<{ status: string; contacted_at: Date | null }>(
      `SELECT status::text, contacted_at FROM application_reference_checks
        WHERE application_id = $1`,
      [applicationId]
    );
    expect(rows[0].status).toBe('contacted');
    expect(rows[0].contacted_at).not.toBeNull();
  });

  it('invalidates the earlier link when the request is resent', async () => {
    const { deps, send, sendEmail } = setup();
    const applicationId = await seedApplication();

    await send(deps, staff, { applicationId, referenceId: 'ref-0' });
    await send(deps, staff, { applicationId, referenceId: 'ref-0' });

    const first = tokenFromEmail(sendEmail.mock.calls[0][0]);
    const second = tokenFromEmail(sendEmail.mock.calls[1][0]);
    expect(first).not.toBe(second);
    await expect(getReferenceRequest(deps, null, { token: first })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(getReferenceRequest(deps, null, { token: second })).resolves.toBeDefined();
  });

  it('invalidates a reminder link along with the first link when the request is resent', async () => {
    const { deps, send, sendEmail } = setup();
    const applicationId = await seedApplication();
    await send(deps, staff, { applicationId, referenceId: 'ref-0' });
    const reminderToken = 'R'.repeat(43);
    await db.pool.query(
      `UPDATE application_reference_requests SET reminder_token_hashes = ARRAY[$1]`,
      [hashReferenceToken(reminderToken)]
    );
    await expect(getReferenceRequest(deps, null, { token: reminderToken })).resolves.toBeDefined();

    await send(deps, staff, { applicationId, referenceId: 'ref-0' });

    await expect(getReferenceRequest(deps, null, { token: reminderToken })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });

  it('caps the sends per referee and refuses the next one', async () => {
    const { deps, send, sendEmail } = setup();
    const applicationId = await seedApplication();

    for (let i = 0; i < MAX_REFERENCE_REQUEST_SENDS; i += 1) {
      await send(deps, staff, { applicationId, referenceId: 'ref-0' });
    }
    await expect(send(deps, staff, { applicationId, referenceId: 'ref-0' })).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
      message: REFERENCE_REQUEST_LIMIT_REACHED,
    });

    expect(sendEmail).toHaveBeenCalledTimes(MAX_REFERENCE_REQUEST_SENDS);
    // The refused send did not invalidate the last good link.
    const last = tokenFromEmail(sendEmail.mock.calls[MAX_REFERENCE_REQUEST_SENDS - 1][0]);
    await expect(getReferenceRequest(deps, null, { token: last })).resolves.toBeDefined();
  });

  it('audits each send with ids and counts only', async () => {
    const { deps, send, nats } = setup();
    const applicationId = await seedApplication();

    await send(deps, staff, { applicationId, referenceId: 'ref-0' });

    const published = nats.publishSpy.mock.calls.filter(
      ([subject]) => subject === 'applications.actionTaken'
    );
    expect(published).toHaveLength(1);
    const envelope = JSON.parse(new TextDecoder().decode(published[0][1] as Uint8Array));
    expect(envelope.payload).toMatchObject({
      aggregateType: 'application_reference_request',
      action: 'send',
      outcome: 'success',
      actorUserId: staff.userId,
      payload: {
        applicationId,
        referenceId: 'ref-0',
        rescueId: RESCUE_ID,
        sendCount: 1,
      },
    });
  });

  it('keeps the raw token and the referee details out of every event and stored row', async () => {
    const { deps, send, sendEmail, nats } = setup();
    const applicationId = await seedApplication();

    await send(deps, staff, { applicationId, referenceId: 'ref-0' });

    const token = tokenFromEmail(sendEmail.mock.calls[0][0]);
    const published = nats.publishSpy.mock.calls
      .map(([, data]) => new TextDecoder().decode(data as Uint8Array))
      .join('\n');
    const outbox = JSON.stringify((await db.pool.query('SELECT * FROM event_outbox')).rows);
    const requests = JSON.stringify(
      (await db.pool.query('SELECT * FROM application_reference_requests')).rows
    );
    for (const text of [published, outbox, requests]) {
      expect(text).not.toContain(token);
    }
    for (const text of [published, outbox]) {
      expect(text).not.toContain(REFEREE_EMAIL);
      expect(text).not.toContain(REFEREE_NAME);
    }
    expect(requests).toContain(hashReferenceToken(token));
  });

  it('rolls back, keeping the earlier link and the cap, when the email cannot be queued', async () => {
    const { deps, send, sendEmail } = setup();
    const applicationId = await seedApplication();
    await send(deps, staff, { applicationId, referenceId: 'ref-0' });
    const first = tokenFromEmail(sendEmail.mock.calls[0][0]);
    sendEmail.mockRejectedValueOnce(new Error(`boom ${REFEREE_EMAIL}`));

    await expect(send(deps, staff, { applicationId, referenceId: 'ref-0' })).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });

    await expect(getReferenceRequest(deps, null, { token: first })).resolves.toBeDefined();
    const { rows } = await db.pool.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM application_reference_requests'
    );
    expect(rows[0].n).toBe(1);
  });

  it('refuses staff without the review permission', async () => {
    const { deps, send, sendEmail } = setup();
    const applicationId = await seedApplication();
    const viewer = testPrincipal({
      userId: randomUUID() as UserId,
      roles: ['rescue_staff'],
      rescueId: RESCUE_ID as RescueId,
      permissions: [],
    });

    await expect(send(deps, viewer, { applicationId, referenceId: 'ref-0' })).rejects.toMatchObject(
      { code: 'PERMISSION_DENIED' }
    );
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("refuses another rescue's staff", async () => {
    const { deps, send, sendEmail } = setup();
    const applicationId = await seedApplication({ rescueId: randomUUID() });

    await expect(send(deps, staff, { applicationId, referenceId: 'ref-0' })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it.each(['withdrawn', 'rejected'])('refuses a %s application', async status => {
    const { deps, send, sendEmail } = setup();
    const applicationId = await seedApplication({ status });

    await expect(send(deps, staff, { applicationId, referenceId: 'ref-0' })).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
      message: REFERENCE_REQUEST_APPLICATION_CLOSED,
    });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('refuses a draft application', async () => {
    const { deps, send } = setup();
    const applicationId = await seedApplication({ status: 'draft' });

    await expect(send(deps, staff, { applicationId, referenceId: 'ref-0' })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it.each(['completed', 'failed'])('refuses a check already %s', async checkStatus => {
    const { deps, send, sendEmail } = setup();
    const applicationId = await seedApplication({ checkStatus });

    await expect(send(deps, staff, { applicationId, referenceId: 'ref-0' })).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
      message: REFERENCE_REQUEST_CHECK_FINISHED,
    });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('refuses a referee with no email address', async () => {
    const { deps, send, sendEmail } = setup();
    const applicationId = await seedApplication({ email: '' });

    await expect(send(deps, staff, { applicationId, referenceId: 'ref-0' })).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
      message: REFERENCE_REQUEST_NO_EMAIL,
    });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('reports an unknown application as not found', async () => {
    const { deps, send } = setup();

    await expect(
      send(deps, staff, { applicationId: randomUUID(), referenceId: 'ref-0' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('reports a reference id that names no referee as not found, without seeding a row', async () => {
    const { deps, send, sendEmail } = setup();
    const applicationId = await seedApplication();

    for (const referenceId of ['ref-7', 'garbage']) {
      await expect(send(deps, staff, { applicationId, referenceId })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    }

    expect(sendEmail).not.toHaveBeenCalled();
    const { rows } = await db.pool.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM application_reference_checks'
    );
    expect(rows[0].n).toBe(0);
  });

  it('rejects an application id that is not a uuid as invalid, not a server error', async () => {
    const { deps, send } = setup();

    await expect(
      send(deps, staff, { applicationId: 'not-a-uuid', referenceId: 'ref-0' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  const firstNameIn = (req: SendEmailRequest): string =>
    (JSON.parse(req.templateDataJson) as { applicantFirstName: string }).applicantFirstName;

  it("takes the first name from the adopter's account, which the form does not ask for", async () => {
    const { deps, send, sendEmail, getFirstName } = setup();
    const userId = randomUUID();
    const applicationId = await seedApplication({ userId });
    getFirstName.mockResolvedValueOnce('Priya');

    await send(deps, staff, { applicationId, referenceId: 'ref-0' });

    expect(getFirstName).toHaveBeenCalledWith(userId, expect.anything());
    expect(firstNameIn(sendEmail.mock.calls[0][0])).toBe('Priya');
  });

  it('puts only the first word of the first name in the email', async () => {
    const { deps, send, sendEmail, getFirstName } = setup();
    const applicationId = await seedApplication();
    getFirstName.mockResolvedValueOnce('  Mary Jane Watson ');

    await send(deps, staff, { applicationId, referenceId: 'ref-0' });

    expect(firstNameIn(sendEmail.mock.calls[0][0])).toBe('Mary');
  });

  it('uses the first name saved with the application when the account has none', async () => {
    const { deps, send, sendEmail, getFirstName } = setup();
    const applicationId = await seedApplication({
      answers: { personalInfo: { firstName: 'Sam', lastName: 'Applicant' } },
    });
    getFirstName.mockResolvedValueOnce('');

    await send(deps, staff, { applicationId, referenceId: 'ref-0' });

    expect(firstNameIn(sendEmail.mock.calls[0][0])).toBe('Sam');
    expect(sendEmail.mock.calls[0][0].templateDataJson).not.toContain('Applicant');
  });

  it('never puts a surname in the email when no first name is on file', async () => {
    const { deps, send, sendEmail, getFirstName } = setup();
    // The search copy of an account with a surname only holds just that surname.
    const applicationId = await seedApplication({ applicantName: 'Watson' });
    getFirstName.mockResolvedValueOnce('');

    await send(deps, staff, { applicationId, referenceId: 'ref-0' });

    expect(firstNameIn(sendEmail.mock.calls[0][0])).toBe('The applicant');
    expect(sendEmail.mock.calls[0][0].templateDataJson).not.toContain('Watson');
  });

  it('sends nothing and uses no send when the first name cannot be read', async () => {
    const { deps, send, sendEmail, getFirstName, logger } = setup();
    const applicationId = await seedApplication();
    getFirstName.mockRejectedValueOnce(
      Object.assign(new Error('14 UNAVAILABLE: Priya Watson'), { code: 14 })
    );

    await expect(send(deps, staff, { applicationId, referenceId: 'ref-0' })).rejects.toMatchObject({
      code: 'UNAVAILABLE',
      message: 'could not read the applicant',
    });

    expect(sendEmail).not.toHaveBeenCalled();
    expect(logger.error.mock.calls).toEqual([[expect.any(String), { grpcStatus: 14 }]]);
    const { rows } = await db.pool.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM application_reference_requests'
    );
    expect(rows[0].n).toBe(0);
  });

  it('maps a failed rescue lookup to unavailable without leaking the error', async () => {
    const { deps, send, getRescue, sendEmail, logger } = setup();
    const applicationId = await seedApplication();
    getRescue.mockRejectedValueOnce(
      Object.assign(new Error('14 UNAVAILABLE: connect ECONNREFUSED 10.0.0.7:6004'), { code: 14 })
    );

    const err = await send(deps, staff, { applicationId, referenceId: 'ref-0' }).catch(
      (e: unknown) => e
    );

    expect(err).toMatchObject({ code: 'UNAVAILABLE', message: 'could not read the rescue' });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(expect.any(String), { grpcStatus: 14 });
  });

  it('logs a fixed message and the status code only when the email cannot be queued', async () => {
    const { deps, send, sendEmail, logger } = setup();
    const applicationId = await seedApplication();
    sendEmail.mockRejectedValueOnce(
      Object.assign(new Error(`3 INVALID_ARGUMENT: ${REFEREE_EMAIL}`), { code: 3 })
    );

    await expect(send(deps, staff, { applicationId, referenceId: 'ref-0' })).rejects.toMatchObject({
      code: 'UNAVAILABLE',
    });

    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain(REFEREE_EMAIL);
    expect(logger.error.mock.calls[0][1]).toEqual({ grpcStatus: 3 });
  });

  it('refuses a send when the application is withdrawn after staff were checked', async () => {
    const { deps, send, getRescue, sendEmail } = setup();
    const applicationId = await seedApplication();
    // The rescue lookup runs between the first read and the transaction.
    getRescue.mockImplementationOnce(async () => {
      await db.pool.query(
        `UPDATE applications SET status = 'withdrawn' WHERE application_id = $1`,
        [applicationId]
      );
      return { rescue: { name: RESCUE_NAME } };
    });

    await expect(send(deps, staff, { applicationId, referenceId: 'ref-0' })).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
      message: REFERENCE_REQUEST_APPLICATION_CLOSED,
    });
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
