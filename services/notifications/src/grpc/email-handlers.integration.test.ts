// Real-Postgres coverage for SendEmail called by another service's system principal (#1937).
// service.applications sends as 'svc.applications', which is not a uuid: email_queue.created_by
// is, so the send must store NULL there instead of failing.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Principal } from '@adopt-dont-shop/authz';
import type { UserId } from '@adopt-dont-shop/lib.types';
import { NotificationsV1 } from '@adopt-dont-shop/proto';
import { createTestDatabase, makeNatsDouble, type TestDatabase } from '@adopt-dont-shop/test-utils';

import { sendEmail } from './email-handlers.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

// The principal service.applications uses for calls it originates (its system-principal.ts).
const APPLICATIONS_SYSTEM_PRINCIPAL: Principal = {
  userId: 'svc.applications' as UserId,
  roles: ['super_admin'],
  permissions: [],
};

describe.skipIf(!process.env.DATABASE_URL)(
  'sendEmail as a service principal (real Postgres)',
  () => {
    let db: TestDatabase;
    beforeAll(async () => {
      db = await createTestDatabase({
        schemaPrefix: 'notifications',
        migrationsDir: MIGRATIONS_DIR,
        registerTsxLoader: true,
      });
    }, 120_000);
    afterAll(async () => {
      await db.drop();
    });

    it('queues the reference request email the way service.applications asks for it', async () => {
      const deps = {
        pool: db.pool,
        nats: makeNatsDouble().connection,
        frontendUrl: 'http://localhost:3000',
      };

      const res = await sendEmail(deps, APPLICATIONS_SYSTEM_PRINCIPAL, {
        toEmail: 'pat.referee@example.com',
        ccEmails: [],
        bccEmails: [],
        metadataJson: '',
        tags: ['reference_request'],
        templateId: 'reference_request',
        templateDataJson: JSON.stringify({
          rescueName: 'Happy Tails Rescue',
          applicantFirstName: 'Alex',
          responseUrl: 'https://adopt.example.org/reference-response/abc',
          expiryDays: 14,
        }),
        type: NotificationsV1.EmailType.EMAIL_TYPE_TRANSACTIONAL,
        priority: NotificationsV1.EmailPriority.EMAIL_PRIORITY_NORMAL,
        idempotencyKey: 'reference-request.00000000-0000-4000-8000-000000000000',
      });

      const { rows } = await db.pool.query<{
        to_email: string;
        created_by: string | null;
        html_content: string;
      }>('SELECT to_email, created_by, html_content FROM email_queue WHERE email_id = $1', [
        res.emailId,
      ]);
      expect(rows).toHaveLength(1);
      expect(rows[0].to_email).toBe('pat.referee@example.com');
      expect(rows[0].created_by).toBeNull();
      expect(rows[0].html_content).toContain('https://adopt.example.org/reference-response/abc');
    });
  }
);
