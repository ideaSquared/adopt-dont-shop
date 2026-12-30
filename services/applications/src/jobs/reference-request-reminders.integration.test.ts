// Real-Postgres coverage for the reference request reminder and expiry jobs (#1938): who is
// reminded and when, that a re-run never double-reminds, that answered / expired / closed-
// application requests are left alone, that expiry marks once and notifies staff, and that the
// raw token and the referee's details reach nothing but the reminder email.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createTestDatabase, makeNatsDouble, type TestDatabase } from '@adopt-dont-shop/test-utils';
import type { SendEmailRequest } from '@adopt-dont-shop/proto';

import type { HandlerDeps } from '../grpc/adapter.js';
import type { AuthClient } from '../grpc/auth-client.js';
import type { NotificationsClient } from '../grpc/notifications-client.js';
import { generateReferenceToken, hashReferenceToken } from '../grpc/reference-request-tokens.js';
import {
  getReferenceRequest,
  submitReferenceResponse,
} from '../grpc/reference-response-handlers.js';
import type { RescueClient } from '../grpc/rescue-client.js';
import type { ServiceLogger } from '../logger.js';
import {
  expireReferenceRequests,
  REFERENCE_REMINDER_AFTER_DAYS,
  REFERENCE_REMINDER_TEMPLATE,
  sendReferenceRequestReminders,
} from './reference-request-reminders.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

const DB_OPTIONS = {
  schemaPrefix: 'applications',
  migrationsDir: MIGRATIONS_DIR,
  registerTsxLoader: true,
} as const;

const DAY = 24 * 60 * 60 * 1000;
const RESCUE_ID = randomUUID();
const RESCUE_NAME = 'Happy Tails Rescue';
const REFEREE_EMAIL = 'pat.referee@example.com';
const REFEREE_NAME = 'Pat Referee';
const FRONTEND_URL = 'https://adopt.example.org';
const OPTIONS = { batchSize: 50 } as const;

const tokenFromEmail = (req: SendEmailRequest): string => {
  const url = (JSON.parse(req.templateDataJson) as { responseUrl: string }).responseUrl;
  return url.slice(url.lastIndexOf('/') + 1);
};

describe.skipIf(!process.env.DATABASE_URL)('reference request reminders (real Postgres)', () => {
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
    const reminderDeps = {
      rescueClient: { getRescue } as unknown as RescueClient,
      notificationsClient: { sendEmail, close: vi.fn() },
      authClient: { getFirstName, close: vi.fn() },
      frontendUrl: FRONTEND_URL,
      logger: logger as unknown as ServiceLogger,
    };
    return { deps, nats, reminderDeps, sendEmail, getRescue, getFirstName, logger };
  };

  type Setup = ReturnType<typeof setup>;
  const subjectsOf = (nats: Setup['nats']): string[] => nats.published.map(call => call.subject);
  const decoded = (nats: Setup['nats'], subject: string): unknown[] =>
    nats.published
      .filter(call => call.subject === subject)
      .map(call => JSON.parse(new TextDecoder().decode(call.data)));

  const seedRequest = async (
    opts: {
      sentDaysAgo?: number;
      ttlDays?: number;
      appStatus?: string;
      checkStatus?: string;
      answered?: boolean;
      superseded?: boolean;
      reminded?: boolean;
      expired?: boolean;
      email?: string;
      deleted?: boolean;
    } = {}
  ) => {
    const applicationId = randomUUID();
    const requestId = randomUUID();
    const token = generateReferenceToken();
    await db.pool.query(
      `INSERT INTO applications
         (application_id, user_id, pet_id, rescue_id, status, documents, applicant_name, deleted_at)
       VALUES ($1, $2, $3, $4, $5::application_status, $6::jsonb, 'Alex Applicant', $7)`,
      [
        applicationId,
        randomUUID(),
        randomUUID(),
        RESCUE_ID,
        opts.appStatus ?? 'submitted',
        JSON.stringify({ answers: { housing_type: 'House' } }),
        opts.deleted === true ? new Date() : null,
      ]
    );
    await db.pool.query(
      `INSERT INTO application_reference_checks (application_id, reference_id, name, email, status)
       VALUES ($1, 'ref-0', $2, $3, $4::reference_check_status)`,
      [applicationId, REFEREE_NAME, opts.email ?? REFEREE_EMAIL, opts.checkStatus ?? 'contacted']
    );
    const sentAt = new Date(Date.now() - (opts.sentDaysAgo ?? 0) * DAY);
    const expiresAt = new Date(sentAt.getTime() + (opts.ttlDays ?? 14) * DAY);
    await db.pool.query(
      `INSERT INTO application_reference_requests
         (request_id, application_id, reference_id, token_hash, sent_at, expires_at,
          responded_at, response, reminder_sent_at, expired_at)
       VALUES ($1, $2, 'ref-0', $3, $4, $5, $6, $7::jsonb, $8, $9)`,
      [
        requestId,
        applicationId,
        opts.superseded === true ? null : hashReferenceToken(token),
        sentAt,
        expiresAt,
        opts.answered === true ? new Date() : null,
        opts.answered === true ? JSON.stringify({ relationship: 'Friend' }) : null,
        opts.reminded === true ? new Date() : null,
        opts.expired === true ? new Date() : null,
      ]
    );
    return { applicationId, requestId, token };
  };

  const stamps = async (requestId: string) => {
    const { rows } = await db.pool.query<{
      reminder_sent_at: Date | null;
      expired_at: Date | null;
      token_hash: string | null;
    }>(
      `SELECT reminder_sent_at, expired_at, token_hash
         FROM application_reference_requests WHERE request_id = $1`,
      [requestId]
    );
    return rows[0];
  };

  describe('sendReferenceRequestReminders', () => {
    it('emails the referee a second working link once the reminder age has passed, and stamps it', async () => {
      const { deps, reminderDeps, sendEmail } = setup();
      const { requestId, token } = await seedRequest({
        sentDaysAgo: REFERENCE_REMINDER_AFTER_DAYS,
      });

      const result = await sendReferenceRequestReminders(deps, reminderDeps, OPTIONS);

      expect(result).toEqual({ remindedCount: 1, failedCount: 0 });
      expect(sendEmail).toHaveBeenCalledTimes(1);
      const [req] = sendEmail.mock.calls[0];
      expect(req.toEmail).toBe(REFEREE_EMAIL);
      expect(req.templateId).toBe(REFERENCE_REMINDER_TEMPLATE);
      expect(req.idempotencyKey).toMatch(new RegExp(`^reference-reminder\\.${requestId}\\.`));
      const data = JSON.parse(req.templateDataJson) as Record<string, unknown>;
      expect(data.rescueName).toBe(RESCUE_NAME);
      expect(data.applicantFirstName).toBe('Alex');
      expect(data.expiryIn).toBe('7 days');
      // Both links work and share the original expiry: the first email's link is not replaced.
      const fresh = tokenFromEmail(req);
      expect(fresh).not.toBe(token);
      const original = await getReferenceRequest(deps, undefined, { token });
      const reminder = await getReferenceRequest(deps, undefined, { token: fresh });
      expect(reminder.expiresAt).toBe(original.expiresAt);
      const row = await stamps(requestId);
      expect(row.token_hash).toBe(hashReferenceToken(token));
      expect(row.reminder_sent_at).not.toBeNull();
    });

    it('retries next run, with no email and no attempt used, when the first name cannot be read', async () => {
      const { deps, reminderDeps, sendEmail, getFirstName } = setup();
      const { requestId } = await seedRequest({ sentDaysAgo: 8 });
      getFirstName.mockRejectedValueOnce(Object.assign(new Error('Alex'), { code: 14 }));

      const first = await sendReferenceRequestReminders(deps, reminderDeps, OPTIONS);

      expect(first).toEqual({ remindedCount: 0, failedCount: 1 });
      expect(sendEmail).not.toHaveBeenCalled();
      const { rows } = await db.pool.query<{ reminder_token_hashes: string[] | null }>(
        'SELECT reminder_token_hashes FROM application_reference_requests WHERE request_id = $1',
        [requestId]
      );
      expect(rows[0].reminder_token_hashes).toBeNull();

      const second = await sendReferenceRequestReminders(deps, reminderDeps, OPTIONS);
      expect(second.remindedCount).toBe(1);
    });

    it('answers the one request through the reminder link, and the first link then reads as used', async () => {
      const { deps, reminderDeps, sendEmail } = setup();
      const { token } = await seedRequest({ sentDaysAgo: 8 });
      await sendReferenceRequestReminders(deps, reminderDeps, OPTIONS);
      const fresh = tokenFromEmail(sendEmail.mock.calls[0][0]);

      await submitReferenceResponse(deps, undefined, {
        token: fresh,
        knownForMonths: 12,
        relationship: 'Friend',
        suitabilityRating: 5,
        concerns: '',
        consentToContact: false,
      });

      await expect(getReferenceRequest(deps, undefined, { token })).rejects.toMatchObject({
        code: 'ALREADY_EXISTS',
      });
    });

    it('words a one-day link as 1 day', async () => {
      const { deps, reminderDeps, sendEmail } = setup();
      await seedRequest({ sentDaysAgo: 7, ttlDays: 8.2 });

      await sendReferenceRequestReminders(deps, reminderDeps, OPTIONS);

      const data = JSON.parse(sendEmail.mock.calls[0][0].templateDataJson) as { expiryIn: string };
      expect(data.expiryIn).toBe('1 day');
    });

    it('does not remind when less than the minimum life remains on the link', async () => {
      const { deps, reminderDeps, sendEmail } = setup();
      await seedRequest({ sentDaysAgo: 7, ttlDays: 7.5 });

      const result = await sendReferenceRequestReminders(deps, reminderDeps, OPTIONS);

      expect(result.remindedCount).toBe(0);
      expect(sendEmail).not.toHaveBeenCalled();
    });

    it('does not remind before the reminder age', async () => {
      const { deps, reminderDeps, sendEmail } = setup();
      await seedRequest({ sentDaysAgo: REFERENCE_REMINDER_AFTER_DAYS - 1 });

      const result = await sendReferenceRequestReminders(deps, reminderDeps, OPTIONS);

      expect(result.remindedCount).toBe(0);
      expect(sendEmail).not.toHaveBeenCalled();
    });

    it('never double-reminds: a second run, or two at once, sends one email', async () => {
      const { deps, reminderDeps, sendEmail } = setup();
      await seedRequest({ sentDaysAgo: 8 });

      await Promise.all([
        sendReferenceRequestReminders(deps, reminderDeps, OPTIONS),
        sendReferenceRequestReminders(deps, reminderDeps, OPTIONS),
      ]);
      await sendReferenceRequestReminders(deps, reminderDeps, OPTIONS);

      expect(sendEmail).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['answered', { answered: true }],
      ['already reminded', { reminded: true }],
      ['superseded by a newer link', { superseded: true }],
      ['expired', { sentDaysAgo: 20 }],
      ['on a withdrawn application', { appStatus: 'withdrawn' }],
      ['on a rejected application', { appStatus: 'rejected' }],
      ['on a draft application', { appStatus: 'draft' }],
      ['on a deleted application', { deleted: true }],
      ['for a finished check', { checkStatus: 'completed' }],
      ['for a referee with no email', { email: '' }],
    ] as const)('leaves a request alone that is %s', async (_label, opts) => {
      const { deps, reminderDeps, sendEmail } = setup();
      await seedRequest({ sentDaysAgo: 8, ...opts });

      const result = await sendReferenceRequestReminders(deps, reminderDeps, OPTIONS);

      expect(result.remindedCount).toBe(0);
      expect(sendEmail).not.toHaveBeenCalled();
    });

    it('reminds a request on an approved application, like the send rule allows', async () => {
      const { deps, reminderDeps, sendEmail } = setup();
      await seedRequest({ sentDaysAgo: 8, appStatus: 'approved' });

      const result = await sendReferenceRequestReminders(deps, reminderDeps, OPTIONS);

      expect(result.remindedCount).toBe(1);
      expect(sendEmail).toHaveBeenCalledTimes(1);
    });

    it('rolls back when the email cannot be queued, so the next run retries it', async () => {
      const { deps, reminderDeps, sendEmail } = setup();
      const { requestId, token } = await seedRequest({ sentDaysAgo: 8 });
      sendEmail.mockRejectedValueOnce(Object.assign(new Error(REFEREE_EMAIL), { code: 14 }));

      const first = await sendReferenceRequestReminders(deps, reminderDeps, OPTIONS);

      expect(first).toEqual({ remindedCount: 0, failedCount: 1 });
      const row = await stamps(requestId);
      expect(row.reminder_sent_at).toBeNull();
      expect(row.token_hash).toBe(hashReferenceToken(token));

      const second = await sendReferenceRequestReminders(deps, reminderDeps, OPTIONS);
      expect(second.remindedCount).toBe(1);
    });

    it('leaves every delivered link working when a queued email is lost to a failed ack', async () => {
      const { deps, reminderDeps, sendEmail } = setup();
      const { token } = await seedRequest({ sentDaysAgo: 8 });
      // Like service.notifications: the first payload queued under an idempotency key wins, and a
      // repeat of the key returns it without queueing the new one.
      const queued = new Map<string, SendEmailRequest>();
      sendEmail.mockImplementation(async req => {
        const existing = queued.get(req.idempotencyKey ?? '');
        if (existing === undefined) {
          queued.set(req.idempotencyKey ?? '', req);
        }
        return { emailId: randomUUID(), alreadyQueued: existing !== undefined };
      });
      // The email is queued, then the ack is lost: the caller sees a failure.
      sendEmail.mockImplementationOnce(async req => {
        queued.set(req.idempotencyKey ?? '', req);
        throw Object.assign(new Error('lost ack'), { code: 4 });
      });

      const first = await sendReferenceRequestReminders(deps, reminderDeps, OPTIONS);
      const second = await sendReferenceRequestReminders(deps, reminderDeps, OPTIONS);
      const third = await sendReferenceRequestReminders(deps, reminderDeps, OPTIONS);

      expect(first.failedCount).toBe(1);
      expect(second.remindedCount).toBe(1);
      expect(third.remindedCount).toBe(0);
      const delivered = [...queued.values()].map(tokenFromEmail);
      expect(delivered.length).toBeGreaterThan(0);
      for (const link of [token, ...delivered]) {
        await expect(getReferenceRequest(deps, undefined, { token: link })).resolves.toBeDefined();
      }
    });

    it('publishes one audit event per reminder, in the same commit, and none for a rollback', async () => {
      const { deps, nats, reminderDeps, sendEmail } = setup();
      await seedRequest({ sentDaysAgo: 8 });
      await seedRequest({ sentDaysAgo: 9 });
      sendEmail.mockRejectedValueOnce(new Error('down'));

      await sendReferenceRequestReminders(deps, reminderDeps, OPTIONS);

      expect(subjectsOf(nats)).toEqual(['applications.actionTaken']);
      expect(decoded(nats, 'applications.actionTaken')[0]).toMatchObject({
        payload: { aggregateType: 'application_reference_request', action: 'remind' },
      });
    });

    it('keeps the token, the referee and the address out of logs, events and the outbox', async () => {
      const { deps, nats, reminderDeps, sendEmail, logger } = setup();
      const { requestId } = await seedRequest({ sentDaysAgo: 8 });
      await seedRequest({ sentDaysAgo: 8 });
      sendEmail.mockRejectedValueOnce(Object.assign(new Error(REFEREE_EMAIL), { code: 14 }));

      await sendReferenceRequestReminders(deps, reminderDeps, OPTIONS);
      await sendReferenceRequestReminders(deps, reminderDeps, OPTIONS);

      const tokens = sendEmail.mock.calls.map(([req]) => tokenFromEmail(req));
      expect(tokens.length).toBeGreaterThan(0);
      const { rows } = await db.pool.query<{ payload: unknown }>(
        `SELECT payload FROM event_outbox`
      );
      const leaked = JSON.stringify([
        rows,
        nats.published.map(call => new TextDecoder().decode(call.data)),
        logger.info.mock.calls,
        logger.error.mock.calls,
      ]);
      expect(leaked).toContain(requestId);
      for (const secret of [...tokens, REFEREE_EMAIL, REFEREE_NAME, 'pat.referee']) {
        expect(leaked).not.toContain(secret);
      }
    });

    it('asks for the rescue name once per rescue in a run', async () => {
      const { deps, reminderDeps, getRescue } = setup();
      await seedRequest({ sentDaysAgo: 8 });
      await seedRequest({ sentDaysAgo: 9 });

      await sendReferenceRequestReminders(deps, reminderDeps, OPTIONS);

      expect(getRescue).toHaveBeenCalledTimes(1);
    });
  });

  describe('expireReferenceRequests', () => {
    it('marks an unanswered request expired once and publishes the staff event and audit event', async () => {
      const { deps, nats } = setup();
      const { requestId, applicationId } = await seedRequest({ sentDaysAgo: 15 });

      const first = await expireReferenceRequests(deps, OPTIONS);
      const second = await expireReferenceRequests(deps, OPTIONS);

      expect(first).toEqual({ expiredCount: 1, notifiedCount: 1 });
      expect(second).toEqual({ expiredCount: 0, notifiedCount: 0 });
      expect((await stamps(requestId)).expired_at).not.toBeNull();
      expect(subjectsOf(nats).sort()).toEqual([
        'applications.actionTaken',
        'applications.referenceRequestExpired',
      ]);
      expect(decoded(nats, 'applications.referenceRequestExpired')).toEqual([
        expect.objectContaining({
          payload: { requestId, applicationId, rescueId: RESCUE_ID, referenceId: 'ref-0' },
        }),
      ]);
    });

    it.each([
      ['not yet expired', { sentDaysAgo: 13 }],
      ['answered', { answered: true, sentDaysAgo: 15 }],
      ['superseded by a newer link', { superseded: true, sentDaysAgo: 15 }],
      ['already marked', { expired: true, sentDaysAgo: 15 }],
    ] as const)('leaves a request alone that is %s', async (_label, opts) => {
      const { deps, nats } = setup();
      await seedRequest(opts);

      const result = await expireReferenceRequests(deps, OPTIONS);

      expect(result.expiredCount).toBe(0);
      expect(subjectsOf(nats)).toEqual([]);
    });

    it.each([
      ['withdrawn', { appStatus: 'withdrawn' }],
      ['rejected', { appStatus: 'rejected' }],
      ['deleted', { deleted: true }],
      ['finished check', { checkStatus: 'completed' }],
    ] as const)(
      'marks but does not notify staff when the application or check is %s',
      async (_label, opts) => {
        const { deps, nats } = setup();
        const { requestId } = await seedRequest({ sentDaysAgo: 15, ...opts });

        const result = await expireReferenceRequests(deps, OPTIONS);

        expect(result).toEqual({ expiredCount: 1, notifiedCount: 0 });
        expect((await stamps(requestId)).expired_at).not.toBeNull();
        expect(subjectsOf(nats)).toEqual(['applications.actionTaken']);
      }
    );

    it('does not remind a request on the tick that expires it', async () => {
      const { deps, reminderDeps, sendEmail } = setup();
      await seedRequest({ sentDaysAgo: 15 });

      await expireReferenceRequests(deps, OPTIONS);
      await sendReferenceRequestReminders(deps, reminderDeps, OPTIONS);

      expect(sendEmail).not.toHaveBeenCalled();
    });
  });
});
