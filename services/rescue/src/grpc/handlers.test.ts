import type { NatsConnection } from 'nats';
import type { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Principal } from '@adopt-dont-shop/authz';
import {
  PLAN_CATALOGUE,
  type Permission,
  type RescueId,
  type UserId,
} from '@adopt-dont-shop/lib.types';
import { RescueV1, type CreateRescueRequest } from '@adopt-dont-shop/proto';

import {
  countRescues,
  createRescue,
  registerRescue,
  deleteRescue,
  getRescue,
  getRescueNames,
  getRescueLocations,
  getRescueStatistics,
  HandlerError,
  inviteStaff,
  listRescues,
  sendRescueEmail,
  updateRescue,
  updateRescuePlan,
  clearRescuePlanOverride,
  verifyRescue,
  type HandlerDeps,
} from './handlers.js';

// --- Fixtures --------------------------------------------------------

const RESCUE_ID = 'rsc-1';

const STAFF: Principal = {
  userId: 'usr-staff' as UserId,
  roles: ['rescue_staff'],
  permissions: [
    'rescues.read' as Permission,
    'rescues.update' as Permission,
    'staff.create' as Permission,
  ],
  rescueId: RESCUE_ID as RescueId,
};

const OTHER_STAFF: Principal = {
  userId: 'usr-other' as UserId,
  roles: ['rescue_staff'],
  permissions: [
    'rescues.update' as Permission,
    'staff.create' as Permission,
    'rescues.read' as Permission,
  ],
  rescueId: 'rsc-2' as RescueId,
};

const ADOPTER: Principal = {
  userId: 'usr-adopter' as UserId,
  roles: ['adopter'],
  permissions: ['rescues.read' as Permission],
};

// A real adopter / public browser: authenticated but NOT granted
// rescues.read (ADS-1168). Sees verified rescues only, field-masked.
const PUBLIC_ADOPTER: Principal = {
  userId: 'usr-public' as UserId,
  roles: ['adopter'],
  permissions: [],
};

const ADMIN: Principal = {
  userId: 'usr-admin' as UserId,
  roles: ['admin'],
  permissions: [
    'admin.security.manage' as Permission,
    'rescues.create' as Permission,
    'rescues.read' as Permission,
    'rescues.update' as Permission,
  ],
};

function rescueRow(overrides: Record<string, unknown> = {}) {
  return {
    rescue_id: 'rsc-1',
    name: 'Pawsome',
    email: 'hi@p.example',
    phone: null,
    address: '1 High St',
    city: 'London',
    state: null,
    zip_code: 'SW1A 1AA',
    country: 'GB',
    website: null,
    donation_url: null,
    description: null,
    mission: null,
    companies_house_number: null,
    charity_registration_number: null,
    contact_person: 'Alex',
    contact_title: null,
    contact_email: null,
    contact_phone: null,
    status: 'pending',
    verified_at: null,
    verified_by: null,
    verification_source: null,
    verification_failure_reason: null,
    settings: {},
    plan: 'free',
    plan_expires_at: null,
    plan_override: false,
    accepts_foster_applications: false,
    accepts_volunteer_applications: false,
    version: 0,
    created_at: new Date('2026-06-01T00:00:00Z'),
    updated_at: new Date('2026-06-01T00:00:00Z'),
    ...overrides,
  };
}

function makeMocks() {
  const client = { query: vi.fn(), release: vi.fn() };
  const pool = { connect: vi.fn().mockResolvedValue(client), query: vi.fn() };
  const natsPublish = vi.fn();
  // JetStream publish routes to the same spy so existing publish assertions
  // keep working; withTransaction now publishes via nats.jetstream().publish().
  const nats = { publish: natsPublish, jetstream: () => ({ publish: natsPublish }) };
  const deps: HandlerDeps = {
    pool: pool as unknown as Pool,
    nats: nats as unknown as NatsConnection,
  };
  return { deps, poolMock: pool, clientMock: client, natsMock: nats };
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

const BASE_CREATE: CreateRescueRequest = {
  name: 'Pawsome',
  email: 'hi@p.example',
  address: '1 High St',
  city: 'London',
  postcode: 'SW1A 1AA',
  contactPerson: 'Alex',
};

// --- createRescue ----------------------------------------------------

describe('createRescue', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('rejects missing required fields', async () => {
    await expect(
      createRescue(mocks.deps, ADMIN, { ...BASE_CREATE, name: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await expect(
      createRescue(mocks.deps, ADMIN, { ...BASE_CREATE, email: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await expect(
      createRescue(mocks.deps, ADMIN, { ...BASE_CREATE, address: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await expect(
      createRescue(mocks.deps, ADMIN, { ...BASE_CREATE, contactPerson: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it.each(['United Kingdom', 'gb', 'G', 'GBR'])(
    'rejects country %j that is not an ISO 3166-1 alpha-2 code',
    async country => {
      await expect(
        createRescue(mocks.deps, ADMIN, { ...BASE_CREATE, country })
      ).rejects.toMatchObject({
        code: 'INVALID_ARGUMENT',
        message: expect.stringMatching(/country/),
      });
      expect(mocks.clientMock.query).not.toHaveBeenCalled();
    }
  );

  it('PERMISSION_DENIED when caller lacks rescues.create', async () => {
    await expect(createRescue(mocks.deps, ADOPTER, BASE_CREATE)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('inserts in a transaction and publishes rescue.created AFTER commit', async () => {
    const order: string[] = [];
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      // event_outbox INSERT/DELETE are withTransaction's outbox plumbing —
      // not part of the handler's own query sequence, so keep them out of `order`.
      if (!sql.includes('event_outbox')) order.push(sql.trim().split(/\s+/)[0]);
      return { rows: [rescueRow()] };
    });
    mocks.natsMock.publish.mockImplementation(() => order.push('NATS_PUBLISH'));

    const res = await createRescue(mocks.deps, ADMIN, BASE_CREATE);
    expect(res.rescue?.name).toBe('Pawsome');
    expect(res.rescue?.status).toBe(RescueV1.RescueStatus.RESCUE_STATUS_PENDING);
    expect(order).toEqual(['BEGIN', 'INSERT', 'COMMIT', 'NATS_PUBLISH']);
  });

  it.each([
    ['rescues_name_key', /name/],
    ['rescues_email_key', /email/],
    ['rescues_companies_house_number_key', /companies house number/],
    ['rescues_charity_registration_number_key', /charity registration number/],
  ])('answers ALREADY_EXISTS naming the field when %s is violated', async (constraint, field) => {
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      if (String(sql).includes('INSERT INTO rescue.rescues')) {
        throw Object.assign(new Error('duplicate key'), { code: '23505', constraint });
      }
      return { rows: [] };
    });

    await expect(createRescue(mocks.deps, ADMIN, BASE_CREATE)).rejects.toMatchObject({
      code: 'ALREADY_EXISTS',
      message: expect.stringMatching(field),
    });
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('answers ALREADY_EXISTS for a unique violation on an unrecognised constraint', async () => {
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      if (String(sql).includes('INSERT INTO rescue.rescues')) {
        throw Object.assign(new Error('duplicate key'), { code: '23505' });
      }
      return { rows: [] };
    });

    await expect(createRescue(mocks.deps, ADMIN, BASE_CREATE)).rejects.toMatchObject({
      code: 'ALREADY_EXISTS',
    });
  });
});

// --- registerRescue (public sign-up) ----------------------------------

describe('registerRescue', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  const REGISTER = { rescue: BASE_CREATE, ownerUserId: 'owner-1' };

  it('rejects missing required rescue fields and a missing owner without touching the db', async () => {
    await expect(
      registerRescue(mocks.deps, null, { ...REGISTER, rescue: { ...BASE_CREATE, name: '' } })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await expect(
      registerRescue(mocks.deps, null, {
        ...REGISTER,
        rescue: { ...BASE_CREATE, contactPerson: '' },
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await expect(
      registerRescue(mocks.deps, null, { ...REGISTER, ownerUserId: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(mocks.clientMock.query).not.toHaveBeenCalled();
  });

  it('needs no principal: creates a pending rescue and its verified owner in one transaction, then publishes', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    const order: string[] = [];
    const sqls: string[] = [];
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      if (!sql.includes('event_outbox')) {
        order.push(sql.trim().split(/\s+/)[0]);
        sqls.push(sql);
      }
      return { rows: [rescueRow()] };
    });
    mocks.natsMock.publish.mockImplementation(() => order.push('NATS_PUBLISH'));

    const res = await registerRescue(mocks.deps, null, REGISTER);

    expect(res.rescue?.status).toBe(RescueV1.RescueStatus.RESCUE_STATUS_PENDING);
    expect(order).toEqual(['BEGIN', 'SELECT', 'INSERT', 'INSERT', 'COMMIT', 'NATS_PUBLISH']);
    expect(sqls[2]).toContain("'pending'");
    expect(sqls[3]).toContain('rescue.staff_members');
    const staffParams = mocks.clientMock.query.mock.calls.find(([sql]) =>
      String(sql).includes('rescue.staff_members')
    )?.[1] as unknown[];
    expect(staffParams).toContain('owner-1');
  });

  it('makes the registering owner a rescue admin', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    mocks.clientMock.query.mockResolvedValue({ rows: [rescueRow()] });

    await registerRescue(mocks.deps, null, REGISTER);

    const staffInsert = String(
      mocks.clientMock.query.mock.calls.find(([sql]) =>
        String(sql).includes('INSERT INTO rescue.staff_members')
      )?.[0]
    );
    expect(staffInsert).toMatch(/is_admin/);
    expect(staffInsert.replace(/\s+/g, ' ')).toMatch(/now\(\), now\(\), true\)/);
  });

  it('takes the per-user staff lock before inserting the rescue and its owner', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    mocks.clientMock.query.mockResolvedValue({ rows: [rescueRow()] });

    await registerRescue(mocks.deps, null, REGISTER);

    const calls = mocks.clientMock.query.mock.calls
      .map(([sql, params]) => ({ sql: String(sql), params }))
      .filter(({ sql }) => sql !== 'BEGIN' && !sql.includes('event_outbox'));
    expect(calls[0].sql).toMatch(/pg_advisory_xact_lock\(hashtext\(\$1\)\)/);
    expect(calls[0].params).toEqual(['owner-1']);
    expect(calls[1].sql).toContain('INSERT INTO rescue.rescues');
  });

  it('is idempotent on owner_user_id: a retry that already has a rescue gets it back, no duplicate created', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [rescueRow({ rescue_id: 'rsc-existing' })],
    });

    const res = await registerRescue(mocks.deps, null, REGISTER);

    expect(res.rescue?.rescueId).toBe('rsc-existing');
    expect(mocks.clientMock.query).not.toHaveBeenCalled();
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('answers ALREADY_EXISTS when another rescue holds these details (unique violation)', async () => {
    mocks.poolMock.query.mockResolvedValue({ rows: [] });
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      if (String(sql).includes('INSERT INTO rescue.rescues')) {
        throw Object.assign(new Error('duplicate key'), { code: '23505' });
      }
      return { rows: [] };
    });

    await expect(registerRescue(mocks.deps, null, REGISTER)).rejects.toMatchObject({
      code: 'ALREADY_EXISTS',
    });
  });

  it('names the taken field when another rescue already uses this email', async () => {
    mocks.poolMock.query.mockResolvedValue({ rows: [] });
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      if (String(sql).includes('INSERT INTO rescue.rescues')) {
        throw Object.assign(new Error('duplicate key'), {
          code: '23505',
          constraint: 'rescues_email_key',
        });
      }
      return { rows: [] };
    });

    await expect(registerRescue(mocks.deps, null, REGISTER)).rejects.toMatchObject({
      code: 'ALREADY_EXISTS',
      message: expect.stringMatching(/email/),
    });
  });

  it('returns the rescue a concurrent call for the same owner just created, on a unique violation', async () => {
    mocks.poolMock.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [rescueRow({ rescue_id: 'rsc-winner' })] });
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      if (String(sql).includes('INSERT INTO rescue.rescues')) {
        throw Object.assign(new Error('duplicate key'), { code: '23505' });
      }
      return { rows: [] };
    });

    const res = await registerRescue(mocks.deps, null, REGISTER);

    expect(res.rescue?.rescueId).toBe('rsc-winner');
  });
});

// --- rescue coordinates ----------------------------------------------

describe('rescue coordinates', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  const LONDON = { latitude: 51.5, longitude: -0.12 };

  it('stores geocoded coordinates when a rescue is created', async () => {
    const geocode = vi.fn().mockResolvedValue(LONDON);
    mocks.clientMock.query.mockResolvedValue({ rows: [rescueRow()] });

    await createRescue({ ...mocks.deps, geocode }, ADMIN, BASE_CREATE);

    expect(geocode).toHaveBeenCalledWith('SW1A 1AA');
    const insert = mocks.clientMock.query.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO rescue.rescues')
    );
    expect(insert?.[1]).toEqual(expect.arrayContaining([51.5, -0.12]));
  });

  it('still creates the rescue, without coordinates, when geocoding fails', async () => {
    const geocode = vi.fn().mockResolvedValue(undefined);
    mocks.clientMock.query.mockResolvedValue({ rows: [rescueRow()] });

    const res = await createRescue({ ...mocks.deps, geocode }, ADMIN, BASE_CREATE);

    expect(res.rescue?.name).toBe('Pawsome');
    const insert = mocks.clientMock.query.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO rescue.rescues')
    );
    expect(insert?.[1].slice(-2)).toEqual([null, null]);
  });

  it('does not geocode non-UK rescues', async () => {
    const geocode = vi.fn();
    mocks.clientMock.query.mockResolvedValue({ rows: [rescueRow({ country: 'FR' })] });

    await createRescue({ ...mocks.deps, geocode }, ADMIN, { ...BASE_CREATE, country: 'FR' });

    expect(geocode).not.toHaveBeenCalled();
  });

  it('re-geocodes when the postcode changes and clears stale coordinates on failure', async () => {
    const geocode = vi.fn().mockResolvedValueOnce(LONDON).mockResolvedValueOnce(undefined);
    mocks.poolMock.query.mockResolvedValue({ rows: [rescueRow()] });
    mocks.clientMock.query.mockResolvedValue({ rows: [rescueRow()] });
    const deps = { ...mocks.deps, geocode };

    await updateRescue(deps, STAFF, { rescueId: 'rsc-1', postcode: 'M1 1AE' } as never);
    await updateRescue(deps, STAFF, { rescueId: 'rsc-1', postcode: 'ZZ9 9ZZ' } as never);

    const updates = mocks.clientMock.query.mock.calls.filter(([sql]) =>
      String(sql).includes('UPDATE rescue.rescues')
    );
    expect(updates[0][1]).toEqual(expect.arrayContaining(['M1 1AE', 51.5, -0.12]));
    expect(updates[1][1]).toEqual(expect.arrayContaining(['ZZ9 9ZZ', null, null]));
  });

  it('does not geocode (or clear coordinates) when the stored postcode and country are resubmitted', async () => {
    const geocode = vi.fn().mockResolvedValue(undefined);
    mocks.poolMock.query.mockResolvedValue({ rows: [rescueRow()] });
    mocks.clientMock.query.mockResolvedValue({ rows: [rescueRow()] });

    await updateRescue({ ...mocks.deps, geocode }, STAFF, {
      rescueId: 'rsc-1',
      name: 'Renamed',
      postcode: 'SW1A 1AA',
      country: 'GB',
    } as never);

    expect(geocode).not.toHaveBeenCalled();
    const update = mocks.clientMock.query.mock.calls.find(([sql]) =>
      String(sql).includes('UPDATE rescue.rescues')
    );
    expect(String(update?.[0])).not.toMatch(/latitude/);
  });

  it('leaves coordinates alone when the postcode is not updated', async () => {
    const geocode = vi.fn();
    mocks.poolMock.query.mockResolvedValue({ rows: [rescueRow()] });
    mocks.clientMock.query.mockResolvedValue({ rows: [rescueRow()] });

    await updateRescue({ ...mocks.deps, geocode }, STAFF, {
      rescueId: 'rsc-1',
      name: 'Renamed',
    } as never);

    expect(geocode).not.toHaveBeenCalled();
  });
});

describe('getRescueLocations', () => {
  let mocks: ReturnType<typeof makeMocks>;
  const ID_A = '11111111-1111-4111-8111-111111111111';
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('resolves locations for a caller without rescues.read (ADS-1473)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [{ rescue_id: ID_A, latitude: 51.5, longitude: -0.12 }],
    });

    const res = await getRescueLocations(mocks.deps, PUBLIC_ADOPTER, { rescueIds: [ID_A] });

    expect(res.locations).toEqual([{ rescueId: ID_A, latitude: 51.5, longitude: -0.12 }]);
  });

  it('returns coordinates for verified, geocoded rescues only', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [{ rescue_id: ID_A, latitude: 51.5, longitude: -0.12 }],
    });

    const res = await getRescueLocations(mocks.deps, ADOPTER, {
      rescueIds: [ID_A, ID_A, 'not-a-uuid'],
    });

    expect(res.locations).toEqual([{ rescueId: ID_A, latitude: 51.5, longitude: -0.12 }]);
    const [sql, params] = mocks.poolMock.query.mock.calls[0];
    expect(sql).toMatch(/status = 'verified'/);
    expect(params).toEqual([[ID_A]]);
  });

  it('never resolves a non-verified rescue, regardless of caller permission', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });

    const res = await getRescueLocations(mocks.deps, PUBLIC_ADOPTER, { rescueIds: [ID_A] });

    expect(res.locations).toEqual([]);
    const [sql] = mocks.poolMock.query.mock.calls[0];
    expect(sql).toMatch(/status = 'verified'/);
  });

  it('skips the query when no valid ids are supplied', async () => {
    const res = await getRescueLocations(mocks.deps, ADOPTER, { rescueIds: ['nope'] });

    expect(res.locations).toEqual([]);
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
  });

  it('INVALID_ARGUMENT for more than 100 ids', async () => {
    const ids = Array.from({ length: 101 }, (_, i) => `id-${i}`);
    await expect(getRescueLocations(mocks.deps, ADOPTER, { rescueIds: ids })).rejects.toMatchObject(
      { code: 'INVALID_ARGUMENT' }
    );
  });
});

// --- getRescue -------------------------------------------------------

describe('getRescue', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('returns the rescue for any rescues.read holder', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow()] });
    const res = await getRescue(mocks.deps, ADOPTER, { rescueId: 'rsc-1' });
    expect(res.rescue?.rescueId).toBe('rsc-1');
  });

  it('NOT_FOUND when missing/soft-deleted', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await expect(getRescue(mocks.deps, ADOPTER, { rescueId: 'ghost' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  // --- ADS-1168: callers without rescues.read see verified rescues only ---

  it('serves a verified rescue (masked) to a caller without rescues.read', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow({ status: 'verified' })] });
    const res = await getRescue(mocks.deps, PUBLIC_ADOPTER, { rescueId: 'rsc-1' });
    expect(res.rescue?.rescueId).toBe('rsc-1');
    expect(res.rescue?.status).toBe(RescueV1.RescueStatus.RESCUE_STATUS_VERIFIED);
  });

  it('NOT_FOUND (existence not leaked) for a non-verified rescue to a caller without rescues.read', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow({ status: 'pending' })] });
    await expect(
      getRescue(mocks.deps, PUBLIC_ADOPTER, { rescueId: 'rsc-1' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('lets a rescues.read holder fetch a non-verified rescue', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow({ status: 'pending' })] });
    const res = await getRescue(mocks.deps, STAFF, { rescueId: 'rsc-1' });
    expect(res.rescue?.rescueId).toBe('rsc-1');
    expect(res.rescue?.status).toBe(RescueV1.RescueStatus.RESCUE_STATUS_PENDING);
  });

  // --- ADS-1168: anonymous (logged-out) visitors ---

  it('serves a verified rescue to an anonymous visitor with only basic public fields', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [
        rescueRow({
          status: 'verified',
          companies_house_number: '12345678',
          contact_email: 'staff@p.example',
        }),
      ],
    });
    const res = await getRescue(mocks.deps, null, { rescueId: 'rsc-1' });
    // Basic public details are visible…
    expect(res.rescue?.name).toBe('Pawsome');
    expect(res.rescue?.city).toBe('London');
    // …but sensitive contact / registration fields are masked for anonymous.
    expect(res.rescue?.email).toBe('');
    expect(res.rescue?.contactEmail).toBeUndefined();
    expect(res.rescue?.phone).toBeUndefined();
    expect(res.rescue?.address).toBe('');
    expect(res.rescue?.companiesHouseNumber).toBeUndefined();
  });

  it('shows the donation link to an anonymous visitor of a verified rescue', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [rescueRow({ status: 'verified', donation_url: 'https://www.justgiving.com/pawsome' })],
    });
    const res = await getRescue(mocks.deps, null, { rescueId: 'rsc-1' });
    expect(res.rescue?.donationUrl).toBe('https://www.justgiving.com/pawsome');
  });

  it('omits the donation link when the rescue has none', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow({ status: 'verified' })] });
    const res = await getRescue(mocks.deps, null, { rescueId: 'rsc-1' });
    expect(res.rescue?.donationUrl).toBeUndefined();
  });

  it('tells an anonymous visitor which recruitment applications the rescue accepts', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [
        rescueRow({
          status: 'verified',
          accepts_foster_applications: true,
          accepts_volunteer_applications: false,
        }),
      ],
    });
    const res = await getRescue(mocks.deps, null, { rescueId: 'rsc-1' });
    expect(res.rescue?.acceptsFosterApplications).toBe(true);
    expect(res.rescue?.acceptsVolunteerApplications).toBe(false);
  });

  it('tells a signed-in adopter which recruitment applications the rescue accepts', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [rescueRow({ status: 'verified', accepts_volunteer_applications: true })],
    });
    const res = await getRescue(mocks.deps, PUBLIC_ADOPTER, { rescueId: 'rsc-1' });
    expect(res.rescue?.acceptsFosterApplications).toBe(false);
    expect(res.rescue?.acceptsVolunteerApplications).toBe(true);
  });

  it('NOT_FOUND (existence not leaked) for a non-verified rescue to an anonymous visitor', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow({ status: 'pending' })] });
    await expect(getRescue(mocks.deps, null, { rescueId: 'rsc-1' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

// --- field-level permission enforcement (ADS-1037) --------------------
//
// fieldMask/fieldWriteGuard, called directly on the gRPC handlers (not
// through the gateway) — this is the enforcement boundary the field
// permission admin UI configures but nothing previously read.

describe('field-level permission enforcement (ADS-1037)', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it("getRescue hides companiesHouseNumber and settingsJson from an adopter (access level 'none')", async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [rescueRow({ companies_house_number: '12345678', settings: { adoptionPolicies: {} } })],
    });
    const res = await getRescue(mocks.deps, ADOPTER, { rescueId: 'rsc-1' });
    expect(res.rescue?.companiesHouseNumber).toBeUndefined();
    expect(res.rescue?.settingsJson).toBe('');
  });

  it('getRescue keeps companiesHouseNumber and settingsJson visible to admin (read/write access)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [rescueRow({ companies_house_number: '12345678', settings: { adoptionPolicies: {} } })],
    });
    const res = await getRescue(mocks.deps, ADMIN, { rescueId: 'rsc-1' });
    expect(res.rescue?.companiesHouseNumber).toBe('12345678');
    expect(JSON.parse(res.rescue?.settingsJson ?? '')).toEqual({ adoptionPolicies: {} });
  });

  it("getRescue hides plan and version from an adopter (configured 'none' for that role)", async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [rescueRow({ plan: 'growth', version: 4 })],
    });
    const res = await getRescue(mocks.deps, ADOPTER, { rescueId: 'rsc-1' });
    // adopter.plan / adopter.version are configured 'none' — masked.
    expect(res.rescue?.plan).toBe('');
    expect(res.rescue?.version).toBeUndefined();
  });

  it('listRescues masks every row in the page the same way as getRescue', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [rescueRow({ companies_house_number: '12345678' })],
    });
    const res = await listRescues(mocks.deps, ADOPTER, {
      limit: 10,
      statusFilter: RescueV1.RescueStatus.RESCUE_STATUS_UNSPECIFIED,
    } as never);
    expect(res.rescues[0]?.companiesHouseNumber).toBeUndefined();
  });

  it('listRescues forces verified-only and public masking for an anonymous visitor (ADS-1168)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [
        rescueRow({ status: 'verified', contact_email: 'staff@p.example', email: 'hi@p.example' }),
      ],
    });
    // Even asking for pending, an anonymous caller is pinned to verified-only.
    const res = await listRescues(mocks.deps, null, {
      limit: 10,
      statusFilter: RescueV1.RescueStatus.RESCUE_STATUS_PENDING,
    } as never);
    const sql = mocks.poolMock.query.mock.calls[0][0] as string;
    const params = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    expect(sql).toMatch(/status = \$1/);
    expect(params[0]).toBe('verified');
    // Basic public fields shown, sensitive ones masked.
    expect(res.rescues[0]?.name).toBe('Pawsome');
    expect(res.rescues[0]?.city).toBe('London');
    expect(res.rescues[0]?.email).toBe('');
    expect(res.rescues[0]?.contactEmail).toBeUndefined();
  });

  it('updateRescue rejects the whole write when a field is not writable for the role', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow()] });
    // moderator.settingsJson is 'none' in the field-permission defaults.
    // No current RBAC grant gives moderator rescues.update — this
    // principal is constructed directly to exercise the write-guard
    // mechanism at the handler boundary, independent of the DB-seeded
    // permission grants.
    const moderatorWithUpdate: Principal = {
      userId: 'usr-mod' as UserId,
      roles: ['moderator'],
      permissions: ['rescues.update' as Permission],
      rescueId: RESCUE_ID as RescueId,
    };

    await expect(
      updateRescue(mocks.deps, moderatorWithUpdate, {
        rescueId: 'rsc-1',
        settingsJson: '{"x":1}',
      } as never)
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(mocks.clientMock.query).not.toHaveBeenCalled();
  });

  it('updateRescue allows a write when every supplied field is writable for the role', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow()] });
    mocks.clientMock.query.mockImplementation(async () => ({
      rows: [rescueRow({ name: 'Pawsome 2' })],
    }));

    const res = await updateRescue(mocks.deps, STAFF, {
      rescueId: 'rsc-1',
      name: 'Pawsome 2',
    } as never);
    expect(res.rescue?.name).toBe('Pawsome 2');
  });

  it("updateRescue masks the response the same way Get/List do — Update can't be used to read back a field the role can't see (write success path)", async () => {
    // rescue_staff.verifiedBy is 'none' in the field-permission defaults —
    // Get/List already hide it. The updated row DOES carry a real
    // verified_by; the response must not leak it just because it came
    // back from an UPDATE ... RETURNING instead of a SELECT.
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow()] });
    mocks.clientMock.query.mockImplementation(async () => ({
      rows: [rescueRow({ name: 'Pawsome 2', verified_by: 'usr-admin' })],
    }));

    const res = await updateRescue(mocks.deps, STAFF, {
      rescueId: 'rsc-1',
      name: 'Pawsome 2',
    } as never);
    expect(res.rescue?.name).toBe('Pawsome 2');
    expect(res.rescue?.verifiedBy).toBeUndefined();
  });

  it('updateRescue masks the response on the no-op path too (no fields supplied)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [rescueRow({ verified_by: 'usr-admin' })],
    });

    const res = await updateRescue(mocks.deps, STAFF, { rescueId: 'rsc-1' } as never);
    expect(mocks.clientMock.query).not.toHaveBeenCalled();
    expect(res.rescue?.verifiedBy).toBeUndefined();
  });
});

// --- listRescues -----------------------------------------------------

describe('listRescues', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('defaults to verified-only when status_filter is UNSPECIFIED', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await listRescues(mocks.deps, ADOPTER, {
      limit: 0,
      statusFilter: RescueV1.RescueStatus.RESCUE_STATUS_UNSPECIFIED,
    } as never);
    const params = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    expect(params).toContain('verified');
  });

  it('honours a concrete status filter (admin scoping)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await listRescues(mocks.deps, ADMIN, {
      limit: 0,
      statusFilter: RescueV1.RescueStatus.RESCUE_STATUS_PENDING,
    } as never);
    const params = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    expect(params).toContain('pending');
  });

  it('rejects limit over the max', async () => {
    await expect(
      listRescues(mocks.deps, ADOPTER, {
        limit: 200,
        statusFilter: RescueV1.RescueStatus.RESCUE_STATUS_UNSPECIFIED,
      } as never)
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('returns next_cursor when more rows exist', async () => {
    const rows = Array.from({ length: 3 }, (_, i) =>
      rescueRow({ rescue_id: `rsc-${i}`, created_at: new Date(2026, 5, 3 - i) })
    );
    mocks.poolMock.query.mockResolvedValueOnce({ rows });
    const res = await listRescues(mocks.deps, ADMIN, {
      limit: 2,
      statusFilter: RescueV1.RescueStatus.RESCUE_STATUS_UNSPECIFIED,
    } as never);
    expect(res.rescues).toHaveLength(2);
    expect(res.nextCursor).toBeDefined();
  });

  it('offset mode (page set) returns a real total and a LIMIT/OFFSET page, not a cursor', async () => {
    const rows = [rescueRow({ rescue_id: 'rsc-0' }), rescueRow({ rescue_id: 'rsc-1' })];
    mocks.poolMock.query
      .mockResolvedValueOnce({ rows }) // page SELECT
      .mockResolvedValueOnce({ rows: [{ total: '42' }] }); // COUNT(*)
    const res = await listRescues(mocks.deps, ADMIN, {
      page: 3,
      limit: 10,
      statusFilter: RescueV1.RescueStatus.RESCUE_STATUS_UNSPECIFIED,
    } as never);
    expect(res.total).toBe(42);
    expect(res.nextCursor).toBeUndefined();
    const pageSql = mocks.poolMock.query.mock.calls[0][0] as string;
    const pageParams = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    expect(pageSql).toContain('OFFSET');
    // limit 10, offset (3 - 1) * 10 = 20
    expect(pageParams).toEqual(expect.arrayContaining([10, 20]));
    const countSql = mocks.poolMock.query.mock.calls[1][0] as string;
    expect(countSql).toContain('COUNT(*)');
  });

  it('all-statuses scope requires the platform-admin permission', async () => {
    await expect(
      listRescues(mocks.deps, ADOPTER, {
        page: 1,
        limit: 20,
        allStatuses: true,
        statusFilter: RescueV1.RescueStatus.RESCUE_STATUS_UNSPECIFIED,
      } as never)
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('all-statuses (admin) drops the status filter so pending/suspended are visible', async () => {
    mocks.poolMock.query
      .mockResolvedValueOnce({ rows: [rescueRow()] })
      .mockResolvedValueOnce({ rows: [{ total: '5' }] });
    const res = await listRescues(mocks.deps, ADMIN, {
      page: 1,
      limit: 20,
      allStatuses: true,
      statusFilter: RescueV1.RescueStatus.RESCUE_STATUS_UNSPECIFIED,
    } as never);
    expect(res.total).toBe(5);
    // no verified-only default was applied
    const pageParams = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    expect(pageParams).not.toContain('verified');
  });
});

// --- listRescues authorization scheme (ADS-1157 + ADS-1168) ----------

describe('listRescues authorization scheme (ADS-1157 + ADS-1168)', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  // ADS-1157 — a non-verified status filter is a platform-admin scope.
  it('denies a concrete non-verified status filter to a rescues.read holder without admin.security.manage', async () => {
    for (const statusFilter of [
      RescueV1.RescueStatus.RESCUE_STATUS_PENDING,
      RescueV1.RescueStatus.RESCUE_STATUS_SUSPENDED,
      RescueV1.RescueStatus.RESCUE_STATUS_REJECTED,
      RescueV1.RescueStatus.RESCUE_STATUS_INACTIVE,
    ]) {
      await expect(
        listRescues(mocks.deps, STAFF, { limit: 0, statusFilter } as never)
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    }
    // No non-verified enumeration query ever ran.
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
  });

  it('lets a rescues.read holder request the verified filter explicitly', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await listRescues(mocks.deps, STAFF, {
      limit: 0,
      statusFilter: RescueV1.RescueStatus.RESCUE_STATUS_VERIFIED,
    } as never);
    const params = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    expect(params).toContain('verified');
  });

  it('admin.security.manage holder may enumerate a non-verified status', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await listRescues(mocks.deps, ADMIN, {
      limit: 0,
      statusFilter: RescueV1.RescueStatus.RESCUE_STATUS_SUSPENDED,
    } as never);
    const params = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    expect(params).toContain('suspended');
  });

  it('super_admin may enumerate a non-verified status', async () => {
    const superAdmin: Principal = {
      userId: 'usr-super' as UserId,
      roles: ['super_admin'],
      permissions: [],
    };
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await listRescues(mocks.deps, superAdmin, {
      limit: 0,
      statusFilter: RescueV1.RescueStatus.RESCUE_STATUS_PENDING,
    } as never);
    const params = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    expect(params).toContain('pending');
  });

  // ADS-1168 — callers without rescues.read are served verified-only.
  it('forces the verified filter for a caller without rescues.read even when a non-verified status is requested', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await listRescues(mocks.deps, PUBLIC_ADOPTER, {
      limit: 0,
      statusFilter: RescueV1.RescueStatus.RESCUE_STATUS_PENDING,
    } as never);
    const params = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    expect(params).toContain('verified');
    expect(params).not.toContain('pending');
  });

  it('forces the verified filter (no 403, no unscoped read) for a caller without rescues.read requesting all_statuses', async () => {
    mocks.poolMock.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ total: '0' }] });
    await listRescues(mocks.deps, PUBLIC_ADOPTER, {
      page: 1,
      limit: 20,
      allStatuses: true,
      statusFilter: RescueV1.RescueStatus.RESCUE_STATUS_UNSPECIFIED,
    } as never);
    const params = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    expect(params).toContain('verified');
  });

  it('serves verified rescues masked to a caller without rescues.read', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [rescueRow({ status: 'verified', companies_house_number: '12345678' })],
    });
    const res = await listRescues(mocks.deps, PUBLIC_ADOPTER, {
      limit: 10,
      statusFilter: RescueV1.RescueStatus.RESCUE_STATUS_UNSPECIFIED,
    } as never);
    expect(res.rescues[0]?.rescueId).toBe('rsc-1');
    // adopter field map redacts the registration number.
    expect(res.rescues[0]?.companiesHouseNumber).toBeUndefined();
  });
});

// --- updateRescue ----------------------------------------------------

describe('updateRescue', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('NOT_FOUND when the rescue is gone', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await expect(
      updateRescue(mocks.deps, STAFF, { rescueId: 'ghost', name: 'x' } as never)
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it.each(['United Kingdom', 'gb', 'G', 'GBR'])(
    'rejects country %j that is not an ISO 3166-1 alpha-2 code',
    async country => {
      await expect(
        updateRescue(mocks.deps, STAFF, { rescueId: 'rsc-1', country } as never)
      ).rejects.toMatchObject({
        code: 'INVALID_ARGUMENT',
        message: expect.stringMatching(/country/),
      });
      expect(mocks.poolMock.query).not.toHaveBeenCalled();
    }
  );

  it('leaves the stored country alone when country is an empty string', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow()] });
    mocks.clientMock.query.mockResolvedValue({ rows: [rescueRow({ name: 'Pawsome 2' })] });

    await updateRescue(mocks.deps, STAFF, {
      rescueId: 'rsc-1',
      name: 'Pawsome 2',
      country: '',
    } as never);

    // calls[0] is the wrapper's BEGIN; the UPDATE is calls[1].
    const sql = mocks.clientMock.query.mock.calls[1][0] as string;
    expect(sql).toMatch(/name = \$1/);
    expect(sql).not.toMatch(/country = /);
  });

  it('no-ops when the only field supplied is an empty country', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow()] });

    await updateRescue(mocks.deps, STAFF, { rescueId: 'rsc-1', country: '' } as never);

    expect(mocks.clientMock.query).not.toHaveBeenCalled();
  });

  it('PERMISSION_DENIED for staff at a different rescue', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow()] });
    await expect(
      updateRescue(mocks.deps, OTHER_STAFF, { rescueId: 'rsc-1', name: 'x' } as never)
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('no-ops when no fields supplied', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow()] });
    const res = await updateRescue(mocks.deps, STAFF, { rescueId: 'rsc-1' } as never);
    expect(res.rescue?.name).toBe('Pawsome');
    expect(mocks.clientMock.query).not.toHaveBeenCalled();
  });

  it('writes only the supplied fields + publishes rescue.updated after commit', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow()] });
    const order: string[] = [];
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      // event_outbox INSERT/DELETE are withTransaction's outbox plumbing —
      // not part of the handler's own query sequence, so keep them out of `order`.
      if (!sql.includes('event_outbox')) order.push(sql.trim().split(/\s+/)[0]);
      return { rows: [rescueRow({ name: 'Pawsome 2' })] };
    });
    mocks.natsMock.publish.mockImplementation(() => order.push('NATS_PUBLISH'));

    const res = await updateRescue(mocks.deps, STAFF, {
      rescueId: 'rsc-1',
      name: 'Pawsome 2',
    } as never);
    expect(res.rescue?.name).toBe('Pawsome 2');
    expect(order).toEqual(['BEGIN', 'UPDATE', 'COMMIT', 'NATS_PUBLISH']);
    // calls[0] is the wrapper's BEGIN; the UPDATE is calls[1].
    const sql = mocks.clientMock.query.mock.calls[1][0] as string;
    expect(sql).toMatch(/name = \$1/);
    expect(sql).toMatch(/version = version \+ 1/);
  });

  describe('donation link', () => {
    const lastUpdate = () =>
      mocks.clientMock.query.mock.calls.find(
        c => typeof c[0] === 'string' && c[0].includes('UPDATE rescue.rescues')
      );

    it('stores a valid https donation URL and returns it', async () => {
      mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow()] });
      mocks.clientMock.query.mockResolvedValue({
        rows: [rescueRow({ donation_url: 'https://www.justgiving.com/pawsome' })],
      });

      const res = await updateRescue(mocks.deps, STAFF, {
        rescueId: 'rsc-1',
        donationUrl: 'https://www.justgiving.com/pawsome',
      } as never);

      expect(res.rescue?.donationUrl).toBe('https://www.justgiving.com/pawsome');
      expect(lastUpdate()?.[0]).toMatch(/donation_url = \$1/);
      expect(lastUpdate()?.[1]).toContain('https://www.justgiving.com/pawsome');
    });

    it('clears the donation link (stores NULL) when given an empty string', async () => {
      mocks.poolMock.query.mockResolvedValueOnce({
        rows: [rescueRow({ donation_url: 'https://www.justgiving.com/pawsome' })],
      });
      mocks.clientMock.query.mockResolvedValue({ rows: [rescueRow()] });

      const res = await updateRescue(mocks.deps, STAFF, {
        rescueId: 'rsc-1',
        donationUrl: '',
      } as never);

      expect(lastUpdate()?.[0]).toMatch(/donation_url = \$1/);
      expect(lastUpdate()?.[1]).toContain(null);
      expect(res.rescue?.donationUrl).toBeUndefined();
    });

    it.each([
      ['http scheme', 'http://example.org/donate'],
      ['javascript scheme', 'javascript:alert(1)'],
      ['data scheme', 'data:text/html,hi'],
      ['protocol-relative', '//example.org/donate'],
      ['no scheme', 'example.org/donate'],
      ['embedded credentials', 'https://user:secret@example.org/donate'],
      ['username only', 'https://user@example.org/donate'],
      ['leading whitespace', ' https://example.org/donate'],
      ['embedded newline', 'https://example.org/\ndonate'],
      ['over the length limit', `https://example.org/${'a'.repeat(2048)}`],
    ])('rejects a donation URL with %s', async (_label, donationUrl) => {
      await expect(
        updateRescue(mocks.deps, STAFF, { rescueId: 'rsc-1', donationUrl } as never)
      ).rejects.toMatchObject({
        code: 'INVALID_ARGUMENT',
        message: expect.stringMatching(/donation/i),
      });
      expect(mocks.poolMock.query).not.toHaveBeenCalled();
      expect(mocks.clientMock.query).not.toHaveBeenCalled();
    });

    it('PERMISSION_DENIED for staff at a different rescue, without writing', async () => {
      mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow()] });
      await expect(
        updateRescue(mocks.deps, OTHER_STAFF, {
          rescueId: 'rsc-1',
          donationUrl: 'https://example.org/donate',
        } as never)
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
      expect(mocks.clientMock.query).not.toHaveBeenCalled();
    });

    it('PERMISSION_DENIED for a role that cannot write the field', async () => {
      const moderatorWithUpdate: Principal = {
        userId: 'usr-mod' as UserId,
        roles: ['moderator'],
        permissions: ['rescues.read' as Permission, 'rescues.update' as Permission],
      };
      mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow()] });
      await expect(
        updateRescue(mocks.deps, moderatorWithUpdate, {
          rescueId: 'rsc-1',
          donationUrl: 'https://example.org/donate',
        } as never)
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
      expect(mocks.clientMock.query).not.toHaveBeenCalled();
    });

    it('publishes rescue.updated after the donation link changes, like any settings field', async () => {
      mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow()] });
      mocks.clientMock.query.mockResolvedValue({
        rows: [rescueRow({ version: 1, donation_url: 'https://example.org/donate' })],
      });

      await updateRescue(mocks.deps, STAFF, {
        rescueId: 'rsc-1',
        donationUrl: 'https://example.org/donate',
      } as never);

      expect(publishedOn(mocks, 'rescue.updated')).toHaveLength(1);
    });
  });

  it('persists a changed primary email', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow()] });
    mocks.clientMock.query.mockResolvedValue({ rows: [rescueRow({ email: 'new@pawsome.org' })] });

    const res = await updateRescue(mocks.deps, STAFF, {
      rescueId: 'rsc-1',
      email: 'new@pawsome.org',
    } as never);

    expect(res.rescue?.email).toBe('new@pawsome.org');
    const updateCall = mocks.clientMock.query.mock.calls.find(
      c => typeof c[0] === 'string' && c[0].includes('UPDATE rescue.rescues')
    );
    expect(updateCall?.[0]).toMatch(/\bemail = \$1/);
    expect(updateCall?.[1]).toContain('new@pawsome.org');
  });

  it('keys rescue.updated on aggregateId:version (deterministic, replay-safe)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow()] });
    mocks.clientMock.query.mockResolvedValue({ rows: [rescueRow({ version: 3 })] });
    let msgID: string | undefined;
    mocks.natsMock.publish.mockImplementation(
      (_subject: string, _data: unknown, opts: { msgID?: string }) => {
        msgID = opts.msgID;
      }
    );

    await updateRescue(mocks.deps, STAFF, { rescueId: 'rsc-1', name: 'Pawsome 2' } as never);
    expect(msgID).toBe('rescue.updated.rsc-1:3');
  });

  // --- ADS-936: optimistic concurrency guard on settings read-merge-write ---

  it('adds a version guard to the WHERE clause when expectedVersion is supplied', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow({ version: 5 })] });
    mocks.clientMock.query.mockResolvedValue({ rows: [rescueRow({ version: 6 })] });

    await updateRescue(mocks.deps, STAFF, {
      rescueId: 'rsc-1',
      settingsJson: '{"adoptionPolicies":{"minAge":1}}',
      expectedVersion: 5,
    } as never);

    const sql = mocks.clientMock.query.mock.calls[1][0] as string;
    const params = mocks.clientMock.query.mock.calls[1][1] as unknown[];
    expect(sql).toMatch(/AND version = \$\d+/);
    expect(params).toContain(5);
  });

  it('FAILED_PRECONDITION when the row moved past expectedVersion (concurrent write lost the race)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow({ version: 5 })] });
    // The UPDATE's WHERE ... AND version = $expectedVersion matches nothing
    // because another writer already bumped the version.
    mocks.clientMock.query.mockResolvedValue({ rows: [] });

    await expect(
      updateRescue(mocks.deps, STAFF, {
        rescueId: 'rsc-1',
        settingsJson: '{"adoptionPolicies":{"minAge":1}}',
        expectedVersion: 5,
      } as never)
    ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
  });

  it('does not publish rescue.updated when the version-guarded UPDATE matches no rows', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow({ version: 5 })] });
    mocks.clientMock.query.mockResolvedValue({ rows: [] });

    await expect(
      updateRescue(mocks.deps, STAFF, {
        rescueId: 'rsc-1',
        settingsJson: '{}',
        expectedVersion: 5,
      } as never)
    ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('omits the version guard (last-write-wins) when expectedVersion is not supplied', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow({ version: 5 })] });
    mocks.clientMock.query.mockResolvedValue({ rows: [rescueRow({ version: 6 })] });

    await updateRescue(mocks.deps, STAFF, { rescueId: 'rsc-1', name: 'Pawsome 2' } as never);

    const sql = mocks.clientMock.query.mock.calls[1][0] as string;
    expect(sql).not.toMatch(/AND version/);
  });
});

// --- verifyRescue ----------------------------------------------------

describe('verifyRescue', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  // The in-transaction `SELECT status ... FOR UPDATE` answers with the locked
  // status; every other client query (the UPDATE) answers with the written row.
  const answerClient = (lockedStatus: string, written: ReturnType<typeof rescueRow>) =>
    mocks.clientMock.query.mockImplementation(async (sql: string) =>
      /FOR UPDATE/.test(sql) ? { rows: [{ status: lockedStatus }] } : { rows: [written] }
    );

  it('PERMISSION_DENIED for non-admin', async () => {
    await expect(
      verifyRescue(mocks.deps, STAFF, {
        rescueId: 'rsc-1',
        toStatus: RescueV1.RescueStatus.RESCUE_STATUS_VERIFIED,
      } as never)
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('INVALID_ARGUMENT on illegal transition (verified → rejected)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow({ status: 'verified' })] });
    await expect(
      verifyRescue(mocks.deps, ADMIN, {
        rescueId: 'rsc-1',
        toStatus: RescueV1.RescueStatus.RESCUE_STATUS_REJECTED,
      } as never)
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('verifies a pending rescue: stamps verified_at + source + publishes rescue.verified', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow({ status: 'pending' })] });
    const order: string[] = [];
    const publishedSubjects: string[] = [];
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      // event_outbox INSERT/DELETE are withTransaction's outbox plumbing —
      // not part of the handler's own query sequence, so keep them out of `order`.
      if (!sql.includes('event_outbox')) order.push(sql.trim().split(/\s+/)[0]);
      if (/FOR UPDATE/.test(sql)) return { rows: [{ status: 'pending' }] };
      return { rows: [rescueRow({ status: 'verified' })] };
    });
    mocks.natsMock.publish.mockImplementation((subject: string) => {
      order.push('NATS_PUBLISH');
      publishedSubjects.push(subject);
    });

    const res = await verifyRescue(mocks.deps, ADMIN, {
      rescueId: 'rsc-1',
      toStatus: RescueV1.RescueStatus.RESCUE_STATUS_VERIFIED,
      verificationSource: RescueV1.RescueVerificationSource.RESCUE_VERIFICATION_SOURCE_MANUAL,
    } as never);

    expect(res.rescue?.status).toBe(RescueV1.RescueStatus.RESCUE_STATUS_VERIFIED);
    expect(order).toEqual(['BEGIN', 'SELECT', 'UPDATE', 'COMMIT', 'NATS_PUBLISH', 'NATS_PUBLISH']);
    expect(publishedSubjects).toEqual(['rescue.verified', 'rescue.actionTaken']);
  });

  it('audits a verification as rescue.actionTaken, versioned by the row', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow({ status: 'pending' })] });
    answerClient('pending', rescueRow({ status: 'verified', version: 7 }));

    await verifyRescue(mocks.deps, ADMIN, {
      rescueId: 'rsc-1',
      toStatus: RescueV1.RescueStatus.RESCUE_STATUS_VERIFIED,
      verificationSource: RescueV1.RescueVerificationSource.RESCUE_VERIFICATION_SOURCE_MANUAL,
    } as never);

    const [event] = publishedOn(mocks, 'rescue.actionTaken');
    expect(event.id).toBe('rescue.actionTaken.verify.rsc-1.7');
    expect(event.payload).toMatchObject({
      eventId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
      ),
      aggregateType: 'rescue',
      aggregateId: 'rsc-1',
      actorUserId: ADMIN.userId,
      action: 'verify',
      outcome: 'success',
      payload: { fromStatus: 'pending', toStatus: 'verified', verificationSource: 'manual' },
    });
  });

  it('audits a rejection with its reason', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow({ status: 'pending' })] });
    answerClient('pending', rescueRow({ status: 'rejected', version: 2 }));

    await verifyRescue(mocks.deps, ADMIN, {
      rescueId: 'rsc-1',
      toStatus: RescueV1.RescueStatus.RESCUE_STATUS_REJECTED,
      failureReason: 'no charity number',
    } as never);

    const [event] = publishedOn(mocks, 'rescue.actionTaken');
    expect(event.payload).toMatchObject({
      action: 'reject',
      payload: { toStatus: 'rejected', reason: 'no charity number' },
    });
  });

  it('does not audit when the verification rolls back', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow({ status: 'pending' })] });
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      if (/UPDATE rescue\.rescues/.test(sql)) {
        throw new Error('boom');
      }
      return { rows: [{ status: 'pending' }] };
    });

    await expect(
      verifyRescue(mocks.deps, ADMIN, {
        rescueId: 'rsc-1',
        toStatus: RescueV1.RescueStatus.RESCUE_STATUS_VERIFIED,
      } as never)
    ).rejects.toThrow('boom');
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('INVALID_ARGUMENT when rejecting without a failure reason', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow({ status: 'pending' })] });
    await expect(
      verifyRescue(mocks.deps, ADMIN, {
        rescueId: 'rsc-1',
        toStatus: RescueV1.RescueStatus.RESCUE_STATUS_REJECTED,
      } as never)
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    // No write happened — the guard fires before the transaction.
    expect(mocks.clientMock.query).not.toHaveBeenCalled();
  });

  it('publishes rescue.rejected when transitioning pending → rejected with a reason', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow({ status: 'pending' })] });
    const publishedSubjects: string[] = [];
    answerClient('pending', rescueRow({ status: 'rejected' }));
    mocks.natsMock.publish.mockImplementation((subject: string) => publishedSubjects.push(subject));

    await verifyRescue(mocks.deps, ADMIN, {
      rescueId: 'rsc-1',
      toStatus: RescueV1.RescueStatus.RESCUE_STATUS_REJECTED,
      failureReason: 'no proof of charity registration',
    } as never);

    expect(publishedSubjects).toEqual(['rescue.rejected', 'rescue.actionTaken']);
  });

  it('audits fromStatus from the locked row, not the stale pre-transaction read', async () => {
    // Between our read (pending) and our lock the rescue was verified then suspended
    // elsewhere; suspended -> verified is legal, so the write proceeds and must
    // record suspended as the from-status.
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow({ status: 'pending' })] });
    answerClient('suspended', rescueRow({ status: 'verified', version: 3 }));

    await verifyRescue(mocks.deps, ADMIN, {
      rescueId: 'rsc-1',
      toStatus: RescueV1.RescueStatus.RESCUE_STATUS_VERIFIED,
    } as never);

    const [event] = publishedOn(mocks, 'rescue.actionTaken');
    expect(event.payload).toMatchObject({
      payload: { fromStatus: 'suspended', toStatus: 'verified' },
    });
    const [verified] = publishedOn(mocks, 'rescue.verified');
    expect(verified.payload).toMatchObject({ fromStatus: 'suspended' });
  });

  it('rejects a transition no longer legal against the locked status and publishes nothing', async () => {
    // Stale read says pending (reject is legal); the locked row is already verified.
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow({ status: 'pending' })] });
    answerClient('verified', rescueRow({ status: 'rejected' }));

    await expect(
      verifyRescue(mocks.deps, ADMIN, {
        rescueId: 'rsc-1',
        toStatus: RescueV1.RescueStatus.RESCUE_STATUS_REJECTED,
        failureReason: 'too late',
      } as never)
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });

    const wrote = mocks.clientMock.query.mock.calls.some(([sql]) =>
      /UPDATE rescue\.rescues/.test(sql as string)
    );
    expect(wrote).toBe(false);
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('NOT_FOUND when the rescue disappears before the lock is taken', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow({ status: 'pending' })] });
    mocks.clientMock.query.mockResolvedValue({ rows: [] });

    await expect(
      verifyRescue(mocks.deps, ADMIN, {
        rescueId: 'rsc-1',
        toStatus: RescueV1.RescueStatus.RESCUE_STATUS_VERIFIED,
      } as never)
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });
});

// --- deleteRescue ----------------------------------------------------

describe('deleteRescue', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('INVALID_ARGUMENT when rescue_id is missing', async () => {
    await expect(deleteRescue(mocks.deps, ADMIN, { rescueId: '' } as never)).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
    // The guard fires before any transaction is opened.
    expect(mocks.clientMock.query).not.toHaveBeenCalled();
  });

  it('PERMISSION_DENIED for a non-admin', async () => {
    await expect(
      deleteRescue(mocks.deps, STAFF, { rescueId: 'rsc-1' } as never)
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(mocks.clientMock.query).not.toHaveBeenCalled();
  });

  it('soft-deletes in a transaction and publishes rescue.deleted after commit', async () => {
    const order: string[] = [];
    const publishedSubjects: string[] = [];
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      // event_outbox INSERT/DELETE are withTransaction's outbox plumbing —
      // not part of the handler's own query sequence, so keep them out of `order`.
      if (!sql.includes('event_outbox')) order.push(sql.trim().split(/\s+/)[0]);
      return { rows: [rescueRow()] };
    });
    mocks.natsMock.publish.mockImplementation((subject: string) => {
      order.push('NATS_PUBLISH');
      publishedSubjects.push(subject);
    });

    const res = await deleteRescue(mocks.deps, ADMIN, {
      rescueId: 'rsc-1',
      reason: 'duplicate listing',
    } as never);

    expect(res.rescue?.rescueId).toBe('rsc-1');
    expect(order).toEqual(['BEGIN', 'UPDATE', 'COMMIT', 'NATS_PUBLISH', 'NATS_PUBLISH']);
    expect(publishedSubjects).toEqual(['rescue.deleted', 'rescue.actionTaken']);
    // The UPDATE only matches a not-yet-deleted row and stamps deleted_at.
    const sql = mocks.clientMock.query.mock.calls[1][0] as string;
    expect(sql).toMatch(/deleted_at = now\(\)/);
    expect(sql).toMatch(/deleted_at IS NULL/);
  });

  it('keys rescue.deleted on the rescue id (deterministic, delete-once)', async () => {
    mocks.clientMock.query.mockResolvedValue({ rows: [rescueRow()] });
    let msgID: string | undefined;
    mocks.natsMock.publish.mockImplementation(
      (subject: string, _data: unknown, opts: { msgID?: string }) => {
        if (subject === 'rescue.deleted') {
          msgID = opts.msgID;
        }
      }
    );

    await deleteRescue(mocks.deps, ADMIN, { rescueId: 'rsc-1' } as never);
    expect(msgID).toBe('rescue.deleted.rsc-1');
  });

  it('audits the delete as rescue.actionTaken', async () => {
    mocks.clientMock.query.mockResolvedValue({ rows: [rescueRow()] });

    await deleteRescue(mocks.deps, ADMIN, { rescueId: 'rsc-1', reason: 'duplicate listing' });

    const [event] = publishedOn(mocks, 'rescue.actionTaken');
    expect(event.payload).toMatchObject({
      eventId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
      ),
      service: 'service.rescue',
      subject: 'rescue.actionTaken',
      aggregateType: 'rescue',
      aggregateId: 'rsc-1',
      actorUserId: ADMIN.userId,
      action: 'delete',
      outcome: 'success',
      payload: { reason: 'duplicate listing' },
    });
  });

  it('does not audit when the delete rolls back', async () => {
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      if (/deleted_at = now\(\)/.test(sql)) {
        throw new Error('boom');
      }
      return { rows: [] };
    });

    await expect(deleteRescue(mocks.deps, ADMIN, { rescueId: 'rsc-1' })).rejects.toThrow('boom');
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  it('NOT_FOUND when the rescue is missing or already soft-deleted (no publish)', async () => {
    // The deleted_at IS NULL guard means an already-deleted row matches no
    // row, so the UPDATE returns nothing and no event is published.
    mocks.clientMock.query.mockResolvedValue({ rows: [] });

    await expect(
      deleteRescue(mocks.deps, ADMIN, { rescueId: 'ghost' } as never)
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });
});

// --- inviteStaff -----------------------------------------------------

describe('inviteStaff', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('rejects missing fields', async () => {
    await expect(
      inviteStaff(mocks.deps, STAFF, { rescueId: '', email: 'a@b' } as never)
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await expect(
      inviteStaff(mocks.deps, STAFF, { rescueId: 'rsc-1', email: '' } as never)
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('PERMISSION_DENIED for staff at a different rescue', async () => {
    await expect(
      inviteStaff(mocks.deps, OTHER_STAFF, { rescueId: 'rsc-1', email: 'new@p.example' } as never)
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('NOT_FOUND when the rescue is gone', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await expect(
      inviteStaff(mocks.deps, STAFF, { rescueId: 'rsc-1', email: 'new@p.example' } as never)
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('platform admin (admin.security.manage) can invite to any rescue', async () => {
    // Gets past the rescue-scoped staff.create gate via the admin override,
    // then NOT_FOUND only because we stub the rescue lookup empty — proving
    // the permission check itself passed for a non-member admin.
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await expect(
      inviteStaff(mocks.deps, ADMIN, { rescueId: 'rsc-other', email: 'new@p.example' } as never)
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('persists the invitation and returns the plain-text token once', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow()] });
    const order: string[] = [];
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      // event_outbox INSERT/DELETE are withTransaction's outbox plumbing —
      // not part of the handler's own query sequence, so keep them out of `order`.
      if (!sql.includes('event_outbox')) order.push(sql.trim().split(/\s+/)[0]);
      return {
        rows: [
          {
            invitation_id: 'inv-1',
            email: 'new@p.example',
            rescue_id: 'rsc-1',
            user_id: null,
            title: null,
            invited_by: STAFF.userId,
            expiration: new Date('2026-06-08T00:00:00Z'),
            used: false,
            created_at: new Date('2026-06-01T00:00:00Z'),
            role: 'rescue_staff',
          },
        ],
      };
    });
    mocks.natsMock.publish.mockImplementation(() => order.push('NATS_PUBLISH'));

    const res = await inviteStaff(mocks.deps, STAFF, {
      rescueId: 'rsc-1',
      email: 'new@p.example',
      title: 'Volunteer',
    } as never);

    expect(res.invitation?.invitationId).toBe('inv-1');
    expect(res.token).toMatch(/^[0-9a-f]{64}$/);
    // The two SELECTs are the staff-seat check: plan (row lock), then count.
    expect(order).toEqual(['BEGIN', 'SELECT', 'SELECT', 'INSERT', 'COMMIT', 'NATS_PUBLISH']);
  });

  const invitationRowWithRole = (role: string) => ({
    invitation_id: 'inv-role',
    email: 'helper@p.example',
    rescue_id: 'rsc-1',
    user_id: null,
    title: 'Helper',
    invited_by: STAFF.userId,
    expiration: new Date('2026-06-08T00:00:00Z'),
    used: false,
    created_at: new Date('2026-06-01T00:00:00Z'),
    role,
  });

  describe('plan limit on staff seats', () => {
    // Answers the in-transaction plan read and seat count; everything else
    // (the invitation upsert) returns an invitation row.
    const withSeats = (seats: { plan?: string; staff: number; pending: number }) =>
      mocks.clientMock.query.mockImplementation(async (sql: string) => {
        if (/plan_expires_at/.test(sql)) {
          return { rows: [{ plan: seats.plan ?? 'free', plan_expires_at: null }] };
        }
        if (/staff_count/.test(sql)) {
          return { rows: [{ staff_count: seats.staff, pending_count: seats.pending }] };
        }
        return { rows: [invitationRowWithRole('rescue_staff')] };
      });
    const invite = () => {
      mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow()] });
      return inviteStaff(mocks.deps, STAFF, {
        rescueId: 'rsc-1',
        email: 'helper@p.example',
      } as never);
    };
    const wroteInvitation = () =>
      mocks.clientMock.query.mock.calls.some(([sql]) =>
        String(sql).includes('INSERT INTO rescue.invitations')
      );

    it('refuses an invitation once a free rescue has 5 staff, with no write and no event', async () => {
      withSeats({ staff: 5, pending: 0 });
      await expect(invite()).rejects.toMatchObject({
        code: 'FAILED_PRECONDITION',
        message: 'plan_limit_reached:staff_seats',
      });
      expect(wroteInvitation()).toBe(false);
      expect(mocks.natsMock.publish).not.toHaveBeenCalled();
    });

    it('counts invitations that are still pending as taken seats', async () => {
      withSeats({ staff: 3, pending: 2 });
      await expect(invite()).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
    });

    it('invites while a seat is free', async () => {
      withSeats({ staff: 3, pending: 1 });
      const res = await invite();
      expect(res.invitation?.invitationId).toBe('inv-role');
    });

    it('applies the higher limit of a paid plan', async () => {
      withSeats({ plan: 'growth', staff: 5, pending: 0 });
      await invite();
      expect(wroteInvitation()).toBe(true);
    });

    it('never blocks an unlimited plan', async () => {
      withSeats({ plan: 'professional', staff: 500, pending: 0 });
      await invite();
      expect(wroteInvitation()).toBe(true);
    });
  });

  const captureInvitationInsert = (role: string): { params: () => unknown[] } => {
    let params: unknown[] = [];
    mocks.clientMock.query.mockImplementation(async (sql: string, values?: unknown[]) => {
      if (sql.trim().startsWith('INSERT') && !sql.includes('event_outbox')) {
        params = values ?? [];
      }
      return { rows: [invitationRowWithRole(role)] };
    });
    return { params: () => params };
  };

  it('invites someone as a volunteer when asked, and says so on the invitation', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow()] });
    const insert = captureInvitationInsert('rescue_volunteer');

    const res = await inviteStaff(mocks.deps, STAFF, {
      rescueId: 'rsc-1',
      email: 'helper@p.example',
      role: RescueV1.StaffRole.STAFF_ROLE_VOLUNTEER,
    } as never);

    expect(insert.params()).toContain('rescue_volunteer');
    expect(res.invitation?.role).toBe(RescueV1.StaffRole.STAFF_ROLE_VOLUNTEER);
  });

  it('invites as full staff when no role is given', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow()] });
    const insert = captureInvitationInsert('rescue_staff');

    const res = await inviteStaff(mocks.deps, STAFF, {
      rescueId: 'rsc-1',
      email: 'helper@p.example',
    } as never);

    expect(insert.params()).toContain('rescue_staff');
    expect(res.invitation?.role).toBe(RescueV1.StaffRole.STAFF_ROLE_STAFF);
  });

  it('rejects a role it does not recognise', async () => {
    await expect(
      inviteStaff(mocks.deps, STAFF, {
        rescueId: 'rsc-1',
        email: 'helper@p.example',
        role: RescueV1.StaffRole.UNRECOGNIZED,
      } as never)
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('replaces the role when re-inviting a pending email', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow()] });
    let insertSql = '';
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      if (sql.trim().startsWith('INSERT') && !sql.includes('event_outbox')) {
        insertSql = sql;
      }
      return { rows: [invitationRowWithRole('rescue_volunteer')] };
    });

    await inviteStaff(mocks.deps, STAFF, {
      rescueId: 'rsc-1',
      email: 'helper@p.example',
      role: RescueV1.StaffRole.STAFF_ROLE_VOLUNTEER,
    } as never);

    expect(insertSql).toMatch(/role = EXCLUDED\.role/i);
  });

  it('upserts on the pending-email conflict instead of inserting a duplicate row', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow()] });
    let insertSql = '';
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      // Skip withTransaction's event_outbox INSERT — capture the handler's own.
      if (sql.trim().startsWith('INSERT') && !sql.includes('event_outbox')) {
        insertSql = sql;
      }
      return {
        rows: [
          {
            invitation_id: 'inv-existing',
            email: 'dup@p.example',
            rescue_id: 'rsc-1',
            user_id: null,
            title: 'Refreshed',
            invited_by: STAFF.userId,
            expiration: new Date('2026-06-15T00:00:00Z'),
            used: false,
            created_at: new Date('2026-06-01T00:00:00Z'),
            role: 'rescue_staff',
          },
        ],
      };
    });

    const res = await inviteStaff(mocks.deps, STAFF, {
      rescueId: 'rsc-1',
      email: 'dup@p.example',
      title: 'Refreshed',
    } as never);

    // The write targets the partial-unique conflict and refreshes the
    // existing row's token hash + expiry rather than inserting a second row.
    expect(insertSql).toMatch(/ON CONFLICT/i);
    expect(insertSql).toMatch(/lower\(email\)/i);
    expect(insertSql).toMatch(/DO UPDATE/i);
    expect(insertSql).toMatch(/token_hash = EXCLUDED\.token_hash/i);
    expect(insertSql).toMatch(/expiration = EXCLUDED\.expiration/i);
    // The returned invitation carries the EXISTING row's id (no duplicate).
    expect(res.invitation?.invitationId).toBe('inv-existing');
  });

  it('keys the published event on the persisted invitation id and carries the raw token for the invite email', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow()] });
    mocks.clientMock.query.mockResolvedValue({
      rows: [
        {
          invitation_id: 'inv-existing',
          email: 'dup@p.example',
          rescue_id: 'rsc-1',
          user_id: null,
          title: null,
          invited_by: STAFF.userId,
          expiration: new Date('2026-06-15T00:00:00Z'),
          used: false,
          created_at: new Date('2026-06-01T00:00:00Z'),
          role: 'rescue_staff',
        },
      ],
    });

    await inviteStaff(mocks.deps, STAFF, {
      rescueId: 'rsc-1',
      email: 'dup@p.example',
    } as never);

    const published = mocks.natsMock.publish.mock.calls[0];
    const opts = published[2] as { msgID?: string };
    expect(opts.msgID).toMatch(
      /^rescue\.staffInvited\.inv-existing\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
    );
    const payload = JSON.parse(new TextDecoder().decode(published[1] as Uint8Array)) as {
      payload?: { invitationId?: string; token?: string };
    };
    expect(payload.payload?.invitationId).toBe('inv-existing');
    expect(payload.payload?.token).toMatch(/^[0-9a-f]{64}$/);
  });

  it('gives each refresh of the same invitation a distinct event id, even within one millisecond', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T12:00:00Z'));
    try {
      mocks.poolMock.query.mockResolvedValue({ rows: [rescueRow()] });
      mocks.clientMock.query.mockResolvedValue({
        rows: [
          {
            invitation_id: 'inv-existing',
            email: 'dup@p.example',
            rescue_id: 'rsc-1',
            user_id: null,
            title: null,
            invited_by: STAFF.userId,
            expiration: new Date('2026-06-08T12:00:00Z'),
            used: false,
            created_at: new Date('2026-06-01T00:00:00Z'),
            role: 'rescue_staff',
          },
        ],
      });
      const invite = { rescueId: 'rsc-1', email: 'dup@p.example' } as never;

      await inviteStaff(mocks.deps, STAFF, invite);
      await inviteStaff(mocks.deps, STAFF, invite);

      const [first, second] = mocks.natsMock.publish.mock.calls.map(
        call => (call[2] as { msgID?: string }).msgID
      );
      // Both refreshes rotate the token at the same instant; if the ids
      // matched, deduplication would drop the event with the live token.
      expect(first).toBeDefined();
      expect(second).not.toBe(first);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('HandlerError', () => {
  it('carries the code', () => {
    expect(new HandlerError('NOT_FOUND', 'x').code).toBe('NOT_FOUND');
  });
});

describe('listRescues — new filters', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('threads a free-text name search as ILIKE %term%', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await listRescues(mocks.deps, ADOPTER, {
      limit: 0,
      statusFilter: RescueV1.RescueStatus.RESCUE_STATUS_UNSPECIFIED,
      nameSearch: 'happy',
    } as never);
    const sql = mocks.poolMock.query.mock.calls[0][0] as string;
    const params = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    expect(sql).toContain('ILIKE');
    expect(params).toContain('%happy%');
  });

  it('escapes LIKE wildcards in the name search term', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await listRescues(mocks.deps, ADOPTER, {
      limit: 0,
      statusFilter: RescueV1.RescueStatus.RESCUE_STATUS_UNSPECIFIED,
      nameSearch: '50%_off',
    } as never);
    const params = mocks.poolMock.query.mock.calls[0][1] as unknown[];
    // A literal % or _ in the search term must not act as a wildcard —
    // it should be escaped, not passed through raw.
    expect(params).toContain('%50\\%\\_off%');
  });

  it('randomize switches ORDER BY to random()', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await listRescues(mocks.deps, ADOPTER, {
      limit: 0,
      statusFilter: RescueV1.RescueStatus.RESCUE_STATUS_UNSPECIFIED,
      randomize: true,
    } as never);
    const sql = mocks.poolMock.query.mock.calls[0][0] as string;
    expect(sql).toContain('ORDER BY random()');
    expect(sql).not.toContain('created_at DESC');
  });

  it('lat/lng/radius today maps to an impossible WHERE (no geo columns in the schema yet)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await listRescues(mocks.deps, ADOPTER, {
      limit: 0,
      statusFilter: RescueV1.RescueStatus.RESCUE_STATUS_UNSPECIFIED,
      latitude: 53.96,
      longitude: -1.08,
      radiusKm: 25,
    } as never);
    const sql = mocks.poolMock.query.mock.calls[0][0] as string;
    expect(sql).toContain('FALSE');
  });
});

// --- updateRescuePlan ------------------------------------------------

describe('updateRescuePlan', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('INVALID_ARGUMENT for an unknown plan tier', async () => {
    await expect(
      updateRescuePlan(mocks.deps, ADMIN, { rescueId: 'rsc-1', plan: 'platinum' } as never)
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    // The bad-plan guard fires before any DB read.
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
  });

  it('offers exactly the lib.types catalogue plans when rejecting an unknown plan', async () => {
    await expect(
      updateRescuePlan(mocks.deps, ADMIN, { rescueId: 'rsc-1', plan: 'platinum' } as never)
    ).rejects.toMatchObject({
      message: `plan must be one of ${PLAN_CATALOGUE.map(entry => entry.planKey).join(', ')}`,
    });
  });

  it('accepts every plan in the lib.types catalogue (the lists must not drift)', async () => {
    for (const { planKey } of PLAN_CATALOGUE) {
      mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow({ plan: 'free' })] });
      mocks.clientMock.query.mockResolvedValue({ rows: [rescueRow({ plan: planKey })] });

      const res = await updateRescuePlan(mocks.deps, ADMIN, {
        rescueId: 'rsc-1',
        plan: planKey,
      } as never);

      expect(res.rescue?.plan).toBe(planKey);
    }
  });

  it('marks the plan as an admin override so billing events leave it alone', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow({ plan: 'free' })] });
    mocks.clientMock.query.mockResolvedValue({ rows: [rescueRow({ plan: 'growth' })] });

    await updateRescuePlan(mocks.deps, ADMIN, { rescueId: 'rsc-1', plan: 'growth' } as never);

    const update = mocks.clientMock.query.mock.calls
      .map(([sql]) => String(sql))
      .find(sql => sql.includes('UPDATE rescue.rescues'));
    expect(update?.replace(/\s+/g, ' ')).toMatch(/plan_override = true/);
  });

  it('PERMISSION_DENIED for a non-admin', async () => {
    await expect(
      updateRescuePlan(mocks.deps, STAFF, { rescueId: 'rsc-1', plan: 'growth' } as never)
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('NOT_FOUND when the rescue is gone', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await expect(
      updateRescuePlan(mocks.deps, ADMIN, { rescueId: 'ghost', plan: 'growth' } as never)
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('writes the plan + expiry and publishes rescue.planUpdated after commit', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow({ plan: 'free' })] });
    const order: string[] = [];
    const publishedSubjects: string[] = [];
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      // event_outbox INSERT/DELETE are withTransaction's outbox plumbing —
      // not part of the handler's own query sequence, so keep them out of `order`.
      if (!sql.includes('event_outbox')) order.push(sql.trim().split(/\s+/)[0]);
      return { rows: [rescueRow({ plan: 'professional' })] };
    });
    mocks.natsMock.publish.mockImplementation((subject: string) => {
      order.push('NATS_PUBLISH');
      publishedSubjects.push(subject);
    });

    const res = await updateRescuePlan(mocks.deps, ADMIN, {
      rescueId: 'rsc-1',
      plan: 'professional',
      planExpiresAt: '2027-01-01T00:00:00.000Z',
    } as never);

    expect(res.rescue?.plan).toBe('professional');
    expect(order).toEqual(['BEGIN', 'UPDATE', 'COMMIT', 'NATS_PUBLISH', 'NATS_PUBLISH']);
    expect(publishedSubjects).toEqual(['rescue.planUpdated', 'rescue.actionTaken']);
    // The UPDATE binds the parsed expiry as a Date, not the raw string.
    const params = mocks.clientMock.query.mock.calls[1][1] as unknown[];
    expect(params[1]).toBeInstanceOf(Date);
  });

  it('audits the plan change with who, from/to plan and expiry', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow({ plan: 'free' })] });
    mocks.clientMock.query.mockResolvedValue({ rows: [rescueRow({ plan: 'growth' })] });

    await updateRescuePlan(mocks.deps, ADMIN, {
      rescueId: 'rsc-1',
      plan: 'growth',
      planExpiresAt: '2027-01-01T00:00:00.000Z',
    } as never);

    const [audit] = publishedOn(mocks, 'rescue.actionTaken');
    expect(audit.payload).toMatchObject({
      aggregateType: 'rescue',
      aggregateId: 'rsc-1',
      action: 'update',
      actorUserId: ADMIN.userId,
      payload: {
        setting: 'plan',
        fromPlan: 'free',
        toPlan: 'growth',
        planExpiresAt: '2027-01-01T00:00:00.000Z',
      },
    });
  });

  it('does not audit when the update fails', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow({ plan: 'free' })] });
    mocks.clientMock.query.mockImplementation(async (sql: string) => {
      if (sql.includes('UPDATE rescue.rescues')) throw new Error('boom');
      return { rows: [] };
    });

    await expect(
      updateRescuePlan(mocks.deps, ADMIN, { rescueId: 'rsc-1', plan: 'growth' } as never)
    ).rejects.toThrow('boom');
    expect(publishedOn(mocks, 'rescue.actionTaken')).toHaveLength(0);
  });

  it('treats an empty planExpiresAt as null (clears the expiry)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow()] });
    mocks.clientMock.query.mockResolvedValue({ rows: [rescueRow({ plan: 'growth' })] });

    await updateRescuePlan(mocks.deps, ADMIN, {
      rescueId: 'rsc-1',
      plan: 'growth',
      planExpiresAt: '',
    } as never);

    const params = mocks.clientMock.query.mock.calls[1][1] as unknown[];
    expect(params[1]).toBeNull();
  });
});

// --- getRescueStatistics ---------------------------------------------

describe('getRescueStatistics', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('PERMISSION_DENIED without rescues.read', async () => {
    const noRead: Principal = {
      userId: 'usr-x' as UserId,
      roles: ['adopter'],
      permissions: [],
    };
    await expect(
      getRescueStatistics(mocks.deps, noRead, { rescueId: 'rsc-1' } as never)
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('NOT_FOUND when the rescue is gone', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await expect(
      getRescueStatistics(mocks.deps, ADMIN, { rescueId: 'ghost' } as never)
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('returns the real staff_count with zero defaults for cross-vertical fields', async () => {
    mocks.poolMock.query
      .mockResolvedValueOnce({ rows: [rescueRow()] })
      .mockResolvedValueOnce({ rows: [{ count: '4' }] });

    const res = await getRescueStatistics(mocks.deps, STAFF, { rescueId: 'rsc-1' } as never);

    expect(res.statistics?.staffCount).toBe(4);
    expect(res.statistics?.totalPets).toBe(0);
    expect(res.statistics?.totalApplications).toBe(0);
    expect(res.statistics?.averageTimeToAdoption).toBe(0);
  });

  it('PERMISSION_DENIED (cross-tenant IDOR) for staff at a different rescue (ADS-1338)', async () => {
    await expect(
      getRescueStatistics(mocks.deps, OTHER_STAFF, { rescueId: 'rsc-1' } as never)
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    // No row lookup should even happen — denied before the query.
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
  });

  it('an admin can read any rescue statistics (ADS-1338)', async () => {
    mocks.poolMock.query
      .mockResolvedValueOnce({ rows: [rescueRow()] })
      .mockResolvedValueOnce({ rows: [{ count: '4' }] });

    const res = await getRescueStatistics(mocks.deps, ADMIN, { rescueId: 'rsc-1' } as never);

    expect(res.statistics?.staffCount).toBe(4);
  });
});

// --- getRescueNames --------------------------------------------------

describe('getRescueNames', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  const rows = [
    { rescue_id: 'rsc-1', name: 'Paws' },
    { rescue_id: 'rsc-2', name: 'Happy Tails' },
  ];

  it('returns id/name pairs from a single query', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows });
    const res = await getRescueNames(mocks.deps, PUBLIC_ADOPTER, {
      rescueIds: ['rsc-1', 'rsc-2', 'rsc-1'],
    });
    expect(res.names).toEqual([
      { rescueId: 'rsc-1', name: 'Paws' },
      { rescueId: 'rsc-2', name: 'Happy Tails' },
    ]);
    expect(mocks.poolMock.query).toHaveBeenCalledTimes(1);
    expect(mocks.poolMock.query.mock.calls[0][1]).toEqual([['rsc-1', 'rsc-2']]);
  });

  it('resolves verified rescues only for callers without rescues.read, and anonymous visitors', async () => {
    mocks.poolMock.query.mockResolvedValue({ rows });
    await getRescueNames(mocks.deps, PUBLIC_ADOPTER, { rescueIds: ['rsc-1'] });
    await getRescueNames(mocks.deps, null, { rescueIds: ['rsc-1'] });
    for (const [sql] of mocks.poolMock.query.mock.calls) {
      expect(sql).toContain("status = 'verified'");
      expect(sql).toContain('deleted_at IS NULL');
    }
  });

  it('lets rescues.read holders resolve a rescue in any status', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows });
    await getRescueNames(mocks.deps, ADOPTER, { rescueIds: ['rsc-1'] });
    expect(mocks.poolMock.query.mock.calls[0][0]).not.toContain("status = 'verified'");
  });

  it('returns nothing without querying when no ids are given', async () => {
    const res = await getRescueNames(mocks.deps, ADOPTER, { rescueIds: [] });
    expect(res.names).toEqual([]);
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
  });

  it('INVALID_ARGUMENT above 100 distinct ids', async () => {
    const rescueIds = Array.from({ length: 101 }, (_, i) => `rsc-${i}`);
    await expect(getRescueNames(mocks.deps, ADOPTER, { rescueIds })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
  });
});

// --- countRescues ----------------------------------------------------

describe('countRescues', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('PERMISSION_DENIED without admin.security.manage', async () => {
    const noRead: Principal = {
      userId: 'usr-x' as UserId,
      roles: ['adopter'],
      permissions: [],
    };
    await expect(countRescues(mocks.deps, noRead, {})).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('PERMISSION_DENIED for rescue_staff (platform-wide, admin-only) (ADS-1338)', async () => {
    await expect(countRescues(mocks.deps, STAFF, {})).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    expect(mocks.poolMock.query).not.toHaveBeenCalled();
  });

  it('maps the grouped count into per-status fields and a summed total', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({
      rows: [
        { status: 'verified', count: '150' },
        { status: 'pending', count: '12' },
        { status: 'suspended', count: '3' },
      ],
    });

    const res = await countRescues(mocks.deps, ADMIN, {});

    expect(res.verified).toBe(150);
    expect(res.pending).toBe(12);
    expect(res.suspended).toBe(3);
    expect(res.inactive).toBe(0);
    expect(res.rejected).toBe(0);
    expect(res.total).toBe(165);
  });

  it('runs a single grouped count (no per-status fan-out, uncapped)', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [{ status: 'verified', count: '0' }] });

    await countRescues(mocks.deps, ADMIN, {});

    expect(mocks.poolMock.query).toHaveBeenCalledTimes(1);
    const [sql] = mocks.poolMock.query.mock.calls[0] as [string];
    expect(sql).toMatch(/GROUP BY status/);
  });

  it('returns all-zero counts when there are no rescues', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });

    const res = await countRescues(mocks.deps, ADMIN, {});

    expect(res).toEqual({
      pending: 0,
      verified: 0,
      suspended: 0,
      inactive: 0,
      rejected: 0,
      total: 0,
    });
  });
});

// --- sendRescueEmail -------------------------------------------------

describe('sendRescueEmail', () => {
  let mocks: ReturnType<typeof makeMocks>;
  beforeEach(() => {
    mocks = makeMocks();
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it('INVALID_ARGUMENT when neither a template nor subject+body is supplied', async () => {
    await expect(
      sendRescueEmail(mocks.deps, ADMIN, { rescueId: 'rsc-1' } as never)
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('PERMISSION_DENIED for a non-admin', async () => {
    await expect(
      sendRescueEmail(mocks.deps, STAFF, {
        rescueId: 'rsc-1',
        templateId: 'tmpl_welcome',
      } as never)
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('NOT_FOUND when the rescue is gone', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [] });
    await expect(
      sendRescueEmail(mocks.deps, ADMIN, {
        rescueId: 'ghost',
        templateId: 'tmpl_welcome',
      } as never)
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('publishes rescue.adminEmailRequested for a custom email and returns queued', async () => {
    mocks.poolMock.query.mockResolvedValueOnce({ rows: [rescueRow()] });
    const publishedSubjects: string[] = [];
    mocks.natsMock.publish.mockImplementation((subject: string) => publishedSubjects.push(subject));

    const res = await sendRescueEmail(mocks.deps, ADMIN, {
      rescueId: 'rsc-1',
      subject: 'Hello',
      body: 'A message',
    } as never);

    expect(res.queued).toBe(true);
    expect(publishedSubjects).toEqual(['rescue.adminEmailRequested']);
  });
});

describe('clearRescuePlanOverride', () => {
  const PERIOD_END = new Date('2026-08-01T00:00:00.000Z');
  const DAY = 24 * 60 * 60 * 1000;

  type Sub = {
    plan: string;
    status: string;
    current_period_end: Date | null;
    past_due_since: Date | null;
  };

  // Routes the handler's SQL: the locked rescue read, the subscription read and the update.
  function makeWorld(opts: { rescue?: Record<string, unknown> | null; sub?: Sub }) {
    const mocks = makeMocks();
    const updates: Array<{ sql: string; params: unknown[] }> = [];
    mocks.clientMock.query.mockImplementation(async (sql: string, params: unknown[] = []) => {
      if (/UPDATE rescue\.rescues/.test(sql)) {
        updates.push({ sql, params });
        return {
          rows: [rescueRow({ plan: params[1], plan_expires_at: params[2], plan_override: false })],
        };
      }
      if (/FROM rescue\.billing_subscriptions/.test(sql)) {
        return { rows: opts.sub ? [opts.sub] : [] };
      }
      if (/FROM rescue\.rescues/.test(sql)) {
        return {
          rows: opts.rescue === null ? [] : [opts.rescue ?? rescueRow({ plan_override: true })],
        };
      }
      return { rows: [], rowCount: 1 };
    });
    return { mocks, updates };
  }

  const req = { rescueId: 'rsc-1' };

  it('rejects a missing rescue_id', async () => {
    const { mocks } = makeWorld({});
    await expect(
      clearRescuePlanOverride(mocks.deps, ADMIN, { rescueId: '' })
    ).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('refuses anyone who is not a platform admin', async () => {
    const { mocks } = makeWorld({});
    await expect(clearRescuePlanOverride(mocks.deps, STAFF, req)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    expect(mocks.clientMock.query).not.toHaveBeenCalled();
  });

  it('returns NOT_FOUND for a rescue that does not exist', async () => {
    const { mocks } = makeWorld({ rescue: null });
    await expect(clearRescuePlanOverride(mocks.deps, ADMIN, req)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('is a no-op when the plan is not overridden', async () => {
    const { mocks, updates } = makeWorld({ rescue: rescueRow({ plan_override: false }) });
    const res = await clearRescuePlanOverride(mocks.deps, ADMIN, req);
    expect(res.rescue?.planOverride).toBe(false);
    expect(updates).toHaveLength(0);
    expect(mocks.natsMock.publish).not.toHaveBeenCalled();
  });

  describe('with no subscription on record', () => {
    it('clears the flag and leaves the plan as it is', async () => {
      const expiry = new Date('2027-01-01T00:00:00.000Z');
      const { mocks, updates } = makeWorld({
        rescue: rescueRow({ plan: 'professional', plan_expires_at: expiry, plan_override: true }),
      });

      const res = await clearRescuePlanOverride(mocks.deps, ADMIN, req);

      expect(res.rescue?.planOverride).toBe(false);
      expect(updates[0]?.sql).toMatch(/plan_override = false/);
      expect(updates[0]?.params.slice(1, 3)).toEqual(['professional', expiry]);
      expect(publishedOn(mocks, 'rescue.planUpdated')).toHaveLength(0);
    });

    it('audits the change with the actor', async () => {
      const { mocks } = makeWorld({
        rescue: rescueRow({ plan: 'professional', plan_override: true }),
      });
      await clearRescuePlanOverride(mocks.deps, ADMIN, req);
      const [audit] = publishedOn(mocks, 'rescue.actionTaken');
      expect(audit.payload).toMatchObject({
        aggregateType: 'rescue',
        aggregateId: 'rsc-1',
        action: 'update',
        actorUserId: ADMIN.userId,
        payload: { setting: 'plan_override', planOverride: false, planFollowsBilling: false },
      });
    });
  });

  describe('with a subscription on record', () => {
    const overridden = (plan: string) =>
      rescueRow({ plan, plan_expires_at: null, plan_override: true });

    it('puts the plan back in line with the subscription', async () => {
      const { mocks, updates } = makeWorld({
        rescue: overridden('free'),
        sub: {
          plan: 'growth',
          status: 'active',
          current_period_end: PERIOD_END,
          past_due_since: null,
        },
      });

      await clearRescuePlanOverride(mocks.deps, ADMIN, req);

      expect(updates[0]?.params.slice(1, 3)).toEqual(['growth', PERIOD_END]);
      const [planUpdated] = publishedOn(mocks, 'rescue.planUpdated');
      expect(planUpdated.payload).toMatchObject({
        fromPlan: 'free',
        toPlan: 'growth',
        source: 'billing',
      });
      const [audit] = publishedOn(mocks, 'rescue.actionTaken');
      expect(audit.payload).toMatchObject({ payload: { planFollowsBilling: true } });
    });

    it('applies the grace period when the subscription is past due', async () => {
      const pastDueSince = new Date('2026-07-01T10:00:00.000Z');
      const { mocks, updates } = makeWorld({
        rescue: overridden('professional'),
        sub: {
          plan: 'growth',
          status: 'past_due',
          current_period_end: new Date('2026-06-30T00:00:00.000Z'),
          past_due_since: pastDueSince,
        },
      });

      await clearRescuePlanOverride(mocks.deps, ADMIN, req);

      expect(updates[0]?.params.slice(1, 3)).toEqual([
        'growth',
        new Date(pastDueSince.getTime() + 7 * DAY),
      ]);
    });

    it('does not announce a plan change when the plan already matches the subscription', async () => {
      const { mocks } = makeWorld({
        rescue: rescueRow({ plan: 'growth', plan_expires_at: PERIOD_END, plan_override: true }),
        sub: {
          plan: 'growth',
          status: 'active',
          current_period_end: PERIOD_END,
          past_due_since: null,
        },
      });
      await clearRescuePlanOverride(mocks.deps, ADMIN, req);
      expect(publishedOn(mocks, 'rescue.planUpdated')).toHaveLength(0);
      expect(publishedOn(mocks, 'rescue.actionTaken')).toHaveLength(1);
    });
  });
});
