import { describe, expect, it, vi } from 'vitest';

import { ApplicationsV1 } from '@adopt-dont-shop/proto';

import type { HandlerDeps } from './adapter.js';
import type { PetsClient } from './pets-client.js';
import { makeWaitlistHandlers } from './waitlist-handlers.js';

const { WaitlistEntryStatus } = ApplicationsV1;

type Published = { type: string; id: string; payload: { action: string; payload: unknown } };

// Run the handler's writes on the pool and collect what it staged, as the real
// withTransaction would after commit.
const published: Published[] = [];
vi.mock('@adopt-dont-shop/events', async () => {
  const actual =
    await vi.importActual<typeof import('@adopt-dont-shop/events')>('@adopt-dont-shop/events');
  return {
    ...actual,
    withTransaction: async (
      deps: { pool: { query: unknown } },
      fn: (scope: { client: unknown; publish: (e: Published) => void }) => Promise<unknown>
    ) => fn({ client: deps.pool, publish: (e: Published) => published.push(e) }),
  };
});

const PET = 'pet-1';
const ENTRY_CREATED = new Date('2026-07-01T10:00:00.000Z');

const entryRow = (overrides: Record<string, unknown> = {}) => ({
  entry_id: 'entry-1',
  pet_id: PET,
  rescue_id: 'rescue-1',
  user_id: 'usr-1',
  status: 'waiting',
  created_at: ENTRY_CREATED,
  invited_at: null,
  invite_expires_at: null,
  position: 1,
  ...overrides,
});

type World = {
  // Cap on the pet (undefined = no cap).
  cap?: number;
  openApplications?: number;
  openInvites?: number;
  // The caller's own open application for the pet.
  callerHasOpenApplication?: boolean;
  activeEntries?: number;
  // The caller's active entry, if any.
  existing?: ReturnType<typeof entryRow>;
  // Rows the queue listing returns.
  queue?: Array<ReturnType<typeof entryRow>>;
};

const setup = (world: World = {}) => {
  published.length = 0;
  let inserted = false;
  const query = vi.fn((sql: string, params: unknown[] = []) => {
    if (/INSERT INTO application_waitlist_entries/.test(sql)) {
      inserted = true;
      return Promise.resolve({ rows: [] });
    }
    if (/row_number\(\)/.test(sql) && /WHERE user_id = \$2/.test(sql)) {
      if (world.existing !== undefined) {
        return Promise.resolve({ rows: [world.existing] });
      }
      return Promise.resolve({
        rows: inserted
          ? [entryRow({ entry_id: 'new-entry', position: (world.activeEntries ?? 0) + 1 })]
          : [],
      });
    }
    if (/row_number\(\)/.test(sql)) {
      return Promise.resolve({ rows: world.queue ?? [] });
    }
    if (/open_applications/.test(sql)) {
      return Promise.resolve({
        rows: [
          { open_applications: world.openApplications ?? 0, open_invites: world.openInvites ?? 0 },
        ],
      });
    }
    if (/FROM applications/.test(sql)) {
      return Promise.resolve({ rows: world.callerHasOpenApplication ? [{ one: 1 }] : [] });
    }
    if (/SELECT count\(\*\)::int AS count FROM application_waitlist_entries/.test(sql)) {
      return Promise.resolve({ rows: [{ count: world.activeEntries ?? 0 }] });
    }
    if (/UPDATE application_waitlist_entries SET status = 'left'/.test(sql)) {
      return Promise.resolve({
        rows: world.existing !== undefined ? [{ entry_id: 'entry-1', rescue_id: 'rescue-1' }] : [],
      });
    }
    return Promise.resolve({ rows: [], params });
  });
  const deps = { pool: { query }, nats: {} } as unknown as HandlerDeps;
  const petsClient = {
    getPet: vi.fn().mockResolvedValue({
      pet: { petId: PET, rescueId: 'rescue-1', maxOpenApplications: world.cap },
    }),
    close: vi.fn(),
  } as unknown as PetsClient;
  return { deps, query, petsClient, handlers: makeWaitlistHandlers(petsClient) };
};

const adopter = (
  permissions = ['applications.create', 'applications.update', 'applications.read']
) =>
  ({ userId: 'usr-1', roles: ['adopter'], permissions }) as unknown as Parameters<
    ReturnType<typeof makeWaitlistHandlers>['joinWaitlist']
  >[1];

const staff = (rescueId: string, permissions = ['applications.read']) =>
  ({ userId: 'staff-1', roles: ['rescue_staff'], permissions, rescueId }) as unknown as Parameters<
    ReturnType<typeof makeWaitlistHandlers>['listWaitlist']
  >[1];

describe('joinWaitlist', () => {
  it('adds the adopter to the queue of a pet at its cap and returns their position', async () => {
    const { deps, handlers } = setup({ cap: 2, openApplications: 2, activeEntries: 2 });

    const res = await handlers.joinWaitlist(deps, adopter(), { petId: PET });

    expect(res.entry?.status).toBe(WaitlistEntryStatus.WAITLIST_ENTRY_STATUS_WAITING);
    expect(res.position).toBe(3);
  });

  it('audits the join with ids only', async () => {
    const { deps, handlers } = setup({ cap: 1, openApplications: 1 });

    await handlers.joinWaitlist(deps, adopter(), { petId: PET });

    expect(published).toHaveLength(1);
    expect(published[0].type).toBe('applications.actionTaken');
    expect(published[0].payload).toMatchObject({
      action: 'create',
      payload: { petId: PET, rescueId: 'rescue-1', status: 'waiting' },
    });
  });

  it('is refused when the pet has no cap', async () => {
    const { deps, handlers } = setup({});
    await expect(handlers.joinWaitlist(deps, adopter(), { petId: PET })).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
    });
  });

  it('is refused when the pet is capped but still has a free slot', async () => {
    const { deps, handlers } = setup({ cap: 3, openApplications: 2 });
    await expect(handlers.joinWaitlist(deps, adopter(), { petId: PET })).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
    });
  });

  it('treats open invites as occupying slots when deciding the pet is paused', async () => {
    const { deps, handlers } = setup({ cap: 2, openApplications: 1, openInvites: 1 });

    const res = await handlers.joinWaitlist(deps, adopter(), { petId: PET });

    expect(res.position).toBe(1);
  });

  it('is refused when the adopter already has an open application for the pet', async () => {
    const { deps, handlers } = setup({
      cap: 1,
      openApplications: 1,
      callerHasOpenApplication: true,
    });
    await expect(handlers.joinWaitlist(deps, adopter(), { petId: PET })).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
    });
  });

  it('refuses the 11th active entry', async () => {
    const { deps, handlers } = setup({ cap: 1, openApplications: 1, activeEntries: 10 });
    await expect(handlers.joinWaitlist(deps, adopter(), { petId: PET })).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
    });
  });

  it('accepts the 10th active entry', async () => {
    const { deps, handlers } = setup({ cap: 1, openApplications: 1, activeEntries: 9 });
    const res = await handlers.joinWaitlist(deps, adopter(), { petId: PET });
    expect(res.position).toBe(10);
  });

  it('is idempotent: joining twice returns the existing entry and position without a new row', async () => {
    const { deps, query, handlers } = setup({
      cap: 1,
      openApplications: 1,
      existing: entryRow({ position: 4 }),
    });

    const res = await handlers.joinWaitlist(deps, adopter(), { petId: PET });

    expect(res.entry?.entryId).toBe('entry-1');
    expect(res.position).toBe(4);
    expect(query.mock.calls.some(([sql]) => /INSERT INTO/.test(sql))).toBe(false);
    expect(published).toHaveLength(0);
  });

  it('stays idempotent for an adopter holding an invite even though the pet is no longer paused', async () => {
    const { deps, handlers } = setup({
      cap: 1,
      openApplications: 0,
      existing: entryRow({
        status: 'invited',
        invite_expires_at: new Date('2026-07-03T10:00:00Z'),
      }),
    });

    const res = await handlers.joinWaitlist(deps, adopter(), { petId: PET });

    expect(res.entry?.status).toBe(WaitlistEntryStatus.WAITLIST_ENTRY_STATUS_INVITED);
  });

  it('takes the per-pet capacity lock before counting', async () => {
    const { deps, query, handlers } = setup({ cap: 1, openApplications: 1 });

    await handlers.joinWaitlist(deps, adopter(), { petId: PET });

    const sqls = query.mock.calls.map(([sql]) => sql);
    expect(sqls.findIndex(s => /pg_advisory_xact_lock/.test(s))).toBe(0);
  });

  it('rejects a caller without applications.create', async () => {
    const { deps, handlers } = setup({ cap: 1, openApplications: 1 });
    await expect(handlers.joinWaitlist(deps, adopter([]), { petId: PET })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('rejects a missing pet_id', async () => {
    const { deps, handlers } = setup();
    await expect(handlers.joinWaitlist(deps, adopter(), { petId: '' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('maps an unknown pet to NOT_FOUND', async () => {
    const { deps, petsClient, handlers } = setup();
    (petsClient.getPet as ReturnType<typeof vi.fn>).mockRejectedValue({ code: 5 });
    await expect(handlers.joinWaitlist(deps, adopter(), { petId: PET })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

describe('leaveWaitlist', () => {
  it('marks the adopter’s active entry left and audits it', async () => {
    const { deps, query, handlers } = setup({ existing: entryRow() });

    await handlers.leaveWaitlist(deps, adopter(), { petId: PET });

    const update = query.mock.calls.find(([sql]) => /SET status = 'left'/.test(sql));
    expect(update?.[1]).toEqual([PET, 'usr-1']);
    expect(published[0].payload).toMatchObject({ action: 'update', payload: { status: 'left' } });
  });

  it('is idempotent: leaving when not on the list succeeds and audits nothing', async () => {
    const { deps, handlers } = setup({});

    await expect(handlers.leaveWaitlist(deps, adopter(), { petId: PET })).resolves.toEqual({});

    expect(published).toHaveLength(0);
  });

  it('rejects a caller without applications.update', async () => {
    const { deps, handlers } = setup();
    await expect(handlers.leaveWaitlist(deps, adopter([]), { petId: PET })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });
});

describe('getMyWaitlistPosition', () => {
  it('returns the caller’s active entry and 1-based position', async () => {
    const { deps, handlers } = setup({ existing: entryRow({ position: 3 }) });

    const res = await handlers.getMyWaitlistPosition(deps, adopter(), { petId: PET });

    expect(res.position).toBe(3);
    expect(res.entry?.entryId).toBe('entry-1');
  });

  it('returns position 0 and no entry when the caller is not queued', async () => {
    const { deps, handlers } = setup({});

    const res = await handlers.getMyWaitlistPosition(deps, adopter(), { petId: PET });

    expect(res.position).toBe(0);
    expect(res.entry).toBeUndefined();
  });
});

describe('listWaitlist', () => {
  it('lists the queue with the cap and open count for staff of the pet’s rescue', async () => {
    const { deps, handlers } = setup({
      cap: 3,
      openApplications: 3,
      queue: [
        entryRow({ position: 1 }),
        entryRow({ entry_id: 'entry-2', user_id: 'usr-2', position: 2 }),
      ],
    });

    const res = await handlers.listWaitlist(deps, staff('rescue-1'), { petId: PET });

    expect(res.entries.map(e => e.entryId)).toEqual(['entry-1', 'entry-2']);
    expect(res.openApplicationCount).toBe(3);
    expect(res.maxOpenApplications).toBe(3);
  });

  it('leaves max_open_applications unset for a pet without a cap', async () => {
    const { deps, handlers } = setup({});
    const res = await handlers.listWaitlist(deps, staff('rescue-1'), { petId: PET });
    expect(res.maxOpenApplications).toBeUndefined();
  });

  it('denies staff of another rescue', async () => {
    const { deps, handlers } = setup({ cap: 3 });
    await expect(
      handlers.listWaitlist(deps, staff('rescue-other'), { petId: PET })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('denies a caller without applications.read', async () => {
    const { deps, handlers } = setup({ cap: 3 });
    await expect(
      handlers.listWaitlist(deps, staff('rescue-1', []), { petId: PET })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });
});

describe('getPetApplicationCapacity', () => {
  it('reports paused to an anonymous caller when open applications reach the cap', async () => {
    const { deps, handlers } = setup({ cap: 2, openApplications: 2 });

    const res = await handlers.getPetApplicationCapacity(deps, null, { petId: PET });

    expect(res).toEqual({ applicationsPaused: true });
  });

  it('counts open invites toward paused', async () => {
    const { deps, handlers } = setup({ cap: 2, openApplications: 1, openInvites: 1 });
    const res = await handlers.getPetApplicationCapacity(deps, null, { petId: PET });
    expect(res.applicationsPaused).toBe(true);
  });

  it('reports not paused while a slot is free', async () => {
    const { deps, handlers } = setup({ cap: 2, openApplications: 1 });
    const res = await handlers.getPetApplicationCapacity(deps, null, { petId: PET });
    expect(res.applicationsPaused).toBe(false);
  });

  it('reports not paused for a pet without a cap, without counting anything', async () => {
    const { deps, query, handlers } = setup({ openApplications: 99 });

    const res = await handlers.getPetApplicationCapacity(deps, null, { petId: PET });

    expect(res.applicationsPaused).toBe(false);
    expect(query).not.toHaveBeenCalled();
  });

  it('exposes only the boolean, never counts or the cap', async () => {
    const { deps, handlers } = setup({ cap: 2, openApplications: 2 });
    const res = await handlers.getPetApplicationCapacity(deps, null, { petId: PET });
    expect(Object.keys(res)).toEqual(['applicationsPaused']);
  });
});
