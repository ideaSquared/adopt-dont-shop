import type { NatsConnection } from 'nats';
import type { Pool } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Principal } from '@adopt-dont-shop/authz';
import type { Permission, RescueId, UserId } from '@adopt-dont-shop/lib.types';
import { RescueV1 } from '@adopt-dont-shop/proto';

import type { HandlerDeps } from './handlers.js';
import type { PetsClient } from './pets-client.js';
import {
  acceptInvitation,
  cancelRescueInvitation,
  countFosterPlacements,
  createStaffMember,
  endFosterPlacement,
  getFosterPlacement,
  getInvitationByToken,
  getMyStaffMembership,
  listFosterPlacements,
  listRescueInvitations,
  listStaffMembers,
  makeCreateFosterPlacement,
  removeStaffMember,
  setStaffAdmin,
  updateStaffMember,
} from './staff-foster-handlers.js';

const RESCUE_ID = 'rsc-1';

const STAFF: Principal = {
  userId: 'usr-staff' as UserId,
  roles: ['rescue_staff'],
  permissions: [
    'staff.read' as Permission,
    'foster.create' as Permission,
    'foster.read' as Permission,
    'foster.update' as Permission,
  ],
  rescueId: RESCUE_ID as RescueId,
};

const STAFF_MANAGER: Principal = {
  userId: 'usr-admin' as UserId,
  roles: ['rescue_staff'],
  permissions: [
    'staff.create' as Permission,
    'staff.update' as Permission,
    'staff.delete' as Permission,
  ],
  rescueId: RESCUE_ID as RescueId,
};

// A rescue admin: holds the admin-only permission for its own rescue (derived by the gateway).
const RESCUE_ADMIN: Principal = {
  userId: 'usr-rescue-admin' as UserId,
  roles: ['rescue_staff'],
  permissions: ['staff.admin.manage' as Permission],
  rescueId: RESCUE_ID as RescueId,
};

const OTHER_RESCUE_ADMIN: Principal = {
  ...RESCUE_ADMIN,
  rescueId: 'rsc-other' as RescueId,
};

const UNPRIVILEGED: Principal = {
  userId: 'usr-nobody' as UserId,
  roles: ['adopter'],
  permissions: [],
};

const SUPER_ADMIN: Principal = {
  userId: 'usr-super' as UserId,
  roles: ['super_admin'],
  permissions: [],
};

// Platform admin (admin console) — no rescue-scoped staff.* perms, only the
// cross-rescue admin gate the admin StaffTab routes go through.
const ADMIN: Principal = {
  userId: 'usr-platform-admin' as UserId,
  roles: ['admin'],
  permissions: ['admin.security.manage' as Permission],
};

function makeClientQuery() {
  const script: Array<{ rows: unknown[] }> = [];
  const fn = vi.fn().mockImplementation(async (sql: string) => {
    if (
      sql === 'BEGIN' ||
      sql === 'COMMIT' ||
      sql === 'ROLLBACK' ||
      /pg_advisory_xact_lock/.test(sql)
    ) {
      return { rows: [] };
    }
    return script.shift() ?? { rows: [] };
  });
  return { fn, push: (rows: unknown[]) => script.push({ rows }) };
}

function makeMocks() {
  const c = makeClientQuery();
  const client = { query: c.fn, release: vi.fn() };
  const pool = { connect: vi.fn().mockResolvedValue(client), query: vi.fn() };
  pool.query.mockResolvedValue({ rows: [] });
  const natsPublish = vi.fn();
  // JetStream publish routes to the same spy so existing publish assertions
  // keep working; withTransaction now publishes via nats.jetstream().publish().
  const nats = { publish: natsPublish, jetstream: () => ({ publish: natsPublish }) };
  const deps: HandlerDeps = {
    pool: pool as unknown as Pool,
    nats: nats as unknown as NatsConnection,
  };
  return { deps, poolMock: pool, clientMock: client, clientScript: c.push, natsMock: nats };
}

// The decoded `{ id, payload }` envelopes published on `subject`.
function publishedOn(mocks: ReturnType<typeof makeMocks>, subject: string) {
  const decoder = new TextDecoder();
  return mocks.natsMock.publish.mock.calls
    .filter(([s]) => s === subject)
    .map(
      ([, data]) =>
        JSON.parse(decoder.decode(data as Uint8Array)) as {
          id: string;
          payload: Record<string, unknown>;
        }
    );
}

const staffRow = (overrides: Record<string, unknown> = {}) => ({
  staff_member_id: 'stf-1',
  user_id: 'usr-staff',
  rescue_id: RESCUE_ID,
  title: 'Volunteer',
  is_verified: true,
  verified_by: 'usr-admin',
  verified_at: new Date('2026-06-01T00:00:00Z'),
  added_by: 'usr-admin',
  added_at: new Date('2026-06-01T00:00:00Z'),
  created_at: new Date('2026-06-01T00:00:00Z'),
  updated_at: new Date('2026-06-01T00:00:00Z'),
  is_admin: false,
  ...overrides,
});

const invitationRow = (overrides: Record<string, unknown> = {}) => ({
  invitation_id: 'inv-1',
  email: 'invitee@example.com',
  rescue_id: RESCUE_ID,
  user_id: null,
  title: 'Volunteer',
  invited_by: 'usr-admin',
  expiration: new Date('2026-12-01T00:00:00Z'),
  used: false,
  created_at: new Date('2026-06-01T00:00:00Z'),
  role: 'rescue_staff',
  ...overrides,
});

const fosterRow = (overrides: Record<string, unknown> = {}) => ({
  placement_id: 'fp-1',
  rescue_id: RESCUE_ID,
  pet_id: 'pet-1',
  foster_user_id: 'usr-foster',
  start_date: new Date('2026-06-01T00:00:00Z'),
  end_date: null,
  status: 'active' as const,
  notes: null,
  created_at: new Date('2026-06-01T00:00:00Z'),
  updated_at: new Date('2026-06-01T00:00:00Z'),
  ...overrides,
});

// --- GetMyStaffMembership -------------------------------------------

describe('getMyStaffMembership (admin flag)', () => {
  it('reports whether the member is a rescue admin', async () => {
    const mocks = makeMocks();
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [staffRow({ is_admin: true })] });
    const res = await getMyStaffMembership(mocks.deps, STAFF, {});
    expect(res.staffMember?.isAdmin).toBe(true);
  });

  it('reports a non-admin member as not admin', async () => {
    const mocks = makeMocks();
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [staffRow()] });
    const res = await getMyStaffMembership(mocks.deps, STAFF, {});
    expect(res.staffMember?.isAdmin).toBe(false);
  });
});

describe('getMyStaffMembership', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });

  it('returns the calling user’s staff record', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [staffRow()] });
    const res = await getMyStaffMembership(mocks.deps, STAFF, {});
    expect(res.staffMember?.staffMemberId).toBe('stf-1');
    expect(res.staffMember?.rescueId).toBe(RESCUE_ID);
    expect(res.staffMember?.isVerified).toBe(true);
  });

  it('returns NOT_FOUND when the user is not staff anywhere', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await expect(getMyStaffMembership(mocks.deps, STAFF, {})).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

// --- ListStaffMembers -----------------------------------------------

describe('listStaffMembers', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });

  it('rejects callers without staff.read', async () => {
    await expect(
      listStaffMembers(mocks.deps, UNPRIVILEGED, { rescueId: RESCUE_ID })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('resolves the caller’s own rescue when rescue_id omitted (colleagues)', async () => {
    // 1: resolve my rescue. 2: list staff.
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ rescue_id: RESCUE_ID }] });
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [staffRow(), staffRow({ staff_member_id: 'stf-2', user_id: 'usr-2' })],
    });

    const res = await listStaffMembers(mocks.deps, STAFF, { rescueId: undefined });
    expect(res.staffMembers).toHaveLength(2);
    // The list query was parameterized on the resolved rescue id.
    expect(mocks.poolMock.query.mock.calls[1][1]).toEqual([RESCUE_ID]);
  });

  it('rejects listing a different rescue when caller is not a member', async () => {
    // membership check returns empty
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await expect(
      listStaffMembers(mocks.deps, STAFF, { rescueId: 'rsc-other' })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('super_admin can list any rescue without membership', async () => {
    // super_admin needs staff.read though — give it via roles? No, perms.
    const superWithRead: Principal = {
      ...SUPER_ADMIN,
      permissions: ['staff.read' as Permission],
    };
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [staffRow()] });
    const res = await listStaffMembers(mocks.deps, superWithRead, { rescueId: 'rsc-any' });
    expect(res.staffMembers).toHaveLength(1);
  });

  it('platform admin (admin.security.manage) lists any rescue without membership', async () => {
    // No membership lookup runs — the admin path goes straight to the list
    // query (asserted by the single query call on the resolved rescue id).
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [staffRow()] });
    const res = await listStaffMembers(mocks.deps, ADMIN, { rescueId: 'rsc-any' });
    expect(res.staffMembers).toHaveLength(1);
    expect(mocks.poolMock.query).toHaveBeenCalledTimes(1);
    expect(mocks.poolMock.query.mock.calls[0][1]).toEqual(['rsc-any']);
  });
});

// --- CreateStaffMember ------------------------------------------------

describe('createStaffMember', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });

  const baseReq = { rescueId: RESCUE_ID, userId: 'usr-new', title: 'Volunteer' };

  it('rejects missing rescue_id', async () => {
    await expect(
      createStaffMember(mocks.deps, ADMIN, { ...baseReq, rescueId: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects missing user_id', async () => {
    await expect(
      createStaffMember(mocks.deps, ADMIN, { ...baseReq, userId: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects callers without staff.create for the rescue', async () => {
    await expect(createStaffMember(mocks.deps, UNPRIVILEGED, baseReq)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('rejects rescue staff holding staff.create adding another user without consent', async () => {
    await expect(createStaffMember(mocks.deps, STAFF_MANAGER, baseReq)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    expect(mocks.clientMock.query).not.toHaveBeenCalled();
  });

  it('serialises membership creation per user before checking memberships', async () => {
    mocks.clientScript([]);
    mocks.clientScript([]);
    mocks.clientScript([staffRow({ user_id: 'usr-new' })]);

    await createStaffMember(mocks.deps, ADMIN, baseReq);

    const calls = mocks.clientMock.query.mock.calls
      .map(([sql, params]) => ({ sql: String(sql), params }))
      .filter(({ sql }) => sql !== 'BEGIN' && sql !== 'COMMIT');
    expect(calls[0].sql).toMatch(/pg_advisory_xact_lock/);
    expect(calls[0].params).toEqual([baseReq.userId]);
  });

  it('rejects a user who is already staff of another rescue', async () => {
    mocks.clientScript([]); // not yet in this rescue
    mocks.clientScript([staffRow({ user_id: 'usr-new', rescue_id: 'rsc-other' })]);
    await expect(createStaffMember(mocks.deps, ADMIN, baseReq)).rejects.toMatchObject({
      code: 'ALREADY_EXISTS',
    });
    expect(
      mocks.clientMock.query.mock.calls.some(([sql]) =>
        /INSERT INTO rescue\.staff_members/.test(String(sql))
      )
    ).toBe(false);
  });

  it('rejects a user who is already a staff member of the rescue', async () => {
    mocks.clientScript([staffRow({ user_id: 'usr-new' })]);
    await expect(createStaffMember(mocks.deps, ADMIN, baseReq)).rejects.toMatchObject({
      code: 'ALREADY_EXISTS',
    });
  });

  it('inserts a verified staff member + publishes rescue.staffMemberCreated', async () => {
    mocks.clientScript([]); // existing membership check → none
    mocks.clientScript([]); // other-rescue membership check → none
    mocks.clientScript([staffRow({ user_id: 'usr-new', title: 'Volunteer' })]); // insert

    const res = await createStaffMember(mocks.deps, ADMIN, baseReq);

    expect(res.staffMember?.userId).toBe('usr-new');
    expect(res.staffMember?.isVerified).toBe(true);
    expect(mocks.natsMock.publish.mock.calls[0][0]).toBe('rescue.staffMemberCreated');
  });

  it('audits the addition as rescue.actionTaken', async () => {
    mocks.clientScript([]);
    mocks.clientScript([]);
    mocks.clientScript([staffRow({ user_id: 'usr-new' })]);

    await createStaffMember(mocks.deps, ADMIN, baseReq);

    const [event] = publishedOn(mocks, 'rescue.actionTaken');
    expect(event.payload).toMatchObject({
      eventId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
      ),
      service: 'service.rescue',
      subject: 'rescue.actionTaken',
      aggregateType: 'staff_member',
      actorUserId: ADMIN.userId,
      action: 'create',
      outcome: 'success',
      payload: { rescueId: RESCUE_ID, userId: baseReq.userId },
    });
  });

  it('does not audit when the insert fails', async () => {
    mocks.clientScript([]);
    mocks.clientScript([]);
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      if (/INSERT INTO rescue\.staff_members/.test(sql)) {
        throw new Error('boom');
      }
      return { rows: [] };
    });

    await expect(createStaffMember(mocks.deps, ADMIN, baseReq)).rejects.toThrow('boom');
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });
});

// --- UpdateStaffMember ------------------------------------------------

describe('updateStaffMember', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });

  const baseReq = { rescueId: RESCUE_ID, userId: 'usr-staff', title: 'Lead Volunteer' };

  it('rejects missing rescue_id', async () => {
    await expect(
      updateStaffMember(mocks.deps, STAFF_MANAGER, { ...baseReq, rescueId: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects missing user_id', async () => {
    await expect(
      updateStaffMember(mocks.deps, STAFF_MANAGER, { ...baseReq, userId: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects callers without staff.update for the rescue', async () => {
    await expect(updateStaffMember(mocks.deps, UNPRIVILEGED, baseReq)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('returns NOT_FOUND when the membership does not exist', async () => {
    mocks.clientScript([]);
    await expect(updateStaffMember(mocks.deps, STAFF_MANAGER, baseReq)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('updates the title + publishes rescue.staffMemberUpdated', async () => {
    mocks.clientScript([staffRow()]); // existing
    mocks.clientScript([staffRow({ title: 'Lead Volunteer' })]); // update

    const res = await updateStaffMember(mocks.deps, STAFF_MANAGER, baseReq);

    expect(res.staffMember?.title).toBe('Lead Volunteer');
    expect(mocks.natsMock.publish.mock.calls[0][0]).toBe('rescue.staffMemberUpdated');
  });

  it('gives each update its own message ids so repeat updates are not de-duped', async () => {
    mocks.clientScript([staffRow()]);
    mocks.clientScript([staffRow({ title: 'Lead Volunteer', version: 1 })]);
    await updateStaffMember(mocks.deps, STAFF_MANAGER, baseReq);
    mocks.clientScript([staffRow()]);
    mocks.clientScript([staffRow({ title: 'Lead Volunteer', version: 2 })]);
    await updateStaffMember(mocks.deps, STAFF_MANAGER, baseReq);

    const ids = (subject: string) => publishedOn(mocks, subject).map(e => e.id);
    expect(new Set(ids('rescue.actionTaken')).size).toBe(2);
    const msgIds = mocks.natsMock.publish.mock.calls
      .filter(([s]) => s === 'rescue.staffMemberUpdated')
      .map(([, , opts]) => (opts as { msgID?: string }).msgID);
    expect(new Set(msgIds).size).toBe(2);
  });

  it('audits the update as rescue.actionTaken', async () => {
    mocks.clientScript([staffRow()]);
    mocks.clientScript([staffRow({ title: 'Lead Volunteer', version: 4 })]);

    await updateStaffMember(mocks.deps, STAFF_MANAGER, baseReq);

    const [event] = publishedOn(mocks, 'rescue.actionTaken');
    expect(event.id).toBe('rescue.actionTaken.update.stf-1.4');
    expect(event.payload).toMatchObject({
      eventId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
      ),
      aggregateType: 'staff_member',
      aggregateId: 'stf-1',
      actorUserId: STAFF_MANAGER.userId,
      action: 'update',
      outcome: 'success',
      payload: { rescueId: RESCUE_ID, userId: 'usr-staff', title: 'Lead Volunteer' },
    });
  });

  it('does not audit when the update fails', async () => {
    mocks.clientScript([staffRow()]);
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      if (/UPDATE rescue\.staff_members/.test(sql)) {
        throw new Error('boom');
      }
      return { rows: [staffRow()] };
    });

    await expect(updateStaffMember(mocks.deps, STAFF_MANAGER, baseReq)).rejects.toThrow('boom');
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });
});

// --- RemoveStaffMember ------------------------------------------------

describe('removeStaffMember', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });

  const baseReq = { rescueId: RESCUE_ID, userId: 'usr-staff' };

  it('rejects missing rescue_id', async () => {
    await expect(
      removeStaffMember(mocks.deps, STAFF_MANAGER, { ...baseReq, rescueId: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects missing user_id', async () => {
    await expect(
      removeStaffMember(mocks.deps, STAFF_MANAGER, { ...baseReq, userId: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects callers without staff.delete for the rescue', async () => {
    await expect(removeStaffMember(mocks.deps, UNPRIVILEGED, baseReq)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('returns NOT_FOUND when the membership does not exist or was already removed', async () => {
    mocks.clientScript([]);
    await expect(removeStaffMember(mocks.deps, STAFF_MANAGER, baseReq)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('soft-deletes the membership + publishes rescue.staffMemberRemoved', async () => {
    mocks.clientScript([staffRow()]); // existing
    mocks.clientScript([]); // UPDATE ... SET deleted_at

    const res = await removeStaffMember(mocks.deps, STAFF_MANAGER, baseReq);

    expect(res.removed).toBe(true);
    expect(mocks.natsMock.publish.mock.calls[0][0]).toBe('rescue.staffMemberRemoved');
  });

  describe('the last admin', () => {
    it('cannot be removed', async () => {
      mocks.clientScript([staffRow({ is_admin: true })]); // existing: an admin
      mocks.clientScript([{ admin_count: 0 }]); // no other live admin

      await expect(removeStaffMember(mocks.deps, STAFF_MANAGER, baseReq)).rejects.toMatchObject({
        code: 'FAILED_PRECONDITION',
      });

      const sqls = mocks.clientMock.query.mock.calls.map(([sql]) => String(sql));
      expect(sqls.some(sql => sql.includes('SET deleted_at'))).toBe(false);
      expect(mocks.natsMock.publish).not.toHaveBeenCalled();
    });

    it('can be removed once another admin exists', async () => {
      mocks.clientScript([staffRow({ is_admin: true })]);
      mocks.clientScript([{ admin_count: 1 }]);
      mocks.clientScript([]); // UPDATE ... SET deleted_at

      const res = await removeStaffMember(mocks.deps, STAFF_MANAGER, baseReq);

      expect(res.removed).toBe(true);
    });

    it('takes the per-rescue admin lock before reading the membership', async () => {
      mocks.clientScript([staffRow()]);
      mocks.clientScript([]);

      await removeStaffMember(mocks.deps, STAFF_MANAGER, baseReq);

      const calls = mocks.clientMock.query.mock.calls
        .map(([sql, params]) => ({ sql: String(sql), params }))
        .filter(({ sql }) => sql !== 'BEGIN' && sql !== 'COMMIT');
      expect(calls[0].sql).toMatch(/pg_advisory_xact_lock\(hashtext\(\$1\)\)/);
      expect(calls[0].params).toEqual([`rescue-admins:${RESCUE_ID}`]);
    });
  });

  it('audits the removal as rescue.actionTaken', async () => {
    mocks.clientScript([staffRow()]);
    mocks.clientScript([]);

    await removeStaffMember(mocks.deps, STAFF_MANAGER, baseReq);

    const [event] = publishedOn(mocks, 'rescue.actionTaken');
    expect(event.payload).toMatchObject({
      eventId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
      ),
      aggregateType: 'staff_member',
      aggregateId: 'stf-1',
      actorUserId: STAFF_MANAGER.userId,
      action: 'remove',
      outcome: 'success',
      payload: { rescueId: RESCUE_ID, userId: 'usr-staff' },
    });
  });

  it('does not audit when the removal fails', async () => {
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      if (/SET deleted_at = now\(\)/.test(sql)) {
        throw new Error('boom');
      }
      return { rows: [staffRow()] };
    });

    await expect(removeStaffMember(mocks.deps, STAFF_MANAGER, baseReq)).rejects.toThrow('boom');
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('platform admin (admin.security.manage) can remove without staff.delete', async () => {
    mocks.clientScript([staffRow()]); // existing
    mocks.clientScript([]); // UPDATE ... SET deleted_at

    const res = await removeStaffMember(mocks.deps, ADMIN, baseReq);

    expect(res.removed).toBe(true);
    expect(mocks.natsMock.publish.mock.calls[0][0]).toBe('rescue.staffMemberRemoved');
  });
});

// --- ListRescueInvitations ------------------------------------------

describe('listRescueInvitations', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });

  it('rejects a missing rescue_id', async () => {
    await expect(listRescueInvitations(mocks.deps, ADMIN, { rescueId: '' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('rejects callers with neither staff.read nor admin.security.manage', async () => {
    await expect(
      listRescueInvitations(mocks.deps, STAFF_MANAGER, { rescueId: RESCUE_ID })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
  });

  it('lets staff of the rescue list its pending invitations', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [invitationRow()] });

    const res = await listRescueInvitations(mocks.deps, STAFF, { rescueId: RESCUE_ID });

    expect(res.invitations.map(i => i.email)).toEqual(['invitee@example.com']);
  });

  it("refuses staff of another rescue that rescue's invitations", async () => {
    await expect(
      listRescueInvitations(mocks.deps, STAFF, { rescueId: 'rsc-other' })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
  });

  it('returns the rescue’s pending invitations (token never selected)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [invitationRow(), invitationRow({ invitation_id: 'inv-2', email: 'two@example.com' })],
    });

    const res = await listRescueInvitations(mocks.deps, ADMIN, { rescueId: RESCUE_ID });

    expect(res.invitations).toHaveLength(2);
    expect(res.invitations[0]?.invitationId).toBe('inv-1');
    const [sql, params] = mocks.poolMock.query.mock.calls[0];
    expect(String(sql)).toContain('used = false');
    expect(String(sql)).not.toContain('token');
    expect(params).toEqual([RESCUE_ID]);
  });

  // ADS-1323: the query ran with no LIMIT.
  it('caps the query with a LIMIT (ADS-1323)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await listRescueInvitations(mocks.deps, ADMIN, { rescueId: RESCUE_ID });
    const [sql] = mocks.poolMock.query.mock.calls[0];
    expect(String(sql)).toMatch(/LIMIT\s+\d+/i);
  });
});

// --- CancelRescueInvitation (admin) ---------------------------------

describe('cancelRescueInvitation', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });

  const baseReq = { rescueId: RESCUE_ID, invitationId: 'inv-1' };

  it('rejects a missing rescue_id', async () => {
    await expect(
      cancelRescueInvitation(mocks.deps, ADMIN, { ...baseReq, rescueId: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects a missing invitation_id', async () => {
    await expect(
      cancelRescueInvitation(mocks.deps, ADMIN, { ...baseReq, invitationId: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects callers with neither staff.create for the rescue nor admin.security.manage', async () => {
    await expect(cancelRescueInvitation(mocks.deps, UNPRIVILEGED, baseReq)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('rejects a staff manager from a different rescue', async () => {
    const otherRescueManager: Principal = { ...STAFF_MANAGER, rescueId: 'rsc-other' as RescueId };
    await expect(
      cancelRescueInvitation(mocks.deps, otherRescueManager, baseReq)
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('lets a staff manager of the rescue cancel its own pending invitation', async () => {
    mocks.clientScript([{ invitation_id: 'inv-1', email: 'invitee@example.com' }]);
    const res = await cancelRescueInvitation(mocks.deps, STAFF_MANAGER, baseReq);
    expect(res.cancelled).toBe(true);
  });

  it('returns NOT_FOUND when no pending invitation matches the rescue', async () => {
    mocks.clientScript([]); // DELETE ... RETURNING → nothing
    await expect(cancelRescueInvitation(mocks.deps, ADMIN, baseReq)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('hard-deletes the pending invitation + publishes rescue.staffInvitationCancelled', async () => {
    mocks.clientScript([{ invitation_id: 'inv-1', email: 'invitee@example.com' }]); // DELETE RETURNING

    const res = await cancelRescueInvitation(mocks.deps, ADMIN, baseReq);

    expect(res.cancelled).toBe(true);
    const [sql, params] =
      mocks.clientMock.query.mock.calls.find(
        ([s]) => typeof s === 'string' && s.includes('DELETE FROM rescue.invitations')
      ) ?? [];
    expect(String(sql)).toContain('used = false');
    expect(params).toEqual(['inv-1', RESCUE_ID]);
    expect(mocks.natsMock.publish.mock.calls[0][0]).toBe('rescue.staffInvitationCancelled');
  });
});

// --- CreateFosterPlacement ------------------------------------------

describe('createFosterPlacement', () => {
  let mocks: ReturnType<typeof makeMocks>;
  let petsStub: { getPet: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> };
  let createFosterPlacement: ReturnType<typeof makeCreateFosterPlacement>;

  beforeEach(() => {
    mocks = makeMocks();
    // Default: the pet belongs to the placement's rescue.
    petsStub = {
      getPet: vi.fn(async () => ({ pet: { petId: 'pet-1', rescueId: RESCUE_ID } })),
      close: vi.fn(),
    };
    createFosterPlacement = makeCreateFosterPlacement(petsStub as unknown as PetsClient);
  });

  const baseReq = {
    rescueId: RESCUE_ID,
    petId: 'pet-1',
    fosterUserId: 'usr-foster',
    startDate: '2026-06-01T00:00:00Z',
  };

  it('rejects missing pet_id', async () => {
    await expect(
      createFosterPlacement(mocks.deps, STAFF, { ...baseReq, petId: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects callers without foster.create for the rescue', async () => {
    await expect(createFosterPlacement(mocks.deps, UNPRIVILEGED, baseReq)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    expect(petsStub.getPet).not.toHaveBeenCalled();
  });

  it('rejects a pet that belongs to another rescue', async () => {
    petsStub.getPet.mockResolvedValueOnce({ pet: { petId: 'pet-1', rescueId: 'rsc-2' } });
    await expect(createFosterPlacement(mocks.deps, STAFF, baseReq)).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
    // No insert / publish on a rejected pet.
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('rejects a pet the caller cannot read (pets NOT_FOUND)', async () => {
    petsStub.getPet.mockRejectedValueOnce({ code: 5 });
    await expect(createFosterPlacement(mocks.deps, STAFF, baseReq)).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('surfaces an unexpected pets error as INTERNAL', async () => {
    petsStub.getPet.mockRejectedValueOnce({ code: 13 });
    await expect(createFosterPlacement(mocks.deps, STAFF, baseReq)).rejects.toMatchObject({
      code: 'INTERNAL',
    });
  });

  it('inserts the placement + publishes rescue.fosterPlacementCreated', async () => {
    mocks.clientScript([fosterRow()]);
    const res = await createFosterPlacement(mocks.deps, STAFF, baseReq);
    expect(petsStub.getPet).toHaveBeenCalledTimes(1);
    expect(res.placement?.placementId).toBe('fp-1');
    expect(res.placement?.status).toBe(
      RescueV1.FosterPlacementStatus.FOSTER_PLACEMENT_STATUS_ACTIVE
    );
    expect(mocks.natsMock.publish.mock.calls[0][0]).toBe('rescue.fosterPlacementCreated');
  });
});

// --- ListFosterPlacements -------------------------------------------

describe('listFosterPlacements', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });

  it('applies rescue + status filters in the query', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [fosterRow()] });
    const res = await listFosterPlacements(mocks.deps, STAFF, {
      rescueId: RESCUE_ID,
      fosterUserId: undefined,
      statusFilter: RescueV1.FosterPlacementStatus.FOSTER_PLACEMENT_STATUS_ACTIVE,
    });
    expect(res.placements).toHaveLength(1);
    const params = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    expect(params).toContain(RESCUE_ID);
    expect(params).toContain('active');
  });

  it('rejects an unscoped list when caller lacks foster.read', async () => {
    await expect(
      listFosterPlacements(mocks.deps, UNPRIVILEGED, {
        rescueId: undefined,
        fosterUserId: undefined,
        statusFilter: RescueV1.FosterPlacementStatus.FOSTER_PLACEMENT_STATUS_UNSPECIFIED,
      })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('pins a non-super_admin with no rescue_id to their own rescue (no cross-rescue list)', async () => {
    // foster.read is rescue-scoped; without a rescue_id, staff must NOT get an
    // unscoped cross-rescue read. Resolve their own rescue and force it in.
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ rescue_id: RESCUE_ID }] }); // membership
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [fosterRow()] }); // foster list

    await listFosterPlacements(mocks.deps, STAFF, {
      rescueId: undefined,
      fosterUserId: 'usr-target',
      statusFilter: RescueV1.FosterPlacementStatus.FOSTER_PLACEMENT_STATUS_UNSPECIFIED,
    });

    // The foster query (2nd call) must be scoped to the caller's own rescue.
    const fosterSql = mocks.poolMock.query.mock.calls[1][0] as string;
    const fosterParams = mocks.poolMock.query.mock.calls[1][1] as unknown[];
    expect(fosterSql).toMatch(/rescue_id = \$/);
    expect(fosterParams).toContain(RESCUE_ID);
  });

  it('returns NOT_FOUND when a non-super_admin with no rescue_id has no rescue membership', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] }); // membership → none
    await expect(
      listFosterPlacements(mocks.deps, STAFF, {
        rescueId: undefined,
        fosterUserId: undefined,
        statusFilter: RescueV1.FosterPlacementStatus.FOSTER_PLACEMENT_STATUS_UNSPECIFIED,
      })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('lets a super_admin list across rescues when no rescue_id is given', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [fosterRow()] }); // foster list (only query)

    await listFosterPlacements(mocks.deps, SUPER_ADMIN, {
      rescueId: undefined,
      fosterUserId: undefined,
      statusFilter: RescueV1.FosterPlacementStatus.FOSTER_PLACEMENT_STATUS_UNSPECIFIED,
    });

    // Single query, no rescue_id predicate or param — a true cross-rescue list.
    expect(mocks.poolMock.query).toHaveBeenCalledTimes(1);
    const fosterSql = mocks.poolMock.query.mock.calls[0][0] as string;
    expect(fosterSql).not.toMatch(/rescue_id = \$/);
  });
});

// --- CountFosterPlacements ------------------------------------------

describe('countFosterPlacements', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });

  it('counts non-cancelled placements that started in the range for the rescue', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ count: '4' }] });

    const res = await countFosterPlacements(mocks.deps, STAFF, {
      rescueId: RESCUE_ID,
      startDate: '2026-01-01',
      endDate: '2026-03-31',
    });

    expect(res.count).toBe(4);
    const sql = mocks.poolMock.query.mock.calls[0][0] as string;
    const params = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    expect(sql).toMatch(/start_date >= \$/);
    expect(sql).toMatch(/start_date <= \$/);
    expect(sql).toContain("status <> 'cancelled'");
    expect(params).toEqual([RESCUE_ID, '2026-01-01', '2026-03-31']);
  });

  it('returns 0 when nothing started in the range', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ count: '0' }] });
    const res = await countFosterPlacements(mocks.deps, STAFF, { rescueId: RESCUE_ID });
    expect(res.count).toBe(0);
  });

  it('rejects a caller without foster.read for the rescue', async () => {
    await expect(
      countFosterPlacements(mocks.deps, UNPRIVILEGED, { rescueId: RESCUE_ID })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await expect(
      countFosterPlacements(mocks.deps, STAFF, { rescueId: 'rsc-other' })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
  });

  it('pins a non-super_admin with no rescue_id to their own rescue', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ rescue_id: RESCUE_ID }] }); // membership
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ count: '2' }] });

    const res = await countFosterPlacements(mocks.deps, STAFF, {});

    expect(res.count).toBe(2);
    expect(mocks.poolMock.query.mock.calls[1][1]).toContain(RESCUE_ID);
  });

  it('returns NOT_FOUND when a non-super_admin with no rescue_id has no membership', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await expect(countFosterPlacements(mocks.deps, STAFF, {})).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

// --- GetFosterPlacement ---------------------------------------------

describe('getFosterPlacement', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });

  it('returns NOT_FOUND for a missing placement', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await expect(
      getFosterPlacement(mocks.deps, STAFF, { placementId: 'fp-missing' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('returns the placement after a foster.read scope check', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [fosterRow()] });
    const res = await getFosterPlacement(mocks.deps, STAFF, { placementId: 'fp-1' });
    expect(res.placement?.placementId).toBe('fp-1');
  });
});

// --- EndFosterPlacement ---------------------------------------------

describe('endFosterPlacement', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });

  it('rejects UNSPECIFIED outcome', async () => {
    await expect(
      endFosterPlacement(mocks.deps, STAFF, {
        placementId: 'fp-1',
        outcome: RescueV1.FosterEndOutcome.FOSTER_END_OUTCOME_UNSPECIFIED,
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('PERMISSION_DENIED when the placement belongs to another rescue', async () => {
    // Existing placement is owned by a rescue the STAFF principal is not
    // scoped to — the foster.update gate must reject the cross-rescue end.
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [fosterRow({ rescue_id: 'rsc-other' })],
    });
    await expect(
      endFosterPlacement(mocks.deps, STAFF, {
        placementId: 'fp-1',
        outcome: RescueV1.FosterEndOutcome.FOSTER_END_OUTCOME_RETURN_TO_RESCUE,
      })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('is idempotent on already-ended placements (no publish)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [fosterRow({ status: 'completed', end_date: new Date() })],
    });
    const res = await endFosterPlacement(mocks.deps, STAFF, {
      placementId: 'fp-1',
      outcome: RescueV1.FosterEndOutcome.FOSTER_END_OUTCOME_RETURN_TO_RESCUE,
    });
    expect(res.placement?.status).toBe(
      RescueV1.FosterPlacementStatus.FOSTER_PLACEMENT_STATUS_COMPLETED
    );
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('ends an active placement → completed + publishes', async () => {
    // 1: load existing (active). 2 (in tx): UPDATE returns completed row.
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [fosterRow()] });
    mocks.clientScript([fosterRow({ status: 'completed', end_date: new Date() })]);

    const res = await endFosterPlacement(mocks.deps, STAFF, {
      placementId: 'fp-1',
      outcome: RescueV1.FosterEndOutcome.FOSTER_END_OUTCOME_ADOPTED_BY_FOSTER,
    });
    expect(res.placement?.status).toBe(
      RescueV1.FosterPlacementStatus.FOSTER_PLACEMENT_STATUS_COMPLETED
    );
    expect(mocks.natsMock.publish.mock.calls[0][0]).toBe('rescue.fosterPlacementEnded');
  });
});

// --- GetInvitationByToken -------------------------------------------

describe('getInvitationByToken', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });

  const invRow = (overrides: Record<string, unknown> = {}) => ({
    invitation_id: 'inv-1',
    email: 'invitee@example.com',
    rescue_id: RESCUE_ID,
    user_id: null,
    title: 'Volunteer',
    invited_by: 'usr-admin',
    expiration: new Date(Date.now() + 86_400_000),
    used: false,
    created_at: new Date('2026-06-01T00:00:00Z'),
    role: 'rescue_staff',
    ...overrides,
  });

  it('rejects an empty token', async () => {
    await expect(getInvitationByToken(mocks.deps, null, { token: '' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('returns the invitation for a valid token (unauthenticated)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [invRow()] });
    const res = await getInvitationByToken(mocks.deps, null, { token: 'tok-abc' });
    expect(res.invitation?.email).toBe('invitee@example.com');
    expect(res.invitation?.rescueId).toBe(RESCUE_ID);
  });

  it('returns the role the invitation grants', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [invRow({ role: 'rescue_volunteer' })] });
    const res = await getInvitationByToken(mocks.deps, null, { token: 'tok-abc' });
    expect(res.invitation?.role).toBe(RescueV1.StaffRole.STAFF_ROLE_VOLUNTEER);
  });

  it('returns NOT_FOUND for a used invitation', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [invRow({ used: true })] });
    await expect(
      getInvitationByToken(mocks.deps, null, { token: 'tok-used' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('refuses to add the member when the rescue has no staff seat left on its plan', async () => {
    mocks.clientScript([invRow()]);
    mocks.clientScript([]);
    mocks.clientScript([]);
    mocks.clientScript([{ plan: 'free', plan_expires_at: null }]);
    mocks.clientScript([{ staff_count: 5 }]);

    await expect(
      acceptInvitation(mocks.deps, null, { token: 'tok-abc', userId: 'usr-new' })
    ).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
      message: 'plan_limit_reached:staff_seats',
    });
    const sqls = mocks.clientMock.query.mock.calls.map(c => String(c[0]).trim().split(/\s+/)[0]);
    expect(sqls).not.toContain('INSERT');
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('accepts into a full free rescue once it has moved to a paid plan', async () => {
    mocks.clientScript([invRow()]);
    mocks.clientScript([]);
    mocks.clientScript([]);
    mocks.clientScript([{ plan: 'growth', plan_expires_at: null }]);
    mocks.clientScript([{ staff_count: 5 }]);
    mocks.clientScript([staffRow({ user_id: 'usr-new' })]);
    mocks.clientScript([]);

    const res = await acceptInvitation(mocks.deps, null, { token: 'tok-abc', userId: 'usr-new' });
    expect(res.staffMember?.userId).toBe('usr-new');
  });

  it('returns NOT_FOUND for an expired invitation', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [invRow({ expiration: new Date(Date.now() - 1000) })],
    });
    await expect(
      getInvitationByToken(mocks.deps, null, { token: 'tok-old' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

// --- AcceptInvitation -----------------------------------------------

describe('acceptInvitation', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });

  const invRow = (overrides: Record<string, unknown> = {}) => ({
    invitation_id: 'inv-1',
    email: 'invitee@example.com',
    rescue_id: RESCUE_ID,
    user_id: null,
    title: 'Volunteer',
    invited_by: 'usr-admin',
    expiration: new Date(Date.now() + 86_400_000),
    used: false,
    created_at: new Date('2026-06-01T00:00:00Z'),
    role: 'rescue_staff',
    ...overrides,
  });

  it('rejects a missing token', async () => {
    await expect(
      acceptInvitation(mocks.deps, null, { token: '', userId: 'usr-new' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects a missing user_id', async () => {
    await expect(
      acceptInvitation(mocks.deps, null, { token: 'tok-abc', userId: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('marks the invitation used and inserts a verified staff membership', async () => {
    // 1. SELECT FOR UPDATE invitation, 2. SELECT existing membership (none),
    // 3. SELECT membership elsewhere (none), 4. SELECT plan, 5. SELECT staff
    // count, 6. INSERT staff_members, 7. UPDATE invitation.
    mocks.clientScript([invRow()]);
    mocks.clientScript([]);
    mocks.clientScript([]);
    mocks.clientScript([{ plan: 'free', plan_expires_at: null }]);
    mocks.clientScript([{ staff_count: 1 }]);
    mocks.clientScript([staffRow({ user_id: 'usr-new', title: 'Volunteer', is_verified: true })]);
    mocks.clientScript([]);

    const res = await acceptInvitation(mocks.deps, null, {
      token: 'tok-abc',
      userId: 'usr-new',
    });

    expect(res.staffMember?.userId).toBe('usr-new');
    expect(res.staffMember?.rescueId).toBe(RESCUE_ID);
    expect(res.staffMember?.isVerified).toBe(true);

    const sqls = mocks.clientMock.query.mock.calls.map(c => String(c[0]).trim().split(/\s+/)[0]);
    expect(sqls).toContain('INSERT');
    expect(sqls).toContain('UPDATE');
    expect(mocks.natsMock.publish).toHaveBeenCalled();
  });

  const scriptAccept = (role: string) => {
    mocks.clientScript([invRow({ role })]);
    mocks.clientScript([]);
    mocks.clientScript([]);
    mocks.clientScript([{ plan: 'free', plan_expires_at: null }]);
    mocks.clientScript([{ staff_count: 1 }]);
    mocks.clientScript([staffRow({ user_id: 'usr-new', is_admin: true })]);
    mocks.clientScript([]);
  };
  const insertCall = () =>
    mocks.clientMock.query.mock.calls
      .map(([sql, params]) => ({ sql: String(sql), params: params as unknown[] }))
      .find(({ sql }) => sql.includes('INSERT INTO rescue.staff_members'));

  it('makes a full-staff invitee the admin only when the rescue has no live admin', async () => {
    scriptAccept('rescue_staff');
    await acceptInvitation(mocks.deps, null, { token: 'tok-abc', userId: 'usr-new' });
    const call = insertCall();
    expect(call?.sql).toMatch(/is_admin/);
    expect(call?.sql).toMatch(
      /NOT EXISTS \(\s*SELECT 1 FROM rescue\.staff_members[\s\S]*is_admin[\s\S]*deleted_at IS NULL/
    );
    expect(call?.params).toContain('rescue_staff');
  });

  it('passes the volunteer role through so a volunteer is never made admin', async () => {
    scriptAccept('rescue_volunteer');
    await acceptInvitation(mocks.deps, null, { token: 'tok-abc', userId: 'usr-new' });
    expect(insertCall()?.params).toContain('rescue_volunteer');
    expect(insertCall()?.sql).toMatch(/\$\d+\s*=\s*'rescue_staff'/);
  });

  it('takes the per-user staff lock before checking or inserting the membership', async () => {
    mocks.clientScript([invRow()]);
    mocks.clientScript([]);
    mocks.clientScript([]);
    mocks.clientScript([{ plan: 'free', plan_expires_at: null }]);
    mocks.clientScript([{ staff_count: 1 }]);
    mocks.clientScript([staffRow({ user_id: 'usr-new', title: 'Volunteer', is_verified: true })]);
    mocks.clientScript([]);

    await acceptInvitation(mocks.deps, null, { token: 'tok-abc', userId: 'usr-new' });

    const calls = mocks.clientMock.query.mock.calls
      .map(([sql, params]) => ({ sql: String(sql), params }))
      .filter(({ sql }) => sql !== 'BEGIN' && sql !== 'COMMIT');
    expect(calls[0].sql).toMatch(/pg_advisory_xact_lock\(hashtext\(\$1\)\)/);
    expect(calls[0].params).toEqual(['usr-new']);
    expect(calls[1].sql).toContain('rescue.invitations');
  });

  it('is idempotent \u2014 returns the existing membership without re-inserting', async () => {
    // 1. SELECT FOR UPDATE invitation (already used), 2. SELECT existing
    // membership (found) → short-circuits before any INSERT/UPDATE.
    mocks.clientScript([invRow({ used: true, user_id: 'usr-new' })]);
    mocks.clientScript([staffRow({ user_id: 'usr-new' })]);

    const res = await acceptInvitation(mocks.deps, null, {
      token: 'tok-abc',
      userId: 'usr-new',
    });

    expect(res.staffMember?.userId).toBe('usr-new');
    const sqls = mocks.clientMock.query.mock.calls.map(c => String(c[0]).trim().split(/\s+/)[0]);
    expect(sqls).not.toContain('INSERT');
  });

  it('returns NOT_FOUND for an expired invitation', async () => {
    mocks.clientScript([invRow({ expiration: new Date(Date.now() - 1000) })]);
    await expect(
      acceptInvitation(mocks.deps, null, { token: 'tok-old', userId: 'usr-new' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('returns NOT_FOUND for an unknown token', async () => {
    mocks.clientScript([]);
    await expect(
      acceptInvitation(mocks.deps, null, { token: 'tok-nope', userId: 'usr-new' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('refuses a user who is already staff of another rescue and keeps the invitation', async () => {
    mocks.clientScript([invRow()]);
    mocks.clientScript([]); // not yet in the inviting rescue
    mocks.clientScript([staffRow({ user_id: 'usr-new', rescue_id: 'rsc-other' })]);

    await expect(
      acceptInvitation(mocks.deps, null, { token: 'tok-abc', userId: 'usr-new' })
    ).rejects.toMatchObject({ code: 'ALREADY_EXISTS' });

    const sqls = mocks.clientMock.query.mock.calls.map(c => String(c[0]).trim().split(/\s+/)[0]);
    expect(sqls).not.toContain('INSERT');
    expect(sqls).not.toContain('UPDATE');
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('returns NOT_FOUND when the token was already used by a different user', async () => {
    // Invitation used; no membership for THIS user → already consumed by
    // someone else. Don't reveal that — treat as no longer valid.
    mocks.clientScript([invRow({ used: true, user_id: 'usr-other' })]);
    mocks.clientScript([]);
    await expect(
      acceptInvitation(mocks.deps, null, { token: 'tok-abc', userId: 'usr-new' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('setStaffAdmin', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });

  const promote = { rescueId: RESCUE_ID, userId: 'usr-staff', isAdmin: true };
  const demote = { ...promote, isAdmin: false };

  it('rejects a missing rescue_id', async () => {
    await expect(
      setStaffAdmin(mocks.deps, RESCUE_ADMIN, { ...promote, rescueId: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects a missing user_id', async () => {
    await expect(
      setStaffAdmin(mocks.deps, RESCUE_ADMIN, { ...promote, userId: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  describe('who may do it', () => {
    it.each([
      ['plain rescue staff', STAFF],
      ['a staff manager who is not an admin', STAFF_MANAGER],
      ['an unprivileged user', UNPRIVILEGED],
      ['an admin of a different rescue', OTHER_RESCUE_ADMIN],
    ])('refuses %s', async (_name, principal) => {
      await expect(setStaffAdmin(mocks.deps, principal, promote)).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      });
      expect(mocks.clientMock.query).not.toHaveBeenCalled();
    });

    it.each([
      ['a rescue admin of that rescue', RESCUE_ADMIN],
      ['a platform admin (recovery)', ADMIN],
      ['a super admin', SUPER_ADMIN],
    ])('allows %s', async (_name, principal) => {
      mocks.clientScript([staffRow()]); // target
      mocks.clientScript([]); // no invitation on record: full staff
      mocks.clientScript([staffRow({ is_admin: true })]); // UPDATE ... RETURNING
      const res = await setStaffAdmin(mocks.deps, principal, promote);
      expect(res.staffMember?.isAdmin).toBe(true);
    });
  });

  it('returns NOT_FOUND when the membership does not exist', async () => {
    mocks.clientScript([]);
    await expect(setStaffAdmin(mocks.deps, RESCUE_ADMIN, promote)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('takes the per-rescue admin lock before reading the membership', async () => {
    mocks.clientScript([staffRow()]);
    mocks.clientScript([]);
    mocks.clientScript([staffRow({ is_admin: true })]);

    await setStaffAdmin(mocks.deps, RESCUE_ADMIN, promote);

    const calls = mocks.clientMock.query.mock.calls
      .map(([sql, params]) => ({ sql: String(sql), params }))
      .filter(({ sql }) => sql !== 'BEGIN' && sql !== 'COMMIT');
    expect(calls[0].sql).toMatch(/pg_advisory_xact_lock\(hashtext\(\$1\)\)/);
    expect(calls[0].params).toEqual([`rescue-admins:${RESCUE_ID}`]);
  });

  describe('promoting', () => {
    it('sets the flag and audits the change with the actor', async () => {
      mocks.clientScript([staffRow()]);
      mocks.clientScript([]);
      mocks.clientScript([staffRow({ is_admin: true })]);

      await setStaffAdmin(mocks.deps, RESCUE_ADMIN, promote);

      const update = mocks.clientMock.query.mock.calls
        .map(([sql, params]) => ({ sql: String(sql), params: params as unknown[] }))
        .find(({ sql }) => sql.includes('UPDATE rescue.staff_members'));
      expect(update?.sql).toMatch(/is_admin = \$3/);
      expect(update?.params).toEqual([RESCUE_ID, 'usr-staff', true, RESCUE_ADMIN.userId]);

      const [event] = publishedOn(mocks, 'rescue.actionTaken');
      expect(event.payload).toMatchObject({
        aggregateType: 'staff_member',
        aggregateId: 'stf-1',
        actorUserId: RESCUE_ADMIN.userId,
        action: 'update',
        payload: { rescueId: RESCUE_ID, userId: 'usr-staff', setting: 'is_admin', isAdmin: true },
      });
      expect(publishedOn(mocks, 'rescue.staffMemberUpdated')).toHaveLength(1);
    });

    it('refuses a volunteer, who cannot be an admin', async () => {
      mocks.clientScript([staffRow()]);
      mocks.clientScript([{ role: 'rescue_volunteer' }]); // the invitation they accepted

      await expect(setStaffAdmin(mocks.deps, RESCUE_ADMIN, promote)).rejects.toMatchObject({
        code: 'FAILED_PRECONDITION',
      });
      expect(mocks.natsMock.publish).not.toHaveBeenCalled();
    });
  });

  describe('demoting', () => {
    it('clears the flag when another admin remains', async () => {
      mocks.clientScript([staffRow({ is_admin: true })]); // target
      mocks.clientScript([{ admin_count: 1 }]); // another live admin
      mocks.clientScript([staffRow({ is_admin: false })]); // UPDATE ... RETURNING

      const res = await setStaffAdmin(mocks.deps, RESCUE_ADMIN, demote);

      expect(res.staffMember?.isAdmin).toBe(false);
    });

    it('never demotes the last admin', async () => {
      mocks.clientScript([staffRow({ is_admin: true })]);
      mocks.clientScript([{ admin_count: 0 }]);

      await expect(setStaffAdmin(mocks.deps, RESCUE_ADMIN, demote)).rejects.toMatchObject({
        code: 'FAILED_PRECONDITION',
      });

      const sqls = mocks.clientMock.query.mock.calls.map(([sql]) => String(sql));
      expect(sqls.some(sql => sql.includes('UPDATE rescue.staff_members'))).toBe(false);
      expect(mocks.natsMock.publish).not.toHaveBeenCalled();
    });

    it('lets a platform admin demote too, with the same last-admin protection', async () => {
      mocks.clientScript([staffRow({ is_admin: true })]);
      mocks.clientScript([{ admin_count: 0 }]);
      await expect(setStaffAdmin(mocks.deps, ADMIN, demote)).rejects.toMatchObject({
        code: 'FAILED_PRECONDITION',
      });
    });
  });

  it('is a no-op when the flag already has the requested value', async () => {
    mocks.clientScript([staffRow({ is_admin: true })]);

    const res = await setStaffAdmin(mocks.deps, RESCUE_ADMIN, promote);

    expect(res.staffMember?.isAdmin).toBe(true);
    const sqls = mocks.clientMock.query.mock.calls.map(([sql]) => String(sql));
    expect(sqls.some(sql => sql.includes('UPDATE rescue.staff_members'))).toBe(false);
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });
});
