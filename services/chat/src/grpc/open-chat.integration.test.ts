// Real-Postgres coverage for OpenChat with a named other user.
//
// handlers.test.ts runs makeOpenChat against a mock pool, which accepts any
// SQL. The existing-chat lookup compares uuid participant ids and lower-cases
// the same parameters for the text pair key; only a real database shows that
// Postgres accepts both uses of one parameter.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see
// docs/testing.md for how to run these locally and in CI.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Permission, RescueId, UserId } from '@adopt-dont-shop/lib.types';
import { ApplicationsV1, RescueV1 } from '@adopt-dont-shop/proto';
import {
  createTestDatabase,
  makeNatsDouble,
  testPrincipal,
  type TestDatabase,
} from '@adopt-dont-shop/test-utils';

import type { ApplicationsClient } from './applications-client.js';
import { makeOpenChat, type HandlerDeps } from './handlers.js';
import type { RescueClient } from './rescue-client.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

// randomUUID() returns a plain string; UserId and RescueId are branded strings
// with no runtime representation, so a cast is the only way to construct one.
const RESCUE_ID = randomUUID() as RescueId;
const ADOPTER_ID = randomUUID() as UserId;
const STAFF_ID = randomUUID() as UserId;

const adopter = testPrincipal({
  userId: ADOPTER_ID,
  roles: ['adopter'],
  permissions: ['chats.create' as Permission],
});
const staff = testPrincipal({
  userId: STAFF_ID,
  roles: ['rescue_staff'],
  permissions: ['chats.create' as Permission],
  rescueId: RESCUE_ID,
});

const applicationsClient: ApplicationsClient = {
  getApplication: vi.fn(async ({ applicationId }: { applicationId: string }) => ({
    application: ApplicationsV1.Application.fromPartial({
      applicationId,
      adopterId: ADOPTER_ID,
      rescueId: RESCUE_ID,
    }),
    timeline: [],
  })),
  close: vi.fn(),
};
const rescueClient: RescueClient = {
  listStaffMembers: vi.fn(async () => ({
    staffMembers: [RescueV1.StaffMember.fromPartial({ userId: STAFF_ID, rescueId: RESCUE_ID })],
  })),
  close: vi.fn(),
};
const openChat = makeOpenChat(applicationsClient, rescueClient);

describe.skipIf(!process.env.DATABASE_URL)('openChat with another user (real Postgres)', () => {
  let db: TestDatabase;
  let deps: HandlerDeps;
  beforeAll(async () => {
    db = await createTestDatabase({
      schemaPrefix: 'chat',
      migrationsDir: MIGRATIONS_DIR,
      registerTsxLoader: true,
    });
    deps = { pool: db.pool, nats: makeNatsDouble().connection };
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
  });
  beforeEach(async () => {
    await db.pool.query('TRUNCATE chats, chat_participants CASCADE');
  });

  it('opens a chat between rescue staff and the adopter, and returns it on a repeat open', async () => {
    const applicationId = randomUUID();
    const req = { applicationId, otherUserId: ADOPTER_ID, rescueId: '' };

    const first = await openChat(deps, staff, req);
    const repeat = await openChat(deps, staff, req);

    expect(first.created).toBe(true);
    expect(repeat.created).toBe(false);
    expect(repeat.chat?.chatId).toBe(first.chat?.chatId);
  });

  it("joins staff to the adopter's rescue-inbox chat instead of starting a second one", async () => {
    const applicationId = randomUUID();
    const inbox = await openChat(deps, adopter, { applicationId, otherUserId: '', rescueId: '' });

    const staffOpen = await openChat(deps, staff, {
      applicationId,
      otherUserId: ADOPTER_ID,
      rescueId: '',
    });

    expect(staffOpen.created).toBe(false);
    expect(staffOpen.chat?.chatId).toBe(inbox.chat?.chatId);
  });
});
