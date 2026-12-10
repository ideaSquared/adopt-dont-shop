import type { NatsConnection } from 'nats';
import type { Pool, PoolClient } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Principal } from '@adopt-dont-shop/authz';
import type { Permission, RescueId, UserId } from '@adopt-dont-shop/lib.types';
import {
  ApplicationsV1,
  ChatV1,
  RescueV1,
  type ListChatsRequest,
  type ListMessagesRequest,
  type MarkReadRequest,
  type OpenChatRequest,
  type ReactRequest,
  type SendMessageRequest,
} from '@adopt-dont-shop/proto';

import type { ApplicationsClient } from './applications-client.js';
import type { RescueClient } from './rescue-client.js';
import {
  HandlerError,
  adminListChats,
  listChats,
  listMessages,
  makeOpenChat,
  markRead,
  react,
  deleteChat,
  deleteMessage,
  getChat,
  getChatStats,
  getChatUnreadCount,
  searchChats,
  searchMessages,
  sendMessage,
  updateChatStatus,
} from './handlers.js';

// --- Principal fixtures ---------------------------------------------

const ADOPTER_PRINCIPAL: Principal = {
  userId: 'usr-adopter' as UserId,
  roles: ['adopter'],
  permissions: [
    'chats.create' as Permission,
    'chats.read' as Permission,
    'messages.create' as Permission,
  ],
};

const UNPRIVILEGED_PRINCIPAL: Principal = {
  userId: 'usr-noperm' as UserId,
  roles: ['adopter'],
  permissions: [],
};

const OTHER_RESCUE_STAFF_PRINCIPAL: Principal = {
  userId: 'usr-other-staff' as UserId,
  roles: ['rescue_staff'],
  permissions: ['chats.read' as Permission, 'chats.create' as Permission],
  rescueId: 'rsc-other' as RescueId,
};

// Staff of the rescue the chatRowFixture below belongs to (null-UUID).
const RESCUE_STAFF_PRINCIPAL: Principal = {
  userId: 'usr-staff' as UserId,
  roles: ['rescue_staff'],
  permissions: [
    'chats.read' as Permission,
    'chats.create' as Permission,
    'chats.update' as Permission,
  ],
  rescueId: '00000000-0000-0000-0000-000000000000' as RescueId,
};

// Same role name and rescue, but its granular permissions were revoked
// (a custom-permission rescue_staff): holds chats.read only.
const RESTRICTED_RESCUE_STAFF_PRINCIPAL: Principal = {
  userId: 'usr-restricted-staff' as UserId,
  roles: ['rescue_staff'],
  permissions: ['chats.read' as Permission, 'chats.create' as Permission],
  rescueId: '00000000-0000-0000-0000-000000000000' as RescueId,
};

// A role that is not rescue_staff (support_agent held no chat privilege by name) granted chats.update.
const CUSTOM_ROLE_PRINCIPAL: Principal = {
  userId: 'usr-custom' as UserId,
  roles: ['support_agent'],
  permissions: ['chats.read' as Permission, 'chats.update' as Permission],
  rescueId: '00000000-0000-0000-0000-000000000000' as RescueId,
};

// Holds chats.update but for a different rescue than the chat fixture.
const OTHER_RESCUE_UPDATER_PRINCIPAL: Principal = {
  userId: 'usr-other-updater' as UserId,
  roles: ['rescue_staff'],
  permissions: ['chats.read' as Permission, 'chats.update' as Permission],
  rescueId: 'rsc-other' as RescueId,
};

const MODERATOR_PRINCIPAL: Principal = {
  userId: 'usr-moderator' as UserId,
  roles: ['moderator'],
  permissions: ['chats.read' as Permission, 'chat.moderate:any' as Permission],
};

// A moderator-named role whose chat.moderate:any grant was removed.
const STRIPPED_MODERATOR_PRINCIPAL: Principal = {
  userId: 'usr-stripped-mod' as UserId,
  roles: ['moderator'],
  permissions: ['chats.read' as Permission],
};

const SUPER_ADMIN_PRINCIPAL: Principal = {
  userId: 'usr-super' as UserId,
  roles: ['super_admin'],
  permissions: [],
};

// A non-moderator/admin role granted platform-wide chat oversight via permission.
const CUSTOM_PLATFORM_PRINCIPAL: Principal = {
  userId: 'usr-custom-platform' as UserId,
  roles: ['support_agent'],
  permissions: ['chats.read' as Permission, 'chat.moderate:any' as Permission],
};

// --- Row fixtures ----------------------------------------------------

const chatRowFixture = (overrides: Record<string, unknown> = {}) => ({
  chat_id: 'chat-1',
  application_id: 'app-1',
  rescue_id: '00000000-0000-0000-0000-000000000000',
  pet_id: null,
  status: 'active' as const,
  created_at: new Date('2026-06-01T00:00:00Z'),
  updated_at: new Date('2026-06-01T00:00:00Z'),
  ...overrides,
});

const messageRowFixture = (overrides: Record<string, unknown> = {}) => ({
  message_id: 'msg-1',
  chat_id: 'chat-1',
  sender_id: 'usr-adopter',
  content: 'Hello world',
  attachments: [],
  edited_at: null,
  deleted_at: null,
  created_at: new Date('2026-06-01T00:01:00Z'),
  ...overrides,
});

// --- Mock factory ---------------------------------------------------

function makeMocks() {
  const clientScript: Array<{ rows: unknown[] }> = [];
  const client = {
    query: vi.fn(async (sql: string, _params?: unknown[]) => {
      const op = sql.trim().split(/\s+/)[0].toUpperCase();
      if (op === 'BEGIN' || op === 'COMMIT' || op === 'ROLLBACK') {
        return { rows: [] };
      }
      // The transactional-outbox framework queries (INSERT/DELETE against
      // event_outbox, emitted by withTransaction) are infrastructure, not
      // business SQL — answer them transparently without consuming the script.
      if (/event_outbox/i.test(sql)) {
        return { rows: [], rowCount: 0 };
      }
      const next = clientScript.shift();
      if (!next) {
        throw new Error(`client.query unscripted: ${sql.slice(0, 80)}`);
      }
      return next;
    }),
    release: vi.fn(),
  };
  const poolScript: Array<{ rows: unknown[] }> = [];
  const pool = {
    connect: vi.fn().mockResolvedValue(client),
    // The inline outbox DELETE runs on the pool after commit (withTransaction releases
    // its client first). It is infrastructure, so answer it without consuming the script.
    query: vi.fn(async (sql: string, _params?: unknown[]) =>
      /event_outbox/i.test(sql) ? { rows: [], rowCount: 0 } : (poolScript.shift() ?? { rows: [] })
    ),
  };
  const natsPublish = vi.fn();
  // JetStream publish routes to the same spy so existing publish assertions
  // keep working; withTransaction now publishes via nats.jetstream().publish().
  const nats = { publish: natsPublish, jetstream: () => ({ publish: natsPublish }) };
  return {
    pool: pool as unknown as Pool,
    client: client as unknown as PoolClient,
    nats: nats as unknown as NatsConnection,
    poolMock: pool,
    clientMock: client,
    natsMock: nats,
    clientScript,
    poolScript,
    deps: {
      pool: pool as unknown as Pool,
      nats: nats as unknown as NatsConnection,
    },
  };
}

const realClientQueries = (mocks: ReturnType<typeof makeMocks>): string[] =>
  (mocks.clientMock.query.mock.calls as Array<[string]>)
    .map(([sql]) => sql)
    .filter(sql => !/event_outbox/i.test(sql))
    .map(sql => sql.trim().split(/\s+/)[0].toUpperCase())
    .filter(op => op !== 'BEGIN' && op !== 'COMMIT' && op !== 'ROLLBACK');

// --- OpenChat -------------------------------------------------------

const BASE_OPEN: OpenChatRequest = {
  applicationId: 'app-1',
  otherUserId: 'usr-rescue',
  rescueId: '',
};

// The rescue that owns application app-1 in the stubbed cross-service
// world below. usr-adopter is its adopter; usr-rescue is on its staff.
const APP_RESCUE_ID = 'rsc-1';

// Stub the two cross-service clients OpenChat consults (ADS-918):
// service.applications resolves app-1 → {usr-adopter, rsc-1} and
// service.rescue lists rsc-1's staff (just usr-rescue).
function makeCrossServiceStubs() {
  const getApplication = vi.fn().mockResolvedValue({
    application: ApplicationsV1.Application.fromPartial({
      applicationId: 'app-1',
      adopterId: 'usr-adopter',
      rescueId: APP_RESCUE_ID,
    }),
    timeline: [],
  });
  const listStaffMembers = vi.fn().mockResolvedValue({
    staffMembers: [
      RescueV1.StaffMember.fromPartial({ userId: 'usr-rescue', rescueId: APP_RESCUE_ID }),
    ],
  });
  const applicationsClient: ApplicationsClient = { getApplication, close: vi.fn() };
  const rescueClient: RescueClient = { listStaffMembers, close: vi.fn() };
  return { applicationsClient, rescueClient, getApplication, listStaffMembers };
}

describe('openChat', () => {
  let mocks: ReturnType<typeof makeMocks>;
  let stubs: ReturnType<typeof makeCrossServiceStubs>;
  let openChat: ReturnType<typeof makeOpenChat>;
  beforeEach(() => {
    mocks = makeMocks();
    stubs = makeCrossServiceStubs();
    openChat = makeOpenChat(stubs.applicationsClient, stubs.rescueClient);
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('rejects when application_id is missing', async () => {
    await expect(
      openChat(mocks.deps, ADOPTER_PRINCIPAL, { ...BASE_OPEN, applicationId: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects when other_user_id equals the principal', async () => {
    await expect(
      openChat(mocks.deps, ADOPTER_PRINCIPAL, {
        ...BASE_OPEN,
        otherUserId: 'usr-adopter',
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects when the principal lacks chat.create', async () => {
    await expect(openChat(mocks.deps, UNPRIVILEGED_PRINCIPAL, BASE_OPEN)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('returns the existing chat without a transaction when one exists', async () => {
    // pool.query #1 = existing chat lookup
    // pool.query #2 = loadChatParticipants
    // pool.query #3 = loadLastMessagePreview
    mocks.poolScript.push({ rows: [chatRowFixture()] });
    mocks.poolScript.push({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });
    mocks.poolScript.push({ rows: [] });

    const res = await openChat(mocks.deps, ADOPTER_PRINCIPAL, BASE_OPEN);
    expect(res.created).toBe(false);
    expect(res.chat?.chatId).toBe('chat-1');
    expect(res.chat?.participantUserIds).toEqual(['usr-adopter', 'usr-rescue']);
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('creates a new chat + participants and publishes chat.created', async () => {
    // existing-chat lookup → none
    mocks.poolScript.push({ rows: [] });
    // Inside withTransaction: INSERT chat, INSERT participants
    mocks.clientScript.push({ rows: [chatRowFixture({ chat_id: 'new-chat' })] });
    mocks.clientScript.push({ rows: [] });
    // After-commit: loadChatParticipants, loadLastMessagePreview
    mocks.poolScript.push({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });
    mocks.poolScript.push({ rows: [] });

    const res = await openChat(mocks.deps, ADOPTER_PRINCIPAL, BASE_OPEN);
    expect(res.created).toBe(true);
    expect(res.chat?.chatId).toBe('new-chat');
    expect(realClientQueries(mocks)).toEqual(['INSERT', 'INSERT']);
    expect(mocks.natsMock.publish).toHaveBeenCalledTimes(1);
    expect(mocks.natsMock.publish.mock.calls[0][0]).toBe('chat.created');
  });

  // Concurrent opens for the same application + pair: the unique index
  // (migration 009) makes the loser's INSERT ... ON CONFLICT DO NOTHING return
  // no row. It must hand back the winner's chat, add no participants and
  // publish nothing — only the winning call announces chat.created.
  it('returns the winner’s chat, with no second insert or event, when a concurrent open wins the race', async () => {
    // existing-chat lookup → none (the winner has not committed yet)
    mocks.poolScript.push({ rows: [] });
    // Inside withTransaction: INSERT chat conflicts → no row
    mocks.clientScript.push({ rows: [] });
    // After commit: re-select finds the winner, then participants + preview
    mocks.poolScript.push({ rows: [chatRowFixture({ chat_id: 'winner-chat' })] });
    mocks.poolScript.push({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });
    mocks.poolScript.push({ rows: [] });

    const res = await openChat(mocks.deps, ADOPTER_PRINCIPAL, BASE_OPEN);

    expect(res.created).toBe(false);
    expect(res.chat?.chatId).toBe('winner-chat');
    expect(realClientQueries(mocks)).toEqual(['INSERT']);
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('keys the chat on the application and the unordered participant pair', async () => {
    const asAdopter = makeMocks();
    asAdopter.poolScript.push({ rows: [] });
    asAdopter.clientScript.push({ rows: [chatRowFixture({ chat_id: 'c-a' })] });
    asAdopter.clientScript.push({ rows: [] });
    await openChat(asAdopter.deps, ADOPTER_PRINCIPAL, BASE_OPEN);

    const asStaff = makeMocks();
    asStaff.poolScript.push({ rows: [] });
    asStaff.clientScript.push({ rows: [chatRowFixture({ chat_id: 'c-s' })] });
    asStaff.clientScript.push({ rows: [] });
    const staff: Principal = {
      userId: 'usr-rescue' as UserId,
      roles: ['rescue_staff'],
      permissions: ['chats.create' as Permission],
      rescueId: APP_RESCUE_ID as RescueId,
    };
    await openChat(asStaff.deps, staff, { ...BASE_OPEN, otherUserId: 'usr-adopter' });

    const insertSql = (m: ReturnType<typeof makeMocks>) =>
      (m.clientMock.query.mock.calls as Array<[string, unknown[]]>).find(([sql]) =>
        sql.includes('INSERT INTO chats ')
      );
    const a = insertSql(asAdopter);
    const s = insertSql(asStaff);
    expect(a?.[0]).toMatch(/ON CONFLICT/);
    // Adopter-initiated and staff-initiated opens must collide on one key.
    const keyOf = (call: [string, unknown[]] | undefined) =>
      call?.[1].find(
        p => typeof p === 'string' && p.includes('usr-adopter') && p.includes('usr-rescue')
      );
    expect(keyOf(a)).toBeDefined();
    expect(keyOf(a)).toBe(keyOf(s));
  });

  // User ids are uuids in the database, which compare case-insensitively, so two
  // opens naming the same person in different letter case are the same pair. Only
  // a super_admin can name any user (everyone else is matched exactly against the
  // application's adopter or rescue staff), so that is the path that can differ.
  it('builds the pair key from lower-cased ids so differently cased requests collide', async () => {
    const root: Principal = {
      userId: 'usr-root' as UserId,
      roles: ['super_admin'],
      permissions: [],
    };
    const openAs = async (otherUserId: string) => {
      const m = makeMocks();
      m.poolScript.push({ rows: [] });
      m.clientScript.push({ rows: [chatRowFixture({ chat_id: 'c', rescue_id: APP_RESCUE_ID })] });
      m.clientScript.push({ rows: [] });
      await openChat(m.deps, root, { ...BASE_OPEN, otherUserId });
      const insert = (m.clientMock.query.mock.calls as Array<[string, unknown[]]>).find(([sql]) =>
        sql.includes('INSERT INTO chats ')
      );
      return insert?.[1].find(p => typeof p === 'string' && p.includes(':'));
    };

    const lower = await openAs('usr-other');
    const upper = await openAs('USR-Other');

    expect(lower).toBe('usr-other:usr-root');
    expect(upper).toBe(lower);
  });

  const insertChatParams = (mocks: ReturnType<typeof makeMocks>): unknown[] => {
    const call = (mocks.clientMock.query.mock.calls as Array<[string, unknown[]]>).find(([sql]) =>
      sql.includes('INSERT INTO chats')
    );
    if (!call) {
      throw new Error('no INSERT INTO chats call recorded');
    }
    return call[1];
  };

  // ADS-918: rescue_id always comes from the resolved application — a
  // request-supplied rescueId (cross-tenant pollution vector) is ignored.
  it('stamps the application’s rescue_id on the new chat, ignoring a mismatched request rescueId', async () => {
    mocks.poolScript.push({ rows: [] });
    mocks.clientScript.push({
      rows: [chatRowFixture({ chat_id: 'new-chat', rescue_id: APP_RESCUE_ID })],
    });
    mocks.clientScript.push({ rows: [] });
    mocks.poolScript.push({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });
    mocks.poolScript.push({ rows: [] });

    await openChat(mocks.deps, ADOPTER_PRINCIPAL, { ...BASE_OPEN, rescueId: 'rsc-victim' });

    expect(insertChatParams(mocks)).toContain(APP_RESCUE_ID);
    expect(insertChatParams(mocks)).not.toContain('rsc-victim');
  });

  // ADS-918: an adopter may only open a chat with staff of the rescue
  // that owns their application — any other user id is rejected before
  // any DB write happens.
  it('rejects an adopter whose other_user_id is not on the rescue’s staff list', async () => {
    await expect(
      openChat(mocks.deps, ADOPTER_PRINCIPAL, { ...BASE_OPEN, otherUserId: 'usr-random' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
    expect(mocks.clientMock.query).not.toHaveBeenCalled();
  });

  it('rejects a caller who is neither the application adopter nor staff of its rescue', async () => {
    const stranger: Principal = {
      userId: 'usr-stranger' as UserId,
      roles: ['adopter'],
      permissions: ['chats.create' as Permission, 'chats.read' as Permission],
    };
    await expect(openChat(mocks.deps, stranger, BASE_OPEN)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
  });

  it('lets staff of the application’s rescue open a chat with the adopter', async () => {
    const staff: Principal = {
      userId: 'usr-rescue' as UserId,
      roles: ['rescue_staff'],
      permissions: ['chats.create' as Permission, 'chats.read' as Permission],
      rescueId: APP_RESCUE_ID as RescueId,
    };
    mocks.poolScript.push({ rows: [] });
    mocks.clientScript.push({
      rows: [chatRowFixture({ chat_id: 'new-chat', rescue_id: APP_RESCUE_ID })],
    });
    mocks.clientScript.push({ rows: [] });
    mocks.poolScript.push({
      rows: [{ participant_id: 'usr-rescue' }, { participant_id: 'usr-adopter' }],
    });
    mocks.poolScript.push({ rows: [] });

    const res = await openChat(mocks.deps, staff, { ...BASE_OPEN, otherUserId: 'usr-adopter' });
    expect(res.created).toBe(true);
    // Staff never need the staff-list lookup — the adopter check is
    // against the resolved application directly.
    expect(stubs.listStaffMembers).not.toHaveBeenCalled();
  });

  it('rejects staff opening a chat with someone other than the application adopter', async () => {
    const staff: Principal = {
      userId: 'usr-rescue' as UserId,
      roles: ['rescue_staff'],
      permissions: ['chats.create' as Permission, 'chats.read' as Permission],
      rescueId: APP_RESCUE_ID as RescueId,
    };
    await expect(
      openChat(mocks.deps, staff, { ...BASE_OPEN, otherUserId: 'usr-unrelated' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
  });

  it('rejects staff of a different rescue than the application’s', async () => {
    await expect(
      openChat(mocks.deps, OTHER_RESCUE_STAFF_PRINCIPAL, {
        ...BASE_OPEN,
        otherUserId: 'usr-adopter',
      })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
  });

  it('maps an application NOT_FOUND to INVALID_ARGUMENT', async () => {
    stubs.getApplication.mockRejectedValueOnce({ code: 5 });
    await expect(openChat(mocks.deps, ADOPTER_PRINCIPAL, BASE_OPEN)).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('propagates a PERMISSION_DENIED from the applications service', async () => {
    stubs.getApplication.mockRejectedValueOnce({ code: 7 });
    await expect(openChat(mocks.deps, ADOPTER_PRINCIPAL, BASE_OPEN)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('maps any other applications-service failure to INTERNAL', async () => {
    stubs.getApplication.mockRejectedValueOnce({ code: 14 });
    await expect(openChat(mocks.deps, ADOPTER_PRINCIPAL, BASE_OPEN)).rejects.toMatchObject({
      code: 'INTERNAL',
    });
  });

  // ADS-978: resolveOpenChatRescueId's adopter-initiated branch wraps
  // listStaffMembers the same way getApplication above is wrapped, so a
  // downstream failure never surfaces as an opaque INTERNAL with the raw
  // @grpc/grpc-js message attached.
  it('maps an UNAVAILABLE from listStaffMembers to a stable INTERNAL message', async () => {
    stubs.listStaffMembers.mockRejectedValueOnce(
      Object.assign(new Error('14 UNAVAILABLE: no connection established'), { code: 14 })
    );
    await expect(openChat(mocks.deps, ADOPTER_PRINCIPAL, BASE_OPEN)).rejects.toMatchObject({
      code: 'INTERNAL',
      message: 'failed to resolve rescue staff',
    });
  });

  it('maps a PERMISSION_DENIED from listStaffMembers to a distinct, stable INTERNAL message', async () => {
    stubs.listStaffMembers.mockRejectedValueOnce(
      Object.assign(new Error('7 PERMISSION_DENIED: x-principal-token rejected'), { code: 7 })
    );
    await expect(openChat(mocks.deps, ADOPTER_PRINCIPAL, BASE_OPEN)).rejects.toMatchObject({
      code: 'INTERNAL',
      message: 'failed to resolve rescue staff (auth)',
    });
  });

  it('treats a response without an application as INVALID_ARGUMENT', async () => {
    stubs.getApplication.mockResolvedValueOnce({ application: undefined, timeline: [] });
    await expect(openChat(mocks.deps, ADOPTER_PRINCIPAL, BASE_OPEN)).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('lets super_admin open a chat without an adopter/staff relationship', async () => {
    const root: Principal = {
      userId: 'usr-root' as UserId,
      roles: ['super_admin'],
      permissions: [],
    };
    mocks.poolScript.push({ rows: [] });
    mocks.clientScript.push({
      rows: [chatRowFixture({ chat_id: 'new-chat', rescue_id: APP_RESCUE_ID })],
    });
    mocks.clientScript.push({ rows: [] });
    mocks.poolScript.push({
      rows: [{ participant_id: 'usr-root' }, { participant_id: 'usr-rescue' }],
    });
    mocks.poolScript.push({ rows: [] });

    const res = await openChat(mocks.deps, root, { ...BASE_OPEN, otherUserId: 'usr-anyone' });
    expect(res.created).toBe(true);
    expect(stubs.listStaffMembers).not.toHaveBeenCalled();
  });

  // #1911: an adopter who is struggling after adoption asks the rescue for
  // help. The client app cannot learn a staff user id, so the adopter opens a
  // chat on their application without naming anyone: a rescue-inbox chat the
  // whole rescue's staff can read and answer.
  describe('without other_user_id (adopter asks the rescue)', () => {
    const INBOX_OPEN: OpenChatRequest = { ...BASE_OPEN, otherUserId: '' };
    const RESCUE_STAFF: Principal = {
      userId: 'usr-rescue' as UserId,
      roles: ['rescue_staff'],
      permissions: ['chats.create' as Permission, 'chats.read' as Permission],
      rescueId: APP_RESCUE_ID as RescueId,
    };
    const findInsert = (m: ReturnType<typeof makeMocks>) =>
      (m.clientMock.query.mock.calls as Array<[string, unknown[]]>).find(([sql]) =>
        sql.includes('INSERT INTO chats ')
      );

    it('creates a rescue-inbox chat on the application with the adopter as its only participant', async () => {
      // existing-chat lookup → none
      mocks.poolScript.push({ rows: [] });
      mocks.clientScript.push({
        rows: [chatRowFixture({ chat_id: 'inbox-chat', rescue_id: APP_RESCUE_ID })],
      });
      mocks.clientScript.push({ rows: [] });
      mocks.poolScript.push({ rows: [{ participant_id: 'usr-adopter' }] });
      mocks.poolScript.push({ rows: [] });

      const res = await openChat(mocks.deps, ADOPTER_PRINCIPAL, {
        ...INBOX_OPEN,
        rescueId: 'rsc-victim',
      });

      expect(res.created).toBe(true);
      expect(res.chat?.chatId).toBe('inbox-chat');
      const insert = findInsert(mocks);
      expect(insert?.[0]).toMatch(/rescue_inbox/);
      expect(insert?.[0]).toMatch(/ON CONFLICT/);
      // The rescue comes from the application, never from the request.
      expect(insert?.[1]).toContain(APP_RESCUE_ID);
      expect(insert?.[1]).not.toContain('rsc-victim');
      const participantsInsert = (
        mocks.clientMock.query.mock.calls as Array<[string, unknown[]]>
      ).find(([sql]) => sql.includes('INSERT INTO chat_participants'));
      expect(participantsInsert?.[1]).toContain('usr-adopter');
      expect(participantsInsert?.[1]).toHaveLength(3);
      expect(mocks.natsMock.publish).toHaveBeenCalledTimes(1);
      expect(mocks.natsMock.publish.mock.calls[0][0]).toBe('chat.created');
      // No staff member is named, so there is no staff list to check.
      expect(stubs.listStaffMembers).not.toHaveBeenCalled();
    });

    it('keys the inbox chat on the adopter alone, lower-cased, so repeat opens collide', async () => {
      const upperAdopter: Principal = { ...ADOPTER_PRINCIPAL, userId: 'USR-Adopter' as UserId };
      stubs.getApplication.mockResolvedValueOnce({
        application: ApplicationsV1.Application.fromPartial({
          applicationId: 'app-1',
          adopterId: 'USR-Adopter',
          rescueId: APP_RESCUE_ID,
        }),
        timeline: [],
      });
      mocks.poolScript.push({ rows: [] });
      mocks.clientScript.push({ rows: [chatRowFixture({ chat_id: 'inbox-chat' })] });
      mocks.clientScript.push({ rows: [] });

      await openChat(mocks.deps, upperAdopter, INBOX_OPEN);

      expect(findInsert(mocks)?.[1]).toContain('usr-adopter');
    });

    it('returns a chat staff already opened with the adopter for the application', async () => {
      mocks.poolScript.push({ rows: [chatRowFixture({ chat_id: 'staff-chat' })] });
      mocks.poolScript.push({
        rows: [{ participant_id: 'usr-rescue' }, { participant_id: 'usr-adopter' }],
      });
      mocks.poolScript.push({ rows: [] });

      const res = await openChat(mocks.deps, ADOPTER_PRINCIPAL, INBOX_OPEN);

      expect(res.created).toBe(false);
      expect(res.chat?.chatId).toBe('staff-chat');
      const [lookupSql, lookupParams] = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
      expect(lookupSql).toContain('application_id = $1');
      expect(lookupParams).toEqual(['app-1', 'usr-adopter']);
      expect(mocks.clientMock.query).not.toHaveBeenCalled();
      expect(mocks.natsMock.publish).not.toHaveBeenCalled();
    });

    it('returns the winner’s chat, with no event, when a concurrent open wins the race', async () => {
      mocks.poolScript.push({ rows: [] });
      mocks.clientScript.push({ rows: [] });
      mocks.poolScript.push({ rows: [chatRowFixture({ chat_id: 'winner-inbox' })] });
      mocks.poolScript.push({ rows: [{ participant_id: 'usr-adopter' }] });
      mocks.poolScript.push({ rows: [] });

      const res = await openChat(mocks.deps, ADOPTER_PRINCIPAL, INBOX_OPEN);

      expect(res.created).toBe(false);
      expect(res.chat?.chatId).toBe('winner-inbox');
      expect(realClientQueries(mocks)).toEqual(['INSERT']);
      expect(mocks.natsMock.publish).not.toHaveBeenCalled();
    });

    it('rejects rescue staff, who must name the adopter', async () => {
      await expect(openChat(mocks.deps, RESCUE_STAFF, INBOX_OPEN)).rejects.toMatchObject({
        code: 'INVALID_ARGUMENT',
      });
      expect(mocks.poolMock.query).not.toHaveBeenCalled();
    });

    it('rejects a caller who is not the application’s adopter', async () => {
      const otherAdopter: Principal = { ...ADOPTER_PRINCIPAL, userId: 'usr-other' as UserId };
      await expect(openChat(mocks.deps, otherAdopter, INBOX_OPEN)).rejects.toMatchObject({
        code: 'INVALID_ARGUMENT',
      });
      expect(mocks.poolMock.query).not.toHaveBeenCalled();
    });

    it('rejects a caller without chats.create before resolving the application', async () => {
      await expect(openChat(mocks.deps, UNPRIVILEGED_PRINCIPAL, INBOX_OPEN)).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      });
      expect(stubs.getApplication).not.toHaveBeenCalled();
    });

    it('hands staff the adopter’s rescue-inbox chat instead of starting a second chat', async () => {
      // The pair lookup also matches the application's inbox chat.
      mocks.poolScript.push({ rows: [chatRowFixture({ chat_id: 'inbox-chat' })] });
      mocks.poolScript.push({ rows: [{ participant_id: 'usr-adopter' }] });
      mocks.poolScript.push({ rows: [] });

      const res = await openChat(mocks.deps, RESCUE_STAFF, {
        ...BASE_OPEN,
        otherUserId: 'usr-adopter',
      });

      expect(res.created).toBe(false);
      expect(res.chat?.chatId).toBe('inbox-chat');
      const [lookupSql] = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
      expect(lookupSql).toContain('rescue_inbox');
      expect(mocks.clientMock.query).not.toHaveBeenCalled();
    });
  });
});

// --- SendMessage ----------------------------------------------------

const BASE_SEND: SendMessageRequest = {
  chatId: 'chat-1',
  body: 'Hello!',
  attachments: [],
};

describe('sendMessage', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('rejects empty body', async () => {
    await expect(
      sendMessage(mocks.deps, ADOPTER_PRINCIPAL, { ...BASE_SEND, body: '   ' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('treats a request with no attachments field as having none', async () => {
    // Wire decoding always supplies attachments: []; in-process callers may omit the
    // field, and the handler defaults it. The cast reproduces that omission.
    const withoutAttachments = { chatId: 'chat-1', body: '   ' } as unknown as SendMessageRequest;
    await expect(
      sendMessage(mocks.deps, ADOPTER_PRINCIPAL, withoutAttachments)
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects when principal lacks chat.send', async () => {
    await expect(sendMessage(mocks.deps, UNPRIVILEGED_PRINCIPAL, BASE_SEND)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('rejects when principal is not a participant', async () => {
    // isParticipantOrAdmin → empty
    mocks.poolScript.push({ rows: [] });
    await expect(sendMessage(mocks.deps, ADOPTER_PRINCIPAL, BASE_SEND)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('rejects a body over the length limit', async () => {
    await expect(
      sendMessage(mocks.deps, ADOPTER_PRINCIPAL, { ...BASE_SEND, body: 'a'.repeat(10_001) })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects sending to a non-active (archived/locked) chat', async () => {
    // isParticipantOrAdmin → ok
    mocks.poolScript.push({ rows: [{ chat_participant_id: 'p-1' }] });
    // ensureChatWritable → archived chat
    mocks.poolScript.push({ rows: [{ status: 'archived', deleted_at: null }] });
    await expect(sendMessage(mocks.deps, ADOPTER_PRINCIPAL, BASE_SEND)).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
    });
    // No write was attempted.
    expect(realClientQueries(mocks)).toEqual([]);
  });

  it('rejects sending to a soft-deleted chat', async () => {
    mocks.poolScript.push({ rows: [{ chat_participant_id: 'p-1' }] });
    // ensureChatWritable → row with deleted_at set
    mocks.poolScript.push({ rows: [{ status: 'active', deleted_at: new Date() }] });
    await expect(sendMessage(mocks.deps, ADOPTER_PRINCIPAL, BASE_SEND)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(realClientQueries(mocks)).toEqual([]);
  });

  it('inserts the message and publishes chat.messageCreated after commit', async () => {
    // isParticipantOrAdmin → one row
    mocks.poolScript.push({ rows: [{ chat_participant_id: 'p-1' }] });
    // ensureChatWritable → active, not deleted
    mocks.poolScript.push({ rows: [{ status: 'active', deleted_at: null }] });
    // INSERT message, UPDATE chats.updated_at, SELECT participants
    mocks.clientScript.push({ rows: [messageRowFixture()] });
    mocks.clientScript.push({ rows: [] });
    mocks.clientScript.push({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });

    const res = await sendMessage(mocks.deps, ADOPTER_PRINCIPAL, BASE_SEND);
    expect(res.message?.body).toBe('Hello world');
    expect(realClientQueries(mocks)).toEqual(['INSERT', 'UPDATE', 'SELECT']);
    expect(mocks.natsMock.publish.mock.calls[0][0]).toBe('chat.messageCreated');
  });

  // Contract with the consumers: service.moderation scans `body` and reports
  // `senderUserId`; service.notifications reads the same fields. Renaming any
  // of them silently breaks a consumer, so pin the payload here.
  it('publishes chat.messageCreated carrying the fields its consumers read', async () => {
    mocks.poolScript.push({ rows: [{ chat_participant_id: 'p-1' }] });
    mocks.poolScript.push({ rows: [{ status: 'active', deleted_at: null }] });
    mocks.clientScript.push({ rows: [messageRowFixture()] });
    mocks.clientScript.push({ rows: [] });
    mocks.clientScript.push({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });

    await sendMessage(mocks.deps, ADOPTER_PRINCIPAL, BASE_SEND);

    const rawData = mocks.natsMock.publish.mock.calls[0][1];
    const dataStr =
      rawData instanceof Uint8Array ? new TextDecoder().decode(rawData) : String(rawData);
    const envelope = JSON.parse(dataStr) as { payload: Record<string, unknown> };
    expect(envelope.payload).toMatchObject({
      messageId: expect.any(String),
      chatId: 'chat-1',
      senderUserId: 'usr-adopter',
      body: 'Hello!',
    });
  });

  it('accepts an image-only message and round-trips attachment metadata, dropping malformed entries', async () => {
    mocks.poolScript.push({ rows: [{ chat_participant_id: 'p-1' }] });
    mocks.poolScript.push({ rows: [{ status: 'active', deleted_at: null }] });
    // The stored row mixes a full attachment with junk the read path drops:
    // a url-less object, a non-object, and a non-numeric size.
    mocks.clientScript.push({
      rows: [
        messageRowFixture({
          content: '',
          attachments: [
            {
              url: 'https://cdn/x.png',
              contentType: 'image/png',
              fileName: 'x.png',
              sizeBytes: 42,
            },
            // url-only: exercises the contentType/fileName/sizeBytes "absent"
            // branches of the parser.
            { url: 'https://cdn/y.png' },
            { fileName: 'no-url.png' },
            'garbage',
          ],
        }),
      ],
    });
    mocks.clientScript.push({ rows: [] });
    mocks.clientScript.push({ rows: [{ participant_id: 'usr-adopter' }] });

    const res = await sendMessage(mocks.deps, ADOPTER_PRINCIPAL, {
      chatId: 'chat-1',
      body: '',
      attachments: [{ url: '/uploads/images/x.png', contentType: 'image/png' }],
    });

    expect(res.message?.attachments).toEqual([
      { url: 'https://cdn/x.png', contentType: 'image/png', fileName: 'x.png', sizeBytes: 42 },
      { url: 'https://cdn/y.png' },
    ]);
    // The INSERT persisted the request attachments as a JSON string (param $5).
    const insert = mocks.clientMock.query.mock.calls.find(([q]) =>
      String(q).includes('INSERT INTO messages')
    ) as [string, unknown[]];
    expect(JSON.parse(insert[1][4] as string)).toEqual([
      { url: '/uploads/images/x.png', contentType: 'image/png' },
    ]);
  });

  it('treats a non-array attachments column as no attachments', async () => {
    mocks.poolScript.push({ rows: [{ chat_participant_id: 'p-1' }] });
    mocks.poolScript.push({ rows: [{ status: 'active', deleted_at: null }] });
    mocks.clientScript.push({ rows: [messageRowFixture({ attachments: null })] });
    mocks.clientScript.push({ rows: [] });
    mocks.clientScript.push({ rows: [{ participant_id: 'usr-adopter' }] });

    const res = await sendMessage(mocks.deps, ADOPTER_PRINCIPAL, BASE_SEND);
    expect(res.message?.attachments).toEqual([]);
  });

  it.each([
    ['an external https host', 'https://elsewhere.example/x.png'],
    ['a protocol-relative host', '//elsewhere.example/x.png'],
  ])('rejects an attachment hosted on %s and stores nothing', async (_label, url) => {
    await expect(
      sendMessage(mocks.deps, ADOPTER_PRINCIPAL, {
        chatId: 'chat-1',
        body: 'hi',
        attachments: [{ url, contentType: 'image/png' }],
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(mocks.clientMock.query).not.toHaveBeenCalled();
  });

  it('rejects an attachment with no url', async () => {
    await expect(
      sendMessage(mocks.deps, ADOPTER_PRINCIPAL, {
        chatId: 'chat-1',
        body: 'hi',
        attachments: [{ url: '' }],
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });
});

// --- ListMessages ---------------------------------------------------

describe('listMessages', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });

  const BASE_LIST: ListMessagesRequest = { chatId: 'chat-1', limit: 0 };

  it('rejects unprivileged principals', async () => {
    await expect(listMessages(mocks.deps, UNPRIVILEGED_PRINCIPAL, BASE_LIST)).rejects.toMatchObject(
      { code: 'PERMISSION_DENIED' }
    );
  });

  it('rejects a participant-scope miss (has chat.read but is not a member)', async () => {
    // isParticipantOrAdmin SELECT → no rows
    mocks.poolScript.push({ rows: [] });
    await expect(listMessages(mocks.deps, ADOPTER_PRINCIPAL, BASE_LIST)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('returns ordered rows with reactions aggregated', async () => {
    // isParticipantOrAdmin → ok
    mocks.poolScript.push({ rows: [{ chat_participant_id: 'p-1' }] });
    // SELECT messages
    mocks.poolScript.push({
      rows: [
        messageRowFixture({ message_id: 'm-newer', created_at: new Date('2026-06-02') }),
        messageRowFixture({ message_id: 'm-older', created_at: new Date('2026-06-01') }),
      ],
    });
    // loadMessageReactions
    mocks.poolScript.push({
      rows: [
        {
          reaction_id: 'r-1',
          message_id: 'm-newer',
          user_id: 'usr-x',
          emoji: '👍',
          created_at: new Date('2026-06-02T01:00:00Z'),
        },
      ],
    });

    const res = await listMessages(mocks.deps, ADOPTER_PRINCIPAL, BASE_LIST);
    expect(res.messages).toHaveLength(2);
    expect(res.messages?.[0].messageId).toBe('m-newer');
    expect(res.messages?.[0].reactions).toHaveLength(1);
    expect(res.messages?.[0].reactions?.[0]).toMatchObject({
      emoji: '👍',
      userIds: ['usr-x'],
    });
  });

  it('rejects a limit above the max', async () => {
    mocks.poolScript.push({ rows: [{ chat_participant_id: 'p-1' }] });
    await expect(
      listMessages(mocks.deps, ADOPTER_PRINCIPAL, { ...BASE_LIST, limit: 9999 })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });
});

// --- ListChats ------------------------------------------------------

describe('listChats', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });

  const BASE: ListChatsRequest = { limit: 0, unreadOnly: false };

  it('rejects unprivileged principals', async () => {
    await expect(listChats(mocks.deps, UNPRIVILEGED_PRINCIPAL, BASE)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('returns the chats joined by the principal', async () => {
    // SELECT chats
    mocks.poolScript.push({ rows: [chatRowFixture()] });
    // chatRowToProto → loadChatParticipants + loadLastMessagePreview
    mocks.poolScript.push({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });
    mocks.poolScript.push({ rows: [] });

    const res = await listChats(mocks.deps, ADOPTER_PRINCIPAL, BASE);
    expect(res.chats).toHaveLength(1);
    expect(res.chats?.[0].chatId).toBe('chat-1');
  });

  it("reports how many messages in each chat the caller hasn't read", async () => {
    mocks.poolScript.push({ rows: [chatRowFixture()] });
    mocks.poolScript.push({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });
    mocks.poolScript.push({ rows: [] });
    // unread counts for the page, one row per chat that has any
    mocks.poolScript.push({ rows: [{ chat_id: 'chat-1', count: '3' }] });

    const res = await listChats(mocks.deps, ADOPTER_PRINCIPAL, BASE);

    expect(res.chats?.[0].unreadCount).toBe(3);
    const [unreadSql, unreadParams] = mocks.poolMock.query.mock.calls[3] as [string, unknown[]];
    expect(unreadSql).toContain('message_reads');
    expect(unreadParams).toEqual([['chat-1'], 'usr-adopter']);
  });

  it('reports zero unread for a chat with nothing new', async () => {
    mocks.poolScript.push({ rows: [chatRowFixture()] });
    mocks.poolScript.push({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });
    mocks.poolScript.push({ rows: [] });
    mocks.poolScript.push({ rows: [] });

    const res = await listChats(mocks.deps, ADOPTER_PRINCIPAL, BASE);

    expect(res.chats?.[0].unreadCount).toBe(0);
  });

  it('skips the unread query when the caller has no chats', async () => {
    mocks.poolScript.push({ rows: [] });

    const res = await listChats(mocks.deps, ADOPTER_PRINCIPAL, BASE);

    expect(res.chats).toEqual([]);
    expect(mocks.poolMock.query).toHaveBeenCalledTimes(1);
  });

  it('offset mode also reports unread counts', async () => {
    mocks.poolScript.push({ rows: [chatRowFixture()] });
    mocks.poolScript.push({ rows: [{ total: '1' }] });
    mocks.poolScript.push({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });
    mocks.poolScript.push({ rows: [] });
    mocks.poolScript.push({ rows: [{ chat_id: 'chat-1', count: '2' }] });

    const res = await listChats(mocks.deps, ADOPTER_PRINCIPAL, { ...BASE, page: 1 } as never);

    expect(res.chats?.[0].unreadCount).toBe(2);
  });

  it('offset mode (page set) returns a real total and a LIMIT/OFFSET page, not a cursor', async () => {
    // page SELECT
    mocks.poolScript.push({ rows: [chatRowFixture()] });
    // COUNT(DISTINCT c.chat_id)
    mocks.poolScript.push({ rows: [{ total: '7' }] });
    // chatRowToProto → loadChatParticipants + loadLastMessagePreview
    mocks.poolScript.push({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });
    mocks.poolScript.push({ rows: [] });

    // `page`/`total` are new proto fields; buf generate is not run here, so the
    // request is cast (as the rescue offset tests do) and total read via a cast.
    const res = await listChats(mocks.deps, ADOPTER_PRINCIPAL, { ...BASE, page: 2 } as never);
    expect(res.chats).toHaveLength(1);
    expect((res as { total?: number }).total).toBe(7);
    expect(res.nextCursor).toBeUndefined();

    const pageSql = mocks.poolMock.query.mock.calls[0][0] as string;
    const pageParams = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    expect(pageSql).toContain('OFFSET');
    // limit defaults to DEFAULT_CHAT_LIMIT (20); offset = (2 - 1) * 20 = 20.
    expect(pageParams).toEqual(expect.arrayContaining([20, 20]));
    const countSql = mocks.poolMock.query.mock.calls[1][0] as string;
    expect(countSql).toContain('COUNT(DISTINCT c.chat_id)');
  });

  it('offset mode stays self-scoped by participant_id (no widening)', async () => {
    mocks.poolScript.push({ rows: [chatRowFixture()] });
    mocks.poolScript.push({ rows: [{ total: '1' }] });
    mocks.poolScript.push({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });
    mocks.poolScript.push({ rows: [] });

    await listChats(mocks.deps, ADOPTER_PRINCIPAL, { ...BASE, page: 1 } as never);

    // Both the page SELECT and the COUNT filter on the caller's participant id
    // (and their rescue — none for an adopter, so no enquiries widen it).
    const pageParams = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    const countParams = mocks.poolMock.query.mock.calls[1][1] as unknown[];
    expect(pageParams).toContain('usr-adopter');
    expect(countParams).toEqual(['usr-adopter', null]);
  });
});

// --- MarkRead -------------------------------------------------------

const BASE_MARK: MarkReadRequest = {
  chatId: 'chat-1',
  upToMessageId: 'msg-1',
};

describe('markRead', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });

  it('rejects principals without chat.read', async () => {
    await expect(markRead(mocks.deps, UNPRIVILEGED_PRINCIPAL, BASE_MARK)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('rejects a non-participant (participant-scope miss)', async () => {
    // isParticipantOrAdmin → no rows
    mocks.poolScript.push({ rows: [] });
    await expect(markRead(mocks.deps, ADOPTER_PRINCIPAL, BASE_MARK)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('rejects when message does not exist in chat', async () => {
    // isParticipantOrAdmin → ok
    mocks.poolScript.push({ rows: [{ chat_participant_id: 'p-1' }] });
    // target message lookup → empty
    mocks.poolScript.push({ rows: [] });
    await expect(markRead(mocks.deps, ADOPTER_PRINCIPAL, BASE_MARK)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('stamps reads + bumps the participant last_read_at watermark', async () => {
    mocks.poolScript.push({ rows: [{ chat_participant_id: 'p-1' }] });
    mocks.poolScript.push({ rows: [{ created_at: new Date('2026-06-01T00:01:00Z') }] });
    // INSERT message_reads, UPDATE chat_participants, SELECT participants
    mocks.clientScript.push({ rows: [] });
    mocks.clientScript.push({ rows: [] });
    mocks.clientScript.push({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });

    const res = await markRead(mocks.deps, ADOPTER_PRINCIPAL, BASE_MARK);
    expect(res.upToMessageId).toBe('msg-1');
    expect(realClientQueries(mocks)).toEqual(['INSERT', 'UPDATE', 'SELECT']);
    expect(mocks.natsMock.publish.mock.calls[0][0]).toBe('chat.messageRead');
  });

  it('advances last_read_at to the target message timestamp (not now()) and never backwards', async () => {
    const targetCreatedAt = new Date('2026-06-01T00:01:00Z');
    mocks.poolScript.push({ rows: [{ chat_participant_id: 'p-1' }] });
    mocks.poolScript.push({ rows: [{ created_at: targetCreatedAt }] });
    mocks.clientScript.push({ rows: [] });
    mocks.clientScript.push({ rows: [] });
    mocks.clientScript.push({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });

    await markRead(mocks.deps, ADOPTER_PRINCIPAL, BASE_MARK);

    const updateCall = mocks.clientMock.query.mock.calls.find(
      ([sql]) => typeof sql === 'string' && sql.includes('UPDATE chat_participants')
    ) as [string, unknown[]] | undefined;
    expect(updateCall).toBeDefined();
    // Watermark must be derived from the target's created_at, not wall-clock
    // now(), so a message arriving mid-mark is not silently swallowed; and it
    // must be monotonic (GREATEST) so out-of-order marks never rewind it.
    expect(updateCall?.[0]).toMatch(/GREATEST\(\s*last_read_at,/);
    expect(updateCall?.[0]).not.toMatch(/last_read_at = now\(\)/);
    expect(updateCall?.[0]).toMatch(/SELECT created_at FROM messages WHERE message_id = \$3/);
    expect(updateCall?.[1]).toContain(BASE_MARK.upToMessageId);
  });

  // Postgres keeps created_at to the microsecond; a JS Date keeps
  // milliseconds. Bounding the reads by the Date read back from the target
  // row (…03.484957 → …03.484) leaves the target itself out, so the newest
  // message stayed unread after every mark. The bound must stay in SQL.
  it('marks the target message itself read, comparing timestamps at database precision', async () => {
    mocks.poolScript.push({ rows: [{ chat_participant_id: 'p-1' }] });
    mocks.poolScript.push({ rows: [{ created_at: new Date('2026-06-01T00:01:00Z') }] });
    mocks.clientScript.push({ rows: [] });
    mocks.clientScript.push({ rows: [] });
    mocks.clientScript.push({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });

    await markRead(mocks.deps, ADOPTER_PRINCIPAL, BASE_MARK);

    const writes = mocks.clientMock.query.mock.calls.filter(
      ([sql]) =>
        typeof sql === 'string' &&
        (sql.includes('INSERT INTO message_reads') || sql.includes('UPDATE chat_participants'))
    ) as Array<[string, unknown[]]>;
    expect(writes).toHaveLength(2);
    writes.forEach(([sql, params]) => {
      expect(sql).toMatch(/SELECT created_at FROM messages WHERE message_id = \$3/);
      expect(params).toContain(BASE_MARK.upToMessageId);
      expect(params.some(p => p instanceof Date)).toBe(false);
    });
  });
});

// --- React ----------------------------------------------------------

const BASE_REACT: ReactRequest = {
  messageId: 'msg-1',
  emoji: '👍',
  remove: false,
};

// Queue the pool + client rows one `react({ remove: false })` call consumes,
// in the order the handler reads them: message lookup → participant check →
// writable check → (tx) participants + INSERT → re-fetch → reactions.
const scriptReactAdd = (m: ReturnType<typeof makeMocks>): void => {
  m.poolScript.push({ rows: [{ chat_id: 'chat-1' }] });
  m.poolScript.push({ rows: [{ chat_participant_id: 'p-1' }] });
  m.poolScript.push({ rows: [{ status: 'active', deleted_at: null }] });
  m.clientScript.push({
    rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
  });
  m.clientScript.push({ rows: [] });
  m.poolScript.push({ rows: [messageRowFixture()] });
  m.poolScript.push({ rows: [] });
};

// Same for `react({ remove: true })` — remove skips the writable check.
const scriptReactRemove = (m: ReturnType<typeof makeMocks>): void => {
  m.poolScript.push({ rows: [{ chat_id: 'chat-1' }] });
  m.poolScript.push({ rows: [{ chat_participant_id: 'p-1' }] });
  m.clientScript.push({
    rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
  });
  m.clientScript.push({ rows: [] });
  m.poolScript.push({ rows: [messageRowFixture()] });
  m.poolScript.push({ rows: [] });
};

describe('react', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });

  it('rejects principals without chat.send', async () => {
    await expect(react(mocks.deps, UNPRIVILEGED_PRINCIPAL, BASE_REACT)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('rejects an emoji longer than the column bound before touching the DB', async () => {
    await expect(
      react(mocks.deps, ADOPTER_PRINCIPAL, { ...BASE_REACT, emoji: 'x'.repeat(33) })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    // No DB work attempted — validation precedes the message lookup.
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
  });

  it('rejects reacting in a chat the caller is not a member of', async () => {
    // message lookup → ok (resolves the chat)
    mocks.poolScript.push({ rows: [{ chat_id: 'chat-1' }] });
    // isParticipantOrAdmin → no rows
    mocks.poolScript.push({ rows: [] });
    await expect(react(mocks.deps, ADOPTER_PRINCIPAL, BASE_REACT)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('returns NOT_FOUND when the target message is missing', async () => {
    // message lookup → empty
    mocks.poolScript.push({ rows: [] });
    await expect(react(mocks.deps, ADOPTER_PRINCIPAL, BASE_REACT)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('uses ON CONFLICT DO NOTHING so re-reacting is idempotent', async () => {
    mocks.poolScript.push({ rows: [{ chat_id: 'chat-1' }] });
    mocks.poolScript.push({ rows: [{ chat_participant_id: 'p-1' }] });
    // ensureChatWritable → active, not deleted
    mocks.poolScript.push({ rows: [{ status: 'active', deleted_at: null }] });
    mocks.clientScript.push({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });
    mocks.clientScript.push({ rows: [] });
    mocks.poolScript.push({ rows: [messageRowFixture()] });
    mocks.poolScript.push({ rows: [] });

    await react(mocks.deps, ADOPTER_PRINCIPAL, BASE_REACT);

    const insertCall = mocks.clientMock.query.mock.calls.find(
      ([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO message_reactions')
    );
    expect(insertCall).toBeDefined();
    expect(insertCall?.[0]).toMatch(/ON CONFLICT \(message_id, user_id, emoji\) DO NOTHING/);
  });

  it('rejects adding a reaction in a non-active chat', async () => {
    mocks.poolScript.push({ rows: [{ chat_id: 'chat-1' }] });
    mocks.poolScript.push({ rows: [{ chat_participant_id: 'p-1' }] });
    // ensureChatWritable → locked
    mocks.poolScript.push({ rows: [{ status: 'locked', deleted_at: null }] });
    await expect(react(mocks.deps, ADOPTER_PRINCIPAL, BASE_REACT)).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
    });
    expect(realClientQueries(mocks)).toEqual([]);
  });

  it('adds a reaction and publishes chat.reactionAdded', async () => {
    // message lookup → ok
    mocks.poolScript.push({ rows: [{ chat_id: 'chat-1' }] });
    // isParticipantOrAdmin → ok
    mocks.poolScript.push({ rows: [{ chat_participant_id: 'p-1' }] });
    // ensureChatWritable → active, not deleted
    mocks.poolScript.push({ rows: [{ status: 'active', deleted_at: null }] });
    // Inside withTransaction: SELECT participants, INSERT reaction
    mocks.clientScript.push({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });
    mocks.clientScript.push({ rows: [] });
    // After-commit: re-fetch message, reactions
    mocks.poolScript.push({ rows: [messageRowFixture()] });
    mocks.poolScript.push({
      rows: [
        {
          reaction_id: 'r-1',
          message_id: 'msg-1',
          user_id: 'usr-adopter',
          emoji: '👍',
          created_at: new Date(),
        },
      ],
    });

    const res = await react(mocks.deps, ADOPTER_PRINCIPAL, BASE_REACT);
    expect(res.message?.reactions).toHaveLength(1);
    expect(realClientQueries(mocks)).toEqual(['SELECT', 'INSERT']);
    expect(mocks.natsMock.publish.mock.calls[0][0]).toBe('chat.reactionAdded');
  });

  it('removes a reaction and publishes chat.reactionRemoved', async () => {
    mocks.poolScript.push({ rows: [{ chat_id: 'chat-1' }] });
    mocks.poolScript.push({ rows: [{ chat_participant_id: 'p-1' }] });
    // Inside withTransaction: SELECT participants, DELETE reaction
    mocks.clientScript.push({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });
    mocks.clientScript.push({ rows: [] });
    // Re-fetch
    mocks.poolScript.push({ rows: [messageRowFixture()] });
    mocks.poolScript.push({ rows: [] });

    const res = await react(mocks.deps, ADOPTER_PRINCIPAL, {
      ...BASE_REACT,
      remove: true,
    });
    expect(res.message?.reactions).toHaveLength(0);
    expect(realClientQueries(mocks)).toEqual(['SELECT', 'DELETE']);
    expect(mocks.natsMock.publish.mock.calls[0][0]).toBe('chat.reactionRemoved');
  });

  it('emits a distinct (undeduped) event id on every add/remove toggle (ADS-1177)', async () => {
    // add → remove → re-add the SAME (message, user, emoji). A constant event
    // id would let JetStream's duplicate window drop the re-add's publish, so
    // participants never get the WS fan-out.
    scriptReactAdd(mocks);
    scriptReactRemove(mocks);
    scriptReactAdd(mocks);

    await react(mocks.deps, ADOPTER_PRINCIPAL, BASE_REACT);
    await react(mocks.deps, ADOPTER_PRINCIPAL, { ...BASE_REACT, remove: true });
    await react(mocks.deps, ADOPTER_PRINCIPAL, BASE_REACT);

    // Each publish reaches the JetStream mock as (subject, data, { msgID }),
    // where msgID is the domain event id used for broker-side de-dup.
    const publishCalls = mocks.natsMock.publish.mock.calls as Array<
      [string, Uint8Array, { msgID?: string }?]
    >;
    const msgIds = publishCalls.map(call => call[2]?.msgID);
    expect(msgIds).toHaveLength(3);
    expect(msgIds.every(id => typeof id === 'string' && id.length > 0)).toBe(true);
    // All three ids unique — the two adds in particular must differ so the
    // re-add is a fresh, deliverable message rather than a deduped no-op.
    expect(new Set(msgIds).size).toBe(3);
  });
});

// --- searchChats -----------------------------------------------------

describe('searchChats', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('rejects an empty query', async () => {
    await expect(
      searchChats(mocks.deps, ADOPTER_PRINCIPAL, { query: '', page: 1, limit: 20 })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects a query longer than 100 chars', async () => {
    await expect(
      searchChats(mocks.deps, ADOPTER_PRINCIPAL, { query: 'a'.repeat(101), page: 1, limit: 20 })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects an unprivileged principal', async () => {
    await expect(
      searchChats(mocks.deps, UNPRIVILEGED_PRINCIPAL, { query: 'cat', page: 1, limit: 20 })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('returns empty hits when count is 0 (no FTS match)', async () => {
    mocks.poolScript.push({ rows: [{ total: '0' }] });

    const res = await searchChats(mocks.deps, ADOPTER_PRINCIPAL, {
      query: 'unfindable',
      page: 1,
      limit: 20,
    });

    expect(res).toEqual({ hits: [], page: 1, limit: 20, total: 0 });
  });

  it('returns hits with chat + match populated', async () => {
    // SELECT COUNT(*) — total
    mocks.poolScript.push({ rows: [{ total: '1' }] });
    // The outer ORDERED SELECT — one matching chat + message row
    mocks.poolScript.push({
      rows: [
        {
          c_chat_id: 'chat-1',
          c_application_id: 'app-1',
          c_rescue_id: '00000000-0000-0000-0000-000000000000',
          c_pet_id: null,
          c_status: 'active',
          c_created_at: new Date('2026-06-01T00:00:00Z'),
          c_updated_at: new Date('2026-06-01T00:00:00Z'),
          m_message_id: 'msg-9',
          m_chat_id: 'chat-1',
          m_sender_id: 'usr-rescue',
          m_content: 'About that adoption',
          m_edited_at: null,
          m_deleted_at: null,
          m_created_at: new Date('2026-06-01T00:30:00Z'),
        },
      ],
    });
    // Reactions lookup for matching message id
    mocks.poolScript.push({ rows: [] });
    // chatRowToProto helpers — participants then last-message-preview
    mocks.poolScript.push({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });
    mocks.poolScript.push({
      rows: [
        {
          content: 'About that adoption',
          sender_id: 'usr-rescue',
          created_at: new Date('2026-06-01T00:30:00Z'),
        },
      ],
    });

    const res = await searchChats(mocks.deps, ADOPTER_PRINCIPAL, {
      query: 'adoption',
      page: 1,
      limit: 20,
    });

    expect(res.total).toBe(1);
    expect(res.hits).toHaveLength(1);
    expect(res.hits[0].chat?.chatId).toBe('chat-1');
    expect(res.hits[0].match?.messageId).toBe('msg-9');
    expect(res.hits[0].match?.body).toBe('About that adoption');
  });

  it('never selects the non-existent edited_at column and maps a row without it (ADS-1158)', async () => {
    // total > 0 so the hits query runs.
    mocks.poolScript.push({ rows: [{ total: '1' }] });
    // A hits row that does NOT fabricate m_edited_at — the messages table has
    // no such column, so a correct query neither selects nor reads it.
    mocks.poolScript.push({
      rows: [
        {
          c_chat_id: 'chat-1',
          c_application_id: 'app-1',
          c_rescue_id: '00000000-0000-0000-0000-000000000000',
          c_pet_id: null,
          c_status: 'active',
          c_created_at: new Date('2026-06-01T00:00:00Z'),
          c_updated_at: new Date('2026-06-01T00:00:00Z'),
          m_message_id: 'msg-9',
          m_chat_id: 'chat-1',
          m_sender_id: 'usr-rescue',
          m_content: 'About that adoption',
          m_attachments: [],
          m_deleted_at: null,
          m_created_at: new Date('2026-06-01T00:30:00Z'),
        },
      ],
    });
    // Reactions lookup for the matching message id.
    mocks.poolScript.push({ rows: [] });
    // chatRowToProto helpers — participants then last-message-preview.
    mocks.poolScript.push({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });
    mocks.poolScript.push({ rows: [] });

    const res = await searchChats(mocks.deps, ADOPTER_PRINCIPAL, {
      query: 'adoption',
      page: 1,
      limit: 20,
    });

    expect(res.hits).toHaveLength(1);
    expect(res.hits[0].match?.messageId).toBe('msg-9');
    expect(res.hits[0].match?.editedAt).toBeUndefined();

    // Regression: no SQL the search issues may reference edited_at — selecting
    // it against the real schema is a Postgres 42703 → 500 on any match.
    const allSql = (mocks.poolMock.query.mock.calls as Array<[string, unknown[]?]>).map(
      ([sql]) => sql
    );
    expect(allSql.some(sql => sql.includes('edited_at'))).toBe(false);
  });

  it('respects an optional rescue_id filter (binds it as a param)', async () => {
    mocks.poolScript.push({ rows: [{ total: '0' }] });

    await searchChats(mocks.deps, ADOPTER_PRINCIPAL, {
      query: 'cat',
      page: 1,
      limit: 20,
      rescueId: 'rsc-1',
    });

    const countCall = mocks.poolMock.query.mock.calls.find(
      ([sql]) => typeof sql === 'string' && sql.includes('COUNT(DISTINCT c.chat_id)')
    );
    expect(countCall).toBeDefined();
    const params = countCall![1] as unknown[];
    // 'english', query, principal.userId, rescueId
    expect(params).toEqual(['english', 'cat', 'usr-adopter', 'rsc-1']);
  });

  it('passes pagination params through correctly', async () => {
    mocks.poolScript.push({ rows: [{ total: '5' }] });
    mocks.poolScript.push({ rows: [] });

    await searchChats(mocks.deps, ADOPTER_PRINCIPAL, {
      query: 'cat',
      page: 2,
      limit: 10,
    });

    // The hits SELECT receives limit + offset as the last two params.
    const hitsCall = mocks.poolMock.query.mock.calls.find(
      ([sql]) => typeof sql === 'string' && sql.includes('hits') && sql.includes('LIMIT')
    );
    expect(hitsCall).toBeDefined();
    const params = hitsCall![1] as unknown[];
    expect(params[params.length - 2]).toBe(10); // limit
    expect(params[params.length - 1]).toBe(10); // offset = (page-1)*limit
  });
});

describe('searchMessages', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('rejects an empty query', async () => {
    await expect(
      searchMessages(mocks.deps, ADOPTER_PRINCIPAL, { query: '', page: 1, limit: 20 })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects a query longer than 100 chars', async () => {
    await expect(
      searchMessages(mocks.deps, ADOPTER_PRINCIPAL, { query: 'a'.repeat(101), page: 1, limit: 20 })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects an unprivileged principal', async () => {
    await expect(
      searchMessages(mocks.deps, UNPRIVILEGED_PRINCIPAL, { query: 'cat', page: 1, limit: 20 })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('returns empty hits when count is 0 (no FTS match)', async () => {
    mocks.poolScript.push({ rows: [{ total: '0' }] });

    const res = await searchMessages(mocks.deps, ADOPTER_PRINCIPAL, {
      query: 'unfindable',
      page: 1,
      limit: 20,
    });

    expect(res).toEqual({ hits: [], page: 1, limit: 20, total: 0 });
  });

  it('treats a missing count row as 0 total', async () => {
    mocks.poolScript.push({ rows: [] });

    const res = await searchMessages(mocks.deps, ADOPTER_PRINCIPAL, {
      query: 'unfindable',
      page: 1,
      limit: 20,
    });

    expect(res).toEqual({ hits: [], page: 1, limit: 20, total: 0 });
  });

  it('defaults an unset page to 1', async () => {
    mocks.poolScript.push({ rows: [{ total: '0' }] });

    const res = await searchMessages(mocks.deps, ADOPTER_PRINCIPAL, {
      query: 'cat',
      page: 0,
      limit: 20,
    });

    expect(res.page).toBe(1);
  });

  it('returns a flat list of matching messages', async () => {
    // SELECT COUNT(*) — total
    mocks.poolScript.push({ rows: [{ total: '1' }] });
    // The hits SELECT — one matching message row
    mocks.poolScript.push({
      rows: [
        messageRowFixture({
          message_id: 'msg-9',
          sender_id: 'usr-rescue',
          content: 'About that adoption',
          created_at: new Date('2026-06-01T00:30:00Z'),
        }),
      ],
    });
    // Reactions lookup for the matching message id
    mocks.poolScript.push({ rows: [] });

    const res = await searchMessages(mocks.deps, ADOPTER_PRINCIPAL, {
      query: 'adoption',
      page: 1,
      limit: 20,
    });

    expect(res.total).toBe(1);
    expect(res.hits).toHaveLength(1);
    expect(res.hits[0].messageId).toBe('msg-9');
    expect(res.hits[0].body).toBe('About that adoption');
  });

  it('respects an optional chat_id filter (binds it as a param)', async () => {
    mocks.poolScript.push({ rows: [{ total: '0' }] });

    await searchMessages(mocks.deps, ADOPTER_PRINCIPAL, {
      query: 'cat',
      page: 1,
      limit: 20,
      chatId: 'chat-1',
    });

    const countCall = mocks.poolMock.query.mock.calls.find(
      ([sql]) => typeof sql === 'string' && sql.includes('COUNT(*)::text AS total')
    );
    expect(countCall).toBeDefined();
    const params = countCall![1] as unknown[];
    // 'english', query, principal.userId, chatId
    expect(params).toEqual(['english', 'cat', 'usr-adopter', 'chat-1']);
  });

  it('passes pagination params through correctly', async () => {
    mocks.poolScript.push({ rows: [{ total: '5' }] });
    mocks.poolScript.push({ rows: [] });

    await searchMessages(mocks.deps, ADOPTER_PRINCIPAL, {
      query: 'cat',
      page: 2,
      limit: 10,
    });

    const hitsCall = mocks.poolMock.query.mock.calls.find(
      ([sql]) => typeof sql === 'string' && sql.includes('SELECT m.*')
    );
    expect(hitsCall).toBeDefined();
    const params = hitsCall![1] as unknown[];
    expect(params[params.length - 2]).toBe(10); // limit
    expect(params[params.length - 1]).toBe(10); // offset = (page-1)*limit
  });
});

// --- getChatUnreadCount ---------------------------------------------

describe('getChatUnreadCount', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('rejects missing chat_id', async () => {
    await expect(
      getChatUnreadCount(mocks.deps, ADOPTER_PRINCIPAL, { chatId: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects principals without chat.read', async () => {
    await expect(
      getChatUnreadCount(mocks.deps, UNPRIVILEGED_PRINCIPAL, { chatId: 'chat-1' })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('returns NOT_FOUND (no enumeration) when caller is not a participant', async () => {
    // isParticipantOrAdmin SELECT returns no rows.
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await expect(
      getChatUnreadCount(mocks.deps, ADOPTER_PRINCIPAL, { chatId: 'chat-1' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('returns the unread count for a participant', async () => {
    // Participant check passes
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [{ chat_participant_id: 'p-1' }],
    });
    // COUNT query
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ count: '5' }] });

    const res = await getChatUnreadCount(mocks.deps, ADOPTER_PRINCIPAL, { chatId: 'chat-1' });
    expect(res.unreadCount).toBe(5);

    // Confirm the binding: $1 = chatId, $2 = principal.userId.
    const countCall = mocks.poolMock.query.mock.calls[1] as [string, unknown[]];
    expect(countCall[1]).toEqual(['chat-1', 'usr-adopter']);
  });

  it('returns 0 when no unread messages', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [{ chat_participant_id: 'p-1' }],
    });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ count: '0' }] });
    const res = await getChatUnreadCount(mocks.deps, ADOPTER_PRINCIPAL, { chatId: 'chat-1' });
    expect(res.unreadCount).toBe(0);
  });
});

describe('HandlerError', () => {
  it('exposes the code on the error', () => {
    const err = new HandlerError('NOT_FOUND', 'gone');
    expect(err.code).toBe('NOT_FOUND');
    expect(err.message).toBe('gone');
  });
});

// --- deleteMessage --------------------------------------------------

describe('deleteMessage', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('rejects missing message_id', async () => {
    await expect(
      deleteMessage(mocks.deps, ADOPTER_PRINCIPAL, { messageId: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('returns NOT_FOUND for non-existent message', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await expect(
      deleteMessage(mocks.deps, ADOPTER_PRINCIPAL, { messageId: 'missing' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it("rejects when a non-sender tries to delete someone else's message", async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [messageRowFixture({ sender_id: 'usr-someone-else' })],
    });

    await expect(
      deleteMessage(mocks.deps, ADOPTER_PRINCIPAL, { messageId: 'msg-1' })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('lets the sender soft-delete their own message and publishes chat.messageDeleted', async () => {
    // existing row → sender owns it, not yet deleted
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [messageRowFixture({ sender_id: 'usr-adopter' })],
    });
    // ensureChatWritable → active chat
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ status: 'active', deleted_at: null }] });
    // Inside withTransaction: UPDATE returning, SELECT participants
    mocks.clientScript.push({ rows: [messageRowFixture({ deleted_at: new Date() })] });
    mocks.clientScript.push({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });
    // After commit: reactions lookup
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });

    const res = await deleteMessage(mocks.deps, ADOPTER_PRINCIPAL, { messageId: 'msg-1' });
    expect(res.message?.deletedAt).toBeDefined();
    expect(mocks.natsMock.publish.mock.calls[0][0]).toBe('chat.messageDeleted');
  });

  it('rejects a sender deleting their message in a closed (archived) chat', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [messageRowFixture({ sender_id: 'usr-adopter' })],
    });
    // ensureChatWritable → archived chat
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [{ status: 'archived', deleted_at: null }],
    });

    await expect(
      deleteMessage(mocks.deps, ADOPTER_PRINCIPAL, { messageId: 'msg-1' })
    ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('lets a delete:any moderator delete a message in a closed chat', async () => {
    const moderator: Principal = {
      userId: 'usr-mod' as UserId,
      roles: ['moderator'],
      permissions: ['chat.message.delete:any' as Permission],
    };
    // existing row → owned by someone else, not yet deleted
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [messageRowFixture({ sender_id: 'usr-adopter' })],
    });
    // No ensureChatWritable lookup happens for delete:any — straight to tx.
    mocks.clientScript.push({ rows: [messageRowFixture({ deleted_at: new Date() })] });
    mocks.clientScript.push({ rows: [{ participant_id: 'usr-adopter' }] });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] }); // reactions

    const res = await deleteMessage(mocks.deps, moderator, { messageId: 'msg-1' });
    expect(res.message?.deletedAt).toBeDefined();
    expect(mocks.natsMock.publish.mock.calls[0][0]).toBe('chat.messageDeleted');
  });

  it('is idempotent on an already-deleted row (no write, no publish)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [
        messageRowFixture({
          sender_id: 'usr-adopter',
          deleted_at: new Date('2026-05-01T00:00:00Z'),
        }),
      ],
    });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] }); // reactions
    const res = await deleteMessage(mocks.deps, ADOPTER_PRINCIPAL, { messageId: 'msg-1' });
    expect(res.message?.deletedAt).toBeDefined();
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });
});

// --- getChat --------------------------------------------------------

describe('getChat', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('rejects missing chat_id', async () => {
    await expect(getChat(mocks.deps, ADOPTER_PRINCIPAL, { chatId: '' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('rejects principals without chat.read', async () => {
    await expect(
      getChat(mocks.deps, UNPRIVILEGED_PRINCIPAL, { chatId: 'chat-1' })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('returns NOT_FOUND (no enumeration) for non-participants', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await expect(
      getChat(mocks.deps, ADOPTER_PRINCIPAL, { chatId: 'chat-1' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('returns NOT_FOUND when the row is soft-deleted or missing', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ chat_participant_id: 'p-1' }] });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await expect(
      getChat(mocks.deps, ADOPTER_PRINCIPAL, { chatId: 'chat-1' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('returns the chat for a participant + populates last message preview', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ chat_participant_id: 'p-1' }] });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [chatRowFixture()] });
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [
        {
          content: 'Hi there',
          sender_id: 'usr-rescue',
          created_at: new Date('2026-06-05T12:00:00Z'),
        },
      ],
    });

    const res = await getChat(mocks.deps, ADOPTER_PRINCIPAL, { chatId: 'chat-1' });
    expect(res.chat?.chatId).toBe('chat-1');
    expect(res.chat?.participantUserIds).toEqual(['usr-adopter', 'usr-rescue']);
    expect(res.chat?.lastMessagePreview).toBe('Hi there');
  });
});

// --- deleteChat -----------------------------------------------------

describe('deleteChat', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('rejects missing chat_id', async () => {
    await expect(deleteChat(mocks.deps, ADOPTER_PRINCIPAL, { chatId: '' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('rejects principals without chat.read', async () => {
    await expect(
      deleteChat(mocks.deps, UNPRIVILEGED_PRINCIPAL, { chatId: 'chat-1' })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('returns NOT_FOUND when the chat row is gone', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await expect(
      deleteChat(mocks.deps, ADOPTER_PRINCIPAL, { chatId: 'chat-1' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('returns NOT_FOUND (no enumeration) when a non-privileged, non-participant caller tries to delete', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [chatRowFixture()] }); // chat exists
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] }); // not a participant
    await expect(
      deleteChat(mocks.deps, ADOPTER_PRINCIPAL, { chatId: 'chat-1' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  // ADS-923: an adopter participant must not be able to erase the whole
  // chat, even though they hold chats.read and are a genuine participant.
  it('rejects an adopter participant with PERMISSION_DENIED (cannot erase shared evidence)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [chatRowFixture()] }); // chat exists
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ chat_participant_id: 'p-1' }] }); // is a participant
    await expect(
      deleteChat(mocks.deps, ADOPTER_PRINCIPAL, { chatId: 'chat-1' })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(mocks.clientMock.query).not.toHaveBeenCalled();
  });

  it('rejects rescue staff from a different rescue than the chat (NOT_FOUND, non-participant)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [chatRowFixture()] }); // chat exists
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] }); // not a participant either
    await expect(
      deleteChat(mocks.deps, OTHER_RESCUE_STAFF_PRINCIPAL, { chatId: 'chat-1' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('is idempotent on an already-deleted chat (no write, no publish)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [{ ...chatRowFixture(), deleted_at: new Date('2026-06-05T12:00:00Z') }],
    });
    // chatRowToProto helpers
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });

    const res = await deleteChat(mocks.deps, MODERATOR_PRINCIPAL, { chatId: 'chat-1' });
    expect(res.chat?.chatId).toBe('chat-1');
    expect(mocks.clientMock.query).not.toHaveBeenCalled();
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('rescue staff of the chat’s own rescue can soft-delete and publish chat.deleted', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [{ ...chatRowFixture(), deleted_at: null }],
    });
    // Inside withTransaction: UPDATE returning + participants
    mocks.clientScript.push({ rows: [chatRowFixture()] });
    mocks.clientScript.push({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });
    // After commit chatRowToProto helpers
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });

    const res = await deleteChat(mocks.deps, RESCUE_STAFF_PRINCIPAL, {
      chatId: 'chat-1',
      reason: 'cleanup',
    });
    expect(res.chat?.chatId).toBe('chat-1');
    expect(mocks.natsMock.publish).toHaveBeenCalledTimes(1);
    expect(mocks.natsMock.publish.mock.calls[0][0]).toBe('chat.deleted');
    const rawData = mocks.natsMock.publish.mock.calls[0][1];
    const dataStr =
      rawData instanceof Uint8Array ? new TextDecoder().decode(rawData) : String(rawData);
    const envelope = JSON.parse(dataStr) as {
      payload: { reason: string | null; participantUserIds: string[] };
    };
    expect(envelope.payload.reason).toBe('cleanup');
    expect(envelope.payload.participantUserIds).toEqual(['usr-adopter', 'usr-rescue']);
  });

  it('denies rescue_staff of the chat rescue who lacks chats.update (role name alone is not enough)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [{ ...chatRowFixture(), deleted_at: null }],
    });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] }); // not a participant
    await expect(
      deleteChat(mocks.deps, RESTRICTED_RESCUE_STAFF_PRINCIPAL, { chatId: 'chat-1' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('tells a participant who lacks chats.update the real reason (PERMISSION_DENIED)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [{ ...chatRowFixture(), deleted_at: null }],
    });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ ok: 1 }] }); // participant
    await expect(
      deleteChat(mocks.deps, RESTRICTED_RESCUE_STAFF_PRINCIPAL, { chatId: 'chat-1' })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(mocks.clientMock.query).not.toHaveBeenCalled();
  });

  it('allows a custom role (not named rescue_staff) holding chats.update in the chat rescue', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [{ ...chatRowFixture(), deleted_at: null }],
    });
    mocks.clientScript.push({ rows: [chatRowFixture()] });
    mocks.clientScript.push({ rows: [{ participant_id: 'usr-adopter' }] });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ participant_id: 'usr-adopter' }] });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });

    const res = await deleteChat(mocks.deps, CUSTOM_ROLE_PRINCIPAL, { chatId: 'chat-1' });
    expect(res.chat?.chatId).toBe('chat-1');
    expect(mocks.natsMock.publish).toHaveBeenCalledTimes(1);
  });

  it('denies a chats.update holder from a different rescue (tenant scope still enforced)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [{ ...chatRowFixture(), deleted_at: null }],
    });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] }); // not a participant
    await expect(
      deleteChat(mocks.deps, OTHER_RESCUE_UPDATER_PRINCIPAL, { chatId: 'chat-1' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('denies a moderator whose chat.moderate:any grant was removed', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [{ ...chatRowFixture(), deleted_at: null }],
    });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await expect(
      deleteChat(mocks.deps, STRIPPED_MODERATOR_PRINCIPAL, { chatId: 'chat-1' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('allows super_admin without any explicit grant', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [{ ...chatRowFixture(), deleted_at: null }],
    });
    mocks.clientScript.push({ rows: [chatRowFixture()] });
    mocks.clientScript.push({ rows: [{ participant_id: 'usr-adopter' }] });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ participant_id: 'usr-adopter' }] });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    const res = await deleteChat(mocks.deps, SUPER_ADMIN_PRINCIPAL, { chatId: 'chat-1' });
    expect(res.chat?.chatId).toBe('chat-1');
  });

  it('a moderator can soft-delete a chat they are not a participant of', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [{ ...chatRowFixture(), deleted_at: null }],
    });
    mocks.clientScript.push({ rows: [chatRowFixture()] });
    mocks.clientScript.push({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });

    const res = await deleteChat(mocks.deps, MODERATOR_PRINCIPAL, { chatId: 'chat-1' });
    expect(res.chat?.chatId).toBe('chat-1');
    expect(mocks.natsMock.publish).toHaveBeenCalledTimes(1);
  });
});

describe('updateChatStatus', () => {
  const LOCKED = ChatV1.ChatStatus.CHAT_STATUS_LOCKED;
  const ACTIVE = ChatV1.ChatStatus.CHAT_STATUS_ACTIVE;
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('rejects missing chat_id', async () => {
    await expect(
      updateChatStatus(mocks.deps, MODERATOR_PRINCIPAL, { chatId: '', status: LOCKED })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects an unspecified status', async () => {
    await expect(
      updateChatStatus(mocks.deps, MODERATOR_PRINCIPAL, {
        chatId: 'chat-1',
        status: ChatV1.ChatStatus.CHAT_STATUS_UNSPECIFIED,
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects principals without chats.read', async () => {
    await expect(
      updateChatStatus(mocks.deps, UNPRIVILEGED_PRINCIPAL, { chatId: 'chat-1', status: LOCKED })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('returns NOT_FOUND when the chat row is gone', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await expect(
      updateChatStatus(mocks.deps, MODERATOR_PRINCIPAL, { chatId: 'chat-1', status: LOCKED })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('rejects an adopter participant (cannot lock a shared thread)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [chatRowFixture()] }); // chat exists
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ chat_participant_id: 'p-1' }] }); // participant
    await expect(
      updateChatStatus(mocks.deps, ADOPTER_PRINCIPAL, { chatId: 'chat-1', status: LOCKED })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(mocks.clientMock.query).not.toHaveBeenCalled();
  });

  it('denies rescue_staff of the chat rescue who lacks chats.update', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [chatRowFixture()] });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ ok: 1 }] }); // participant
    await expect(
      updateChatStatus(mocks.deps, RESTRICTED_RESCUE_STAFF_PRINCIPAL, {
        chatId: 'chat-1',
        status: LOCKED,
      })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(mocks.clientMock.query).not.toHaveBeenCalled();
  });

  it('lets rescue staff holding chats.update lock a chat of their rescue', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [chatRowFixture({ status: 'active' })] });
    mocks.clientScript.push({ rows: [chatRowFixture({ status: 'locked' })] });
    mocks.clientScript.push({ rows: [{ participant_id: 'usr-adopter' }] });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ participant_id: 'usr-adopter' }] });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    const res = await updateChatStatus(mocks.deps, RESCUE_STAFF_PRINCIPAL, {
      chatId: 'chat-1',
      status: LOCKED,
    });
    expect(res.chat?.status).toBe(LOCKED);
  });

  it('lets a custom role (not named rescue_staff) holding chats.update lock a chat', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [chatRowFixture({ status: 'active' })] });
    mocks.clientScript.push({ rows: [chatRowFixture({ status: 'locked' })] });
    mocks.clientScript.push({ rows: [{ participant_id: 'usr-adopter' }] });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ participant_id: 'usr-adopter' }] });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    const res = await updateChatStatus(mocks.deps, CUSTOM_ROLE_PRINCIPAL, {
      chatId: 'chat-1',
      status: LOCKED,
    });
    expect(res.chat?.status).toBe(LOCKED);
  });

  it('denies a chats.update holder from a different rescue', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [chatRowFixture()] });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] }); // not a participant
    await expect(
      updateChatStatus(mocks.deps, OTHER_RESCUE_UPDATER_PRINCIPAL, {
        chatId: 'chat-1',
        status: LOCKED,
      })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('denies a moderator whose chat.moderate:any grant was removed', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [chatRowFixture()] });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await expect(
      updateChatStatus(mocks.deps, STRIPPED_MODERATOR_PRINCIPAL, {
        chatId: 'chat-1',
        status: LOCKED,
      })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('is idempotent when already in the requested status (no write, no publish)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [chatRowFixture({ status: 'locked' })] });
    // chatRowToProto helpers
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ participant_id: 'usr-adopter' }] });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });

    const res = await updateChatStatus(mocks.deps, MODERATOR_PRINCIPAL, {
      chatId: 'chat-1',
      status: LOCKED,
    });
    expect(res.chat?.status).toBe(LOCKED);
    expect(mocks.clientMock.query).not.toHaveBeenCalled();
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('a moderator locks the chat and publishes chat.statusChanged', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [chatRowFixture({ status: 'active' })] });
    // withTransaction: UPDATE returning + participants
    mocks.clientScript.push({ rows: [chatRowFixture({ status: 'locked' })] });
    mocks.clientScript.push({ rows: [{ participant_id: 'usr-adopter' }] });
    // After commit, chatRowToProto helpers
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ participant_id: 'usr-adopter' }] });
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });

    const res = await updateChatStatus(mocks.deps, MODERATOR_PRINCIPAL, {
      chatId: 'chat-1',
      status: LOCKED,
    });
    expect(res.chat?.status).toBe(LOCKED);
    expect(mocks.natsMock.publish).toHaveBeenCalledTimes(1);
    expect(mocks.natsMock.publish.mock.calls[0][0]).toBe('chat.statusChanged');
  });

  it('gives a status that flips back and forth a fresh event id each time', async () => {
    // JetStream drops a repeated Nats-Msg-Id inside its dedupe window, so
    // locking, unlocking and locking again must not reuse an id.
    const flip = async (from: string, to: string, status: ChatV1.ChatStatus): Promise<void> => {
      mocks.poolMock.query.mockResolvedValueOnce({ rows: [chatRowFixture({ status: from })] });
      mocks.clientScript.push({ rows: [chatRowFixture({ status: to })] });
      mocks.clientScript.push({ rows: [{ participant_id: 'usr-adopter' }] });
      mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ participant_id: 'usr-adopter' }] });
      mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
      await updateChatStatus(mocks.deps, MODERATOR_PRINCIPAL, { chatId: 'chat-1', status });
    };

    await flip('active', 'locked', LOCKED);
    await flip('locked', 'active', ACTIVE);
    await flip('active', 'locked', LOCKED);

    const msgIds = (
      mocks.natsMock.publish.mock.calls as Array<[string, Uint8Array, { msgID?: string }?]>
    ).map(call => call[2]?.msgID);
    expect(msgIds).toHaveLength(3);
    expect(new Set(msgIds).size).toBe(3);
  });
});

describe('getChatStats', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('rejects a principal with no chat permission', async () => {
    await expect(getChatStats(mocks.deps, UNPRIVILEGED_PRINCIPAL, {})).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('rejects a plain participant (chats.read but no staff/admin role)', async () => {
    await expect(getChatStats(mocks.deps, ADOPTER_PRINCIPAL, {})).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
  });

  it('denies rescue_staff (even of a rescue) without chat.moderate:any', async () => {
    await expect(getChatStats(mocks.deps, RESCUE_STAFF_PRINCIPAL, {})).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('denies a moderator whose chat.moderate:any grant was removed', async () => {
    await expect(getChatStats(mocks.deps, STRIPPED_MODERATOR_PRINCIPAL, {})).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('allows a custom role holding chat.moderate:any', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [{ total_chats: '1', active_chats: '1', total_messages: '2' }],
    });
    const res = await getChatStats(mocks.deps, CUSTOM_PLATFORM_PRINCIPAL, {});
    expect(res.totalChats).toBe(1);
  });

  it('returns aggregate counts and the average for a moderator', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [{ total_chats: '10', active_chats: '7', total_messages: '42' }],
    });
    const res = await getChatStats(mocks.deps, MODERATOR_PRINCIPAL, {});
    expect(res).toEqual({
      totalChats: 10,
      totalMessages: 42,
      activeChats: 7,
      averageMessagesPerChat: 4.2,
    });
  });

  it('reports a zero average when there are no chats', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [{ total_chats: '0', active_chats: '0', total_messages: '0' }],
    });
    const res = await getChatStats(mocks.deps, MODERATOR_PRINCIPAL, {});
    expect(res.averageMessagesPerChat).toBe(0);
  });
});

// --- AdminListChats -------------------------------------------------

describe('adminListChats', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  const scriptOneChat = (total = '1') => {
    // page SELECT, COUNT, then chatRowToProto → participants + last message
    mocks.poolScript.push({ rows: [chatRowFixture()] });
    mocks.poolScript.push({ rows: [{ total }] });
    mocks.poolScript.push({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });
    mocks.poolScript.push({ rows: [] });
  };

  it('rejects a principal with no chat permission', async () => {
    await expect(
      adminListChats(mocks.deps, UNPRIVILEGED_PRINCIPAL, { page: 1, limit: 20 })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('rejects a plain participant (chats.read but no staff/admin role)', async () => {
    await expect(
      adminListChats(mocks.deps, ADOPTER_PRINCIPAL, { page: 1, limit: 20 })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
  });

  it('lists chats the moderator takes no part in, with a total', async () => {
    scriptOneChat('7');

    const res = await adminListChats(mocks.deps, MODERATOR_PRINCIPAL, { page: 1, limit: 20 });

    expect(res.chats.map(c => c.chatId)).toEqual(['chat-1']);
    expect(res.chats[0].participantUserIds).toEqual(['usr-adopter', 'usr-rescue']);
    expect(res).toMatchObject({ total: 7, page: 1, limit: 20 });
    const pageSql = mocks.poolMock.query.mock.calls[0][0] as string;
    expect(pageSql).not.toContain('chat_participants');
    expect(mocks.poolMock.query.mock.calls[0][1]).not.toContain('usr-moderator');
  });

  it('pages with LIMIT/OFFSET', async () => {
    scriptOneChat();

    await adminListChats(mocks.deps, MODERATOR_PRINCIPAL, { page: 3, limit: 10 });

    const pageParams = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    expect(pageParams.slice(-2)).toEqual([10, 20]);
  });

  it('starts at the first page when no page is given', async () => {
    scriptOneChat();

    const res = await adminListChats(mocks.deps, MODERATOR_PRINCIPAL, { page: 0, limit: 10 });

    expect(res.page).toBe(1);
    const pageParams = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    expect(pageParams.slice(-2)).toEqual([10, 0]);
  });

  it('filters by status', async () => {
    scriptOneChat();

    await adminListChats(mocks.deps, MODERATOR_PRINCIPAL, {
      page: 1,
      limit: 20,
      status: ChatV1.ChatStatus.CHAT_STATUS_ARCHIVED,
    });

    const [pageSql, pageParams] = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    const [countSql, countParams] = mocks.poolMock.query.mock.calls[1] as [string, unknown[]];
    expect(pageSql).toContain('c.status =');
    expect(pageParams).toContain('archived');
    expect(countSql).toContain('c.status =');
    expect(countParams).toContain('archived');
  });

  it('filters by message text', async () => {
    scriptOneChat();

    await adminListChats(mocks.deps, MODERATOR_PRINCIPAL, {
      page: 1,
      limit: 20,
      query: '  vet visit ',
    });

    const [pageSql, pageParams] = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    expect(pageSql).toContain('search_vector');
    expect(pageParams).toContain('vet visit');
  });

  it('treats a blank query as no filter', async () => {
    scriptOneChat();

    await adminListChats(mocks.deps, MODERATOR_PRINCIPAL, { page: 1, limit: 20, query: '   ' });

    expect(mocks.poolMock.query.mock.calls[0][0]).not.toContain('search_vector');
  });

  it('rejects an over-long query', async () => {
    await expect(
      adminListChats(mocks.deps, MODERATOR_PRINCIPAL, {
        page: 1,
        limit: 20,
        query: 'x'.repeat(101),
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });
});

describe('platform staff reading chats they are not in', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('lets a moderator open any chat', async () => {
    mocks.poolScript.push({ rows: [chatRowFixture()] });
    mocks.poolScript.push({ rows: [{ participant_id: 'usr-adopter' }] });
    mocks.poolScript.push({ rows: [] });

    const res = await getChat(mocks.deps, MODERATOR_PRINCIPAL, { chatId: 'chat-1' });

    expect(res.chat?.chatId).toBe('chat-1');
  });

  it("lets a moderator read any chat's messages", async () => {
    mocks.poolScript.push({ rows: [messageRowFixture()] });
    mocks.poolScript.push({ rows: [] });

    const res = await listMessages(mocks.deps, MODERATOR_PRINCIPAL, { chatId: 'chat-1', limit: 0 });

    expect(res.messages.map(m => m.messageId)).toEqual(['msg-1']);
  });

  it('does not let a moderator post into a chat they are not in', async () => {
    const moderatorWhoCanSend: Principal = {
      ...MODERATOR_PRINCIPAL,
      permissions: [...MODERATOR_PRINCIPAL.permissions, 'messages.create' as Permission],
    };
    mocks.poolScript.push({ rows: [] });

    await expect(sendMessage(mocks.deps, moderatorWhoCanSend, BASE_SEND)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });
});

// --- Pet enquiries: the rescue's shared inbox -----------------------

describe('pet enquiries as a shared rescue inbox', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });

  const RESCUE_ID = '00000000-0000-0000-0000-000000000000';

  const decodePayload = (call: unknown[]): { participantUserIds: string[] } => {
    const raw = call[1];
    const text = raw instanceof Uint8Array ? new TextDecoder().decode(raw) : String(raw);
    return (JSON.parse(text) as { payload: { participantUserIds: string[] } }).payload;
  };

  it("checks chat access against the caller's rescue as well as membership", async () => {
    mocks.poolScript.push({ rows: [{ ok: 1 }] });
    mocks.poolScript.push({ rows: [] });

    await listMessages(mocks.deps, RESCUE_STAFF_PRINCIPAL, { chatId: 'chat-1', limit: 0 });

    const [accessSql, accessParams] = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    expect(accessSql).toContain('application_id IS NULL');
    expect(accessParams).toEqual(['chat-1', 'usr-staff', RESCUE_ID]);
  });

  it('gives a caller with no rescue only membership-based access', async () => {
    mocks.poolScript.push({ rows: [] });

    await expect(
      listMessages(mocks.deps, ADOPTER_PRINCIPAL, { chatId: 'chat-1', limit: 0 })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });

    const [, accessParams] = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    expect(accessParams).toEqual(['chat-1', 'usr-adopter', null]);
  });

  it("lists the rescue's pet enquiries to its staff", async () => {
    mocks.poolScript.push({ rows: [chatRowFixture({ application_id: null, pet_id: 'pet-1' })] });

    const res = await listChats(mocks.deps, RESCUE_STAFF_PRINCIPAL, {
      limit: 0,
      unreadOnly: false,
    });

    const [listSql, listParams] = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    expect(listSql).toContain('application_id IS NULL');
    expect(listParams.slice(0, 2)).toEqual(['usr-staff', RESCUE_ID]);
    expect(res.chats?.[0]).toMatchObject({ petId: 'pet-1', rescueId: RESCUE_ID });
  });

  it('delivers a message in an enquiry to every staff member of the rescue', async () => {
    const rescueStaffIds = vi.fn().mockResolvedValue(['usr-staff', 'usr-staff-2']);
    // access, then the writable check (which also says what kind of chat it is)
    mocks.poolScript.push({ rows: [{ ok: 1 }] });
    mocks.poolScript.push({
      rows: [
        {
          status: 'active',
          deleted_at: null,
          application_id: null,
          pet_id: 'pet-1',
          rescue_id: 'rsc-1',
        },
      ],
    });
    mocks.clientScript.push({ rows: [messageRowFixture()] });
    mocks.clientScript.push({ rows: [] });
    mocks.clientScript.push({ rows: [{ participant_id: 'usr-adopter' }] });

    await sendMessage({ ...mocks.deps, rescueStaffIds }, ADOPTER_PRINCIPAL, {
      chatId: 'chat-1',
      body: 'Is she good with cats?',
      attachments: [],
    });

    expect(rescueStaffIds).toHaveBeenCalledWith('rsc-1');
    expect(decodePayload(mocks.natsMock.publish.mock.calls[0]).participantUserIds).toEqual([
      'usr-adopter',
      'usr-staff',
      'usr-staff-2',
    ]);
  });

  it('still sends an enquiry message when the staff lookup fails', async () => {
    const rescueStaffIds = vi.fn().mockRejectedValue(new Error('rescue unavailable'));
    mocks.poolScript.push({ rows: [{ ok: 1 }] });
    mocks.poolScript.push({
      rows: [
        {
          status: 'active',
          deleted_at: null,
          application_id: null,
          pet_id: 'pet-1',
          rescue_id: 'rsc-1',
        },
      ],
    });
    mocks.clientScript.push({ rows: [messageRowFixture()] });
    mocks.clientScript.push({ rows: [] });
    mocks.clientScript.push({ rows: [{ participant_id: 'usr-adopter' }] });

    const res = await sendMessage({ ...mocks.deps, rescueStaffIds }, ADOPTER_PRINCIPAL, {
      chatId: 'chat-1',
      body: 'Is she good with cats?',
      attachments: [],
    });

    expect(res.message?.messageId).toBe('msg-1');
    expect(decodePayload(mocks.natsMock.publish.mock.calls[0]).participantUserIds).toEqual([
      'usr-adopter',
    ]);
  });

  it('lets the rescue’s staff use its rescue-inbox application chats', async () => {
    mocks.poolScript.push({ rows: [{ ok: 1 }] });
    mocks.poolScript.push({ rows: [] });

    await listMessages(mocks.deps, RESCUE_STAFF_PRINCIPAL, { chatId: 'chat-1', limit: 0 });

    const [accessSql, accessParams] = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    expect(accessSql).toContain('c.rescue_inbox');
    expect(accessParams).toEqual(['chat-1', 'usr-staff', RESCUE_ID]);
  });

  it('lists the rescue’s rescue-inbox application chats to its staff', async () => {
    mocks.poolScript.push({ rows: [chatRowFixture()] });

    await listChats(mocks.deps, RESCUE_STAFF_PRINCIPAL, { limit: 0, unreadOnly: false });

    const [listSql, listParams] = mocks.poolMock.query.mock.calls[0] as [string, unknown[]];
    expect(listSql).toContain('c.rescue_inbox');
    expect(listParams.slice(0, 2)).toEqual(['usr-staff', RESCUE_ID]);
  });

  it('delivers a message in a rescue-inbox application chat to every staff member of the rescue', async () => {
    const rescueStaffIds = vi.fn().mockResolvedValue(['usr-staff', 'usr-staff-2']);
    mocks.poolScript.push({ rows: [{ ok: 1 }] });
    mocks.poolScript.push({
      rows: [
        {
          status: 'active',
          deleted_at: null,
          application_id: 'app-1',
          pet_id: null,
          rescue_id: 'rsc-1',
          rescue_inbox: true,
        },
      ],
    });
    mocks.clientScript.push({ rows: [messageRowFixture()] });
    mocks.clientScript.push({ rows: [] });
    mocks.clientScript.push({ rows: [{ participant_id: 'usr-adopter' }] });

    await sendMessage({ ...mocks.deps, rescueStaffIds }, ADOPTER_PRINCIPAL, {
      chatId: 'chat-1',
      body: 'We are finding the first week hard',
      attachments: [],
    });

    expect(rescueStaffIds).toHaveBeenCalledWith('rsc-1');
    expect(decodePayload(mocks.natsMock.publish.mock.calls[0]).participantUserIds).toEqual([
      'usr-adopter',
      'usr-staff',
      'usr-staff-2',
    ]);
  });

  it('keeps application chats between their participants', async () => {
    const rescueStaffIds = vi.fn().mockResolvedValue(['usr-staff']);
    mocks.poolScript.push({ rows: [{ ok: 1 }] });
    mocks.poolScript.push({
      rows: [
        {
          status: 'active',
          deleted_at: null,
          application_id: 'app-1',
          pet_id: null,
          rescue_id: 'rsc-1',
        },
      ],
    });
    mocks.clientScript.push({ rows: [messageRowFixture()] });
    mocks.clientScript.push({ rows: [] });
    mocks.clientScript.push({
      rows: [{ participant_id: 'usr-adopter' }, { participant_id: 'usr-rescue' }],
    });

    await sendMessage({ ...mocks.deps, rescueStaffIds }, ADOPTER_PRINCIPAL, {
      chatId: 'chat-1',
      body: 'Hello',
      attachments: [],
    });

    expect(rescueStaffIds).not.toHaveBeenCalled();
    expect(decodePayload(mocks.natsMock.publish.mock.calls[0]).participantUserIds).toEqual([
      'usr-adopter',
      'usr-rescue',
    ]);
  });
});
