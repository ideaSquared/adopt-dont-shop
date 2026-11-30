import { describe, expect, it, vi } from 'vitest';

import { HandlerError, type HandlerDeps } from './adapter.js';
import {
  createCheckInsForAdoption,
  getCheckInSettings,
  updateCheckInSettings,
} from './check-in-handlers.js';

const RESCUE_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_RESCUE_ID = '22222222-2222-4222-8222-222222222222';

type Query = ReturnType<typeof vi.fn>;

vi.mock('@adopt-dont-shop/events', async () => {
  const actual =
    await vi.importActual<typeof import('@adopt-dont-shop/events')>('@adopt-dont-shop/events');
  return {
    ...actual,
    withTransaction: async (
      deps: { pool: { query: Query } },
      fn: (scope: { client: { query: Query }; publish: Query }) => Promise<unknown>
    ) => {
      const publish = vi.fn();
      const result = await fn({ client: { query: deps.pool.query }, publish });
      (deps as { _publish?: Query })._publish = publish;
      return result;
    },
  };
});

function makePrincipal(
  overrides: Partial<{ permissions: string[]; rescueId: string; roles: string[] }> = {}
) {
  return {
    userId: 'staff-1',
    roles: overrides.roles ?? ['rescue_staff'],
    permissions: overrides.permissions ?? ['rescues.update'],
    rescueId: overrides.rescueId ?? RESCUE_ID,
  } as unknown as Parameters<typeof getCheckInSettings>[1];
}

// `settingsRow` is what the SELECT on adoption_check_in_settings returns.
function makeDeps(settingsRow?: { enabled: boolean; offsets_days: number[] }): {
  deps: HandlerDeps;
  query: Query;
} {
  const query = vi.fn().mockImplementation(async (sql: string) => ({
    rows: /FROM adoption_check_in_settings/.test(sql) && settingsRow ? [settingsRow] : [],
    rowCount: 1,
  }));
  const pool = { query } as unknown as HandlerDeps['pool'];
  return { deps: { pool, nats: {} } as unknown as HandlerDeps, query };
}

function publishOf(deps: HandlerDeps): Query {
  return (deps as { _publish?: Query })._publish!;
}

const upsertCall = (query: Query) =>
  query.mock.calls.find(([sql]) => /INSERT INTO adoption_check_in_settings/.test(sql as string));

describe('getCheckInSettings', () => {
  it('reports check-ins off with the default offsets when the rescue never saved settings', async () => {
    const { deps } = makeDeps();
    const res = await getCheckInSettings(deps, makePrincipal(), { rescueId: RESCUE_ID });
    expect(res.settings).toEqual({ rescueId: RESCUE_ID, enabled: false, offsetsDays: [3, 21, 90] });
  });

  it('returns the stored settings', async () => {
    const { deps } = makeDeps({ enabled: true, offsets_days: [7, 30] });
    const res = await getCheckInSettings(deps, makePrincipal(), { rescueId: RESCUE_ID });
    expect(res.settings).toEqual({ rescueId: RESCUE_ID, enabled: true, offsetsDays: [7, 30] });
  });

  it('denies a principal without rescues.update', async () => {
    const { deps, query } = makeDeps();
    await expect(
      getCheckInSettings(deps, makePrincipal({ permissions: [] }), { rescueId: RESCUE_ID })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(query).not.toHaveBeenCalled();
  });

  it("denies reading another rescue's settings", async () => {
    const { deps, query } = makeDeps({ enabled: true, offsets_days: [7] });
    await expect(
      getCheckInSettings(deps, makePrincipal(), { rescueId: OTHER_RESCUE_ID })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(query).not.toHaveBeenCalled();
  });

  it('rejects a malformed rescue id', async () => {
    const { deps } = makeDeps();
    await expect(
      getCheckInSettings(deps, makePrincipal({ roles: ['super_admin'] }), { rescueId: 'nope' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });
});

describe('updateCheckInSettings', () => {
  it('denies a principal without rescues.update and writes nothing', async () => {
    const { deps, query } = makeDeps();
    await expect(
      updateCheckInSettings(deps, makePrincipal({ permissions: [] }), {
        rescueId: RESCUE_ID,
        enabled: true,
        offsetsDays: [],
      })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(query).not.toHaveBeenCalled();
  });

  it("denies changing another rescue's settings and writes nothing", async () => {
    const { deps, query } = makeDeps();
    await expect(
      updateCheckInSettings(deps, makePrincipal(), {
        rescueId: OTHER_RESCUE_ID,
        enabled: true,
        offsetsDays: [],
      })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(query).not.toHaveBeenCalled();
  });

  it('defaults to 3, 21 and 90 days when enabled with no offsets and none stored', async () => {
    const { deps, query } = makeDeps();
    const res = await updateCheckInSettings(deps, makePrincipal(), {
      rescueId: RESCUE_ID,
      enabled: true,
      offsetsDays: [],
    });
    expect(res.settings).toEqual({ rescueId: RESCUE_ID, enabled: true, offsetsDays: [3, 21, 90] });
    expect(upsertCall(query)?.[1]).toEqual([RESCUE_ID, true, [3, 21, 90]]);
  });

  it('keeps the stored offsets when none are sent', async () => {
    const { deps } = makeDeps({ enabled: false, offsets_days: [5, 50] });
    const res = await updateCheckInSettings(deps, makePrincipal(), {
      rescueId: RESCUE_ID,
      enabled: true,
      offsetsDays: [],
    });
    expect(res.settings?.offsetsDays).toEqual([5, 50]);
  });

  it('stores explicit offsets', async () => {
    const { deps, query } = makeDeps();
    await updateCheckInSettings(deps, makePrincipal(), {
      rescueId: RESCUE_ID,
      enabled: true,
      offsetsDays: [1, 14, 365],
    });
    expect(upsertCall(query)?.[1]).toEqual([RESCUE_ID, true, [1, 14, 365]]);
  });

  it.each([
    ['zero', [0, 5]],
    ['negative', [-3]],
    ['above 365 days', [30, 366]],
    ['non-integer', [1.5]],
    ['more than five entries', [1, 2, 3, 4, 5, 6]],
    ['duplicates', [3, 3]],
    ['unsorted', [21, 3]],
  ])('rejects offsets that are %s', async (_label, offsetsDays) => {
    const { deps, query } = makeDeps();
    const attempt = updateCheckInSettings(deps, makePrincipal(), {
      rescueId: RESCUE_ID,
      enabled: true,
      offsetsDays,
    });
    await expect(attempt).rejects.toBeInstanceOf(HandlerError);
    await expect(attempt).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(query).not.toHaveBeenCalled();
  });

  it('accepts exactly five offsets at the 365 day bound', async () => {
    const { deps } = makeDeps();
    const res = await updateCheckInSettings(deps, makePrincipal(), {
      rescueId: RESCUE_ID,
      enabled: true,
      offsetsDays: [1, 2, 3, 4, 365],
    });
    expect(res.settings?.offsetsDays).toEqual([1, 2, 3, 4, 365]);
  });

  it('publishes an applications.actionTaken audit event for the change', async () => {
    const { deps } = makeDeps({ enabled: false, offsets_days: [3, 21, 90] });
    await updateCheckInSettings(deps, makePrincipal(), {
      rescueId: RESCUE_ID,
      enabled: true,
      offsetsDays: [7],
    });

    const published = publishOf(deps);
    expect(published).toHaveBeenCalledTimes(1);
    expect(published.mock.calls[0][0]).toMatchObject({
      type: 'applications.actionTaken',
      payload: {
        service: 'service.applications',
        aggregateType: 'check_in_settings',
        aggregateId: RESCUE_ID,
        actorUserId: 'staff-1',
        action: 'update_check_in_settings',
        outcome: 'success',
        payload: {
          enabled: true,
          offsetsDays: [7],
          previousEnabled: false,
          previousOffsetsDays: [3, 21, 90],
        },
      },
    });
  });

  it('publishes no audit event when validation fails', async () => {
    const { deps } = makeDeps();
    await expect(
      updateCheckInSettings(deps, makePrincipal(), {
        rescueId: RESCUE_ID,
        enabled: true,
        offsetsDays: [0],
      })
    ).rejects.toBeInstanceOf(HandlerError);
    expect(publishOf(deps)).toBeUndefined();
  });
});

describe('createCheckInsForAdoption', () => {
  const adoption = {
    applicationId: '33333333-3333-4333-8333-333333333333',
    adopterId: '44444444-4444-4444-8444-444444444444',
    rescueId: RESCUE_ID,
    petId: '55555555-5555-4555-8555-555555555555',
    adoptedAt: '2026-06-01T12:00:00.000Z',
  };

  it('creates no rows for a rescue with no settings', async () => {
    const { deps, query } = makeDeps();
    const created = await createCheckInsForAdoption(deps.pool, adoption);
    expect(created).toBe(0);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('creates no rows when check-ins are off', async () => {
    const { deps, query } = makeDeps({ enabled: false, offsets_days: [3, 21, 90] });
    const created = await createCheckInsForAdoption(deps.pool, adoption);
    expect(created).toBe(0);
    expect(query.mock.calls.some(([sql]) => /INSERT INTO adoption_check_ins/.test(sql))).toBe(
      false
    );
  });

  it('creates one row per offset, due that many days after adoption', async () => {
    const { deps, query } = makeDeps({ enabled: true, offsets_days: [3, 21, 90] });
    await createCheckInsForAdoption(deps.pool, adoption);

    const insert = query.mock.calls.find(([sql]) =>
      /INSERT INTO adoption_check_ins/.test(sql as string)
    );
    expect(insert?.[1]).toEqual([
      adoption.applicationId,
      adoption.adopterId,
      adoption.rescueId,
      adoption.petId,
      [3, 21, 90],
      ['2026-06-04T12:00:00.000Z', '2026-06-22T12:00:00.000Z', '2026-08-30T12:00:00.000Z'],
    ]);
  });
});
