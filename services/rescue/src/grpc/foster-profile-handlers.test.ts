import type { NatsConnection } from 'nats';
import type { Pool } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Principal } from '@adopt-dont-shop/authz';
import type { Permission, RescueId, UserId } from '@adopt-dont-shop/lib.types';
import { RescueV1 } from '@adopt-dont-shop/proto';

import {
  getMyFosterProfile,
  listFosterProfiles,
  updateMyFosterProfile,
} from './foster-profile-handlers.js';
import type { HandlerDeps } from './handlers.js';
import { decideRecruitmentApplication } from './recruitment-handlers.js';

const RESCUE_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_RESCUE_ID = '22222222-2222-4222-8222-222222222222';
const APPLICATION_ID = '33333333-3333-4333-8333-333333333333';
const FOSTER_ID = '44444444-4444-4444-8444-444444444444';
const STAFF_ID = '55555555-5555-4555-8555-555555555555';

const FOSTER: Principal = { userId: FOSTER_ID as UserId, roles: ['adopter'], permissions: [] };
const STAFF: Principal = {
  userId: STAFF_ID as UserId,
  roles: ['rescue_staff'],
  permissions: ['foster.read' as Permission, 'foster.update' as Permission],
  rescueId: RESCUE_ID as RescueId,
};
const OTHER_RESCUE_STAFF: Principal = { ...STAFF, rescueId: OTHER_RESCUE_ID as RescueId };

function makeMocks() {
  const script: Array<{ rows: unknown[] }> = [];
  const clientQuery = vi.fn().mockImplementation(async (sql: string) => {
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
      return { rows: [] };
    }
    if (/INSERT INTO event_outbox/.test(sql)) {
      return { rows: [] };
    }
    return script.shift() ?? { rows: [] };
  });
  const client = { query: clientQuery, release: vi.fn() };
  const pool = {
    connect: vi.fn().mockResolvedValue(client),
    query: vi.fn().mockResolvedValue({ rows: [] }),
  };
  const publish = vi.fn();
  const nats = { publish, jetstream: () => ({ publish }) };
  const deps: HandlerDeps = {
    pool: pool as unknown as Pool,
    nats: nats as unknown as NatsConnection,
  };
  return { deps, pool, clientQuery, publish, next: (rows: unknown[]) => script.push({ rows }) };
}

type Mocks = ReturnType<typeof makeMocks>;

const publishedOn = (mocks: Mocks, subject: string) =>
  mocks.publish.mock.calls
    .filter(([s]) => s === subject)
    .map(
      ([, data]) =>
        JSON.parse(new TextDecoder().decode(data as Uint8Array)) as {
          id: string;
          payload: Record<string, unknown>;
        }
    );

const profileRow = (overrides: Record<string, unknown> = {}) => ({
  rescue_id: RESCUE_ID,
  user_id: FOSTER_ID,
  status: 'paused',
  capacity: 0,
  species: ['cat'],
  sizes: [],
  available_from: null,
  available_until: null,
  notes: null,
  contactable: true,
  created_at: new Date('2026-06-01T10:00:00Z'),
  updated_at: new Date('2026-06-01T10:00:00Z'),
  ...overrides,
});

const updateReq = (
  overrides: Partial<RescueV1.UpdateMyFosterProfileRequest> = {}
): RescueV1.UpdateMyFosterProfileRequest => ({
  rescueId: RESCUE_ID,
  status: RescueV1.FosterProfileStatus.FOSTER_PROFILE_STATUS_AVAILABLE,
  capacity: 2,
  species: ['cat', 'dog'],
  sizes: ['small', 'medium'],
  availableFrom: '2026-07-01',
  availableUntil: '2026-09-30',
  notes: 'Spare room, no stairs.',
  contactable: true,
  ...overrides,
});

describe('getMyFosterProfile', () => {
  let mocks: Mocks;
  beforeEach(() => {
    mocks = makeMocks();
  });

  it("returns the caller's own profile at the rescue", async () => {
    mocks.pool.query.mockResolvedValueOnce({
      rows: [profileRow({ status: 'available', capacity: 2, available_from: '2026-07-01' })],
    });

    const res = await getMyFosterProfile(mocks.deps, FOSTER, { rescueId: RESCUE_ID });

    expect(res.profile).toMatchObject({
      rescueId: RESCUE_ID,
      userId: FOSTER_ID,
      status: RescueV1.FosterProfileStatus.FOSTER_PROFILE_STATUS_AVAILABLE,
      capacity: 2,
      species: ['cat'],
      availableFrom: '2026-07-01',
      contactable: true,
    });
  });

  it('looks the profile up by the caller, never by a request field', async () => {
    mocks.pool.query.mockResolvedValueOnce({ rows: [profileRow()] });

    await getMyFosterProfile(mocks.deps, FOSTER, { rescueId: RESCUE_ID });

    const [, params] = mocks.pool.query.mock.calls[0] as [string, unknown[]];
    expect(params).toEqual([RESCUE_ID, FOSTER_ID]);
  });

  it('is NOT_FOUND for a user who is not an approved foster there', async () => {
    await expect(
      getMyFosterProfile(mocks.deps, FOSTER, { rescueId: RESCUE_ID })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('rejects a malformed rescue id', async () => {
    await expect(
      getMyFosterProfile(mocks.deps, FOSTER, { rescueId: 'nope' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });
});

describe('updateMyFosterProfile', () => {
  let mocks: Mocks;
  beforeEach(() => {
    mocks = makeMocks();
  });

  it('sets availability and audits it without the notes', async () => {
    mocks.next([
      profileRow({
        status: 'available',
        capacity: 2,
        species: ['cat', 'dog'],
        sizes: ['small', 'medium'],
        available_from: '2026-07-01',
        available_until: '2026-09-30',
        notes: 'Spare room, no stairs.',
      }),
    ]);

    const res = await updateMyFosterProfile(mocks.deps, FOSTER, updateReq());

    expect(res.profile).toMatchObject({
      status: RescueV1.FosterProfileStatus.FOSTER_PROFILE_STATUS_AVAILABLE,
      capacity: 2,
      species: ['cat', 'dog'],
      sizes: ['small', 'medium'],
      availableFrom: '2026-07-01',
      availableUntil: '2026-09-30',
    });
    const [audit] = publishedOn(mocks, 'rescue.actionTaken');
    expect(audit.payload).toMatchObject({
      aggregateType: 'foster_profile',
      aggregateId: FOSTER_ID,
      action: 'update',
      actorUserId: FOSTER_ID,
      payload: { rescueId: RESCUE_ID, status: 'available', capacity: 2 },
    });
    expect(JSON.stringify(audit.payload)).not.toContain('Spare room');
  });

  it('pauses availability', async () => {
    mocks.next([profileRow({ status: 'paused', capacity: 2 })]);

    const res = await updateMyFosterProfile(
      mocks.deps,
      FOSTER,
      updateReq({ status: RescueV1.FosterProfileStatus.FOSTER_PROFILE_STATUS_PAUSED })
    );

    expect(res.profile?.status).toBe(RescueV1.FosterProfileStatus.FOSTER_PROFILE_STATUS_PAUSED);
    const update = mocks.clientQuery.mock.calls.find(([sql]) =>
      /UPDATE rescue\.foster_profiles/.test(sql as string)
    );
    expect((update?.[1] as unknown[])[2]).toBe('paused');
  });

  it("only ever writes the caller's own row", async () => {
    mocks.next([profileRow()]);

    await updateMyFosterProfile(mocks.deps, FOSTER, updateReq());

    const update = mocks.clientQuery.mock.calls.find(([sql]) =>
      /UPDATE rescue\.foster_profiles/.test(sql as string)
    );
    expect((update?.[1] as unknown[]).slice(0, 2)).toEqual([RESCUE_ID, FOSTER_ID]);
  });

  it('is NOT_FOUND, and publishes nothing, when the caller has no profile (not an approved foster)', async () => {
    await expect(updateMyFosterProfile(mocks.deps, FOSTER, updateReq())).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('stores empty notes as null', async () => {
    mocks.next([profileRow()]);

    await updateMyFosterProfile(mocks.deps, FOSTER, updateReq({ notes: '   ' }));

    const update = mocks.clientQuery.mock.calls.find(([sql]) =>
      /UPDATE rescue\.foster_profiles/.test(sql as string)
    );
    expect((update?.[1] as unknown[])[8]).toBeNull();
  });

  describe('validation (nothing touches the database)', () => {
    const rejects = async (overrides: Partial<RescueV1.UpdateMyFosterProfileRequest>) => {
      await expect(
        updateMyFosterProfile(mocks.deps, FOSTER, updateReq(overrides))
      ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
      expect(mocks.pool.connect).not.toHaveBeenCalled();
    };

    it('rejects an unspecified status', async () => {
      await rejects({ status: RescueV1.FosterProfileStatus.FOSTER_PROFILE_STATUS_UNSPECIFIED });
    });
    it('rejects a negative or oversized capacity', async () => {
      await rejects({ capacity: -1 });
      await rejects({ capacity: 101 });
    });
    it('rejects a non-integer capacity', async () => {
      await rejects({ capacity: 1.5 });
    });
    it('rejects an unknown or repeated species', async () => {
      await rejects({ species: ['dragon'] });
      await rejects({ species: ['cat', 'cat'] });
    });
    it('rejects an unknown or repeated size', async () => {
      await rejects({ sizes: ['huge'] });
      await rejects({ sizes: ['small', 'small'] });
    });
    it('rejects a date that is not a real YYYY-MM-DD day', async () => {
      await rejects({ availableFrom: '01/07/2026' });
      await rejects({ availableUntil: '2026-02-30' });
    });
    it('rejects an end date before the start date', async () => {
      await rejects({ availableFrom: '2026-09-30', availableUntil: '2026-07-01' });
    });
    it('rejects notes over 500 characters', async () => {
      await rejects({ notes: 'x'.repeat(501) });
    });
    it('rejects a malformed rescue id', async () => {
      await rejects({ rescueId: 'nope' });
    });
  });
});

describe('listFosterProfiles', () => {
  let mocks: Mocks;
  beforeEach(() => {
    mocks = makeMocks();
  });

  const listReq = (
    overrides: Partial<RescueV1.ListFosterProfilesRequest> = {}
  ): RescueV1.ListFosterProfilesRequest => ({
    rescueId: RESCUE_ID,
    statusFilter: RescueV1.FosterProfileStatus.FOSTER_PROFILE_STATUS_UNSPECIFIED,
    speciesFilter: '',
    sizeFilter: '',
    withCapacity: false,
    ...overrides,
  });

  const lastQuery = () => {
    const [sql, params] = mocks.pool.query.mock.calls[0] as [string, unknown[]];
    return { sql: sql.replace(/\s+/g, ' '), params };
  };

  it("returns the rescue's profiles to its own staff", async () => {
    mocks.pool.query.mockResolvedValueOnce({ rows: [profileRow()] });

    const res = await listFosterProfiles(mocks.deps, STAFF, listReq());

    expect(res.profiles).toHaveLength(1);
    expect(res.profiles[0]).toMatchObject({ rescueId: RESCUE_ID, userId: FOSTER_ID });
    expect(lastQuery().sql).toContain('rescue_id = $1');
    expect(lastQuery().params[0]).toBe(RESCUE_ID);
  });

  it('filters by species and size', async () => {
    await listFosterProfiles(
      mocks.deps,
      STAFF,
      listReq({ speciesFilter: 'cat', sizeFilter: 'small' })
    );

    const { sql, params } = lastQuery();
    expect(sql).toContain('= ANY(species)');
    expect(sql).toContain('= ANY(sizes)');
    expect(params.slice(0, 3)).toEqual([RESCUE_ID, 'cat', 'small']);
  });

  it('filters by status and capacity above zero', async () => {
    await listFosterProfiles(
      mocks.deps,
      STAFF,
      listReq({
        statusFilter: RescueV1.FosterProfileStatus.FOSTER_PROFILE_STATUS_AVAILABLE,
        withCapacity: true,
      })
    );

    const { sql, params } = lastQuery();
    expect(sql).toContain('capacity > 0');
    expect(params).toContain('available');
  });

  it('keeps only fosters free for the whole date window; an open end or start counts as free', async () => {
    await listFosterProfiles(
      mocks.deps,
      STAFF,
      listReq({ windowStart: '2026-07-10', windowEnd: '2026-07-20' })
    );

    const { sql, params } = lastQuery();
    expect(sql).toMatch(/\(available_from IS NULL OR available_from <= \$2::date\)/);
    expect(sql).toMatch(/\(available_until IS NULL OR available_until >= \$3::date\)/);
    expect(params.slice(0, 3)).toEqual([RESCUE_ID, '2026-07-10', '2026-07-20']);
  });

  it('treats a lone window date as a single day', async () => {
    await listFosterProfiles(mocks.deps, STAFF, listReq({ windowEnd: '2026-07-20' }));

    const { params } = lastQuery();
    expect(params.slice(0, 3)).toEqual([RESCUE_ID, '2026-07-20', '2026-07-20']);
  });

  it('refuses staff of another rescue', async () => {
    await expect(
      listFosterProfiles(mocks.deps, OTHER_RESCUE_STAFF, listReq())
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(mocks.pool.query).not.toHaveBeenCalled();
  });

  it('refuses a signed-in user with no staff permission, including the foster themself', async () => {
    await expect(listFosterProfiles(mocks.deps, FOSTER, listReq())).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('rejects unknown species or size filters, bad dates and an inverted window', async () => {
    for (const bad of [
      listReq({ speciesFilter: 'dragon' }),
      listReq({ sizeFilter: 'huge' }),
      listReq({ windowStart: 'tomorrow' }),
      listReq({ windowStart: '2026-07-20', windowEnd: '2026-07-10' }),
      listReq({ rescueId: '' }),
    ]) {
      await expect(listFosterProfiles(mocks.deps, STAFF, bad)).rejects.toMatchObject({
        code: 'INVALID_ARGUMENT',
      });
    }
    expect(mocks.pool.query).not.toHaveBeenCalled();
  });
});

describe('approving a foster application creates the profile', () => {
  let mocks: Mocks;
  beforeEach(() => {
    mocks = makeMocks();
  });

  const applicationRow = (overrides: Record<string, unknown> = {}) => ({
    application_id: APPLICATION_ID,
    rescue_id: RESCUE_ID,
    user_id: FOSTER_ID,
    kind: 'foster',
    status: 'submitted',
    answers: { speciesComfort: ['cat', 'rabbit'] },
    decided_by: null,
    decided_at: null,
    decision_note: null,
    created_at: new Date('2026-06-01T10:00:00Z'),
    updated_at: new Date('2026-06-01T10:00:00Z'),
    ...overrides,
  });
  const approvedRow = applicationRow({
    status: 'approved',
    decided_by: STAFF_ID,
    decided_at: new Date('2026-06-02T09:00:00Z'),
  });
  const approve = (applicationId = APPLICATION_ID) =>
    decideRecruitmentApplication(mocks.deps, STAFF, {
      applicationId,
      decision: RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_APPROVED,
    });
  const profileInsert = () =>
    mocks.clientQuery.mock.calls.find(([sql]) =>
      /INSERT INTO rescue\.foster_profiles/.test(sql as string)
    );

  it('inserts a paused, zero-capacity profile seeded with the species they said they are comfortable with', async () => {
    mocks.next([applicationRow()]);
    mocks.next([approvedRow]);
    mocks.next([{ user_id: FOSTER_ID }]);

    await approve();

    expect(profileInsert()?.[1]).toEqual([RESCUE_ID, FOSTER_ID, ['cat', 'rabbit']]);
    expect(profileInsert()?.[0]).toMatch(/ON CONFLICT .* DO NOTHING/s);
    const creates = publishedOn(mocks, 'rescue.actionTaken').filter(
      e => e.payload.aggregateType === 'foster_profile'
    );
    expect(creates).toHaveLength(1);
    expect(creates[0].payload).toMatchObject({
      aggregateId: FOSTER_ID,
      action: 'create',
      actorUserId: STAFF_ID,
      payload: { rescueId: RESCUE_ID },
    });
  });

  it('writes no profile audit when the profile already existed', async () => {
    mocks.next([applicationRow()]);
    mocks.next([approvedRow]);
    mocks.next([]);

    await approve();

    expect(profileInsert()).toBeDefined();
    expect(
      publishedOn(mocks, 'rescue.actionTaken').filter(
        e => e.payload.aggregateType === 'foster_profile'
      )
    ).toHaveLength(0);
  });

  it('creates no profile when a foster application is declined', async () => {
    mocks.next([applicationRow()]);
    mocks.next([applicationRow({ status: 'declined', decided_by: STAFF_ID })]);

    await decideRecruitmentApplication(mocks.deps, STAFF, {
      applicationId: APPLICATION_ID,
      decision: RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_DECLINED,
    });

    expect(profileInsert()).toBeUndefined();
  });

  it('creates no profile when a volunteer application is approved', async () => {
    mocks.next([applicationRow({ kind: 'volunteer' })]);
    mocks.next([{ ...approvedRow, kind: 'volunteer' }]);

    await approve();

    expect(profileInsert()).toBeUndefined();
  });
});
