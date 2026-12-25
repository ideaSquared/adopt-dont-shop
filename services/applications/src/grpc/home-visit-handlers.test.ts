import { beforeEach, describe, expect, it, vi } from 'vitest';

import { HandlerError, type HandlerDeps } from './adapter.js';
import {
  listHomeVisits,
  listMyHomeVisits,
  updateHomeVisit as updateHomeVisitHandler,
} from './home-visit-handlers.js';
import type { RescueClient } from './rescue-client.js';

type Published = { type: string; id: string; payload: Record<string, unknown> };

// Run the handler's writes on the pool and collect what it staged, as the real
// withTransaction would after commit. A throw drops the staged events, like a rollback.
const published: Published[] = [];
vi.mock('@adopt-dont-shop/events', async () => {
  const actual =
    await vi.importActual<typeof import('@adopt-dont-shop/events')>('@adopt-dont-shop/events');
  return {
    ...actual,
    withTransaction: async (
      deps: { pool: { query: unknown } },
      fn: (scope: { client: unknown; publish: (e: Published) => void }) => Promise<unknown>
    ) => {
      const staged: Published[] = [];
      const result = await fn({ client: deps.pool, publish: e => staged.push(e) });
      published.push(...staged);
      return result;
    },
  };
});

const listStaffMembers = vi.fn();
const rescueClient = { listStaffMembers, close: vi.fn() } as unknown as RescueClient;
const updateHomeVisit = (
  deps: Parameters<typeof updateHomeVisitHandler>[0],
  principal: Parameters<typeof updateHomeVisitHandler>[1],
  req: Parameters<typeof updateHomeVisitHandler>[2]
) => updateHomeVisitHandler(deps, principal, req, rescueClient);

beforeEach(() => {
  published.length = 0;
  listStaffMembers.mockReset();
});

function makePrincipal(
  overrides: Partial<{
    userId: string;
    roles: string[];
    permissions: string[];
    rescueId: string;
  }> = {}
) {
  return {
    userId: overrides.userId ?? 'usr-1',
    roles: overrides.roles ?? ['adopter'],
    permissions: overrides.permissions ?? ['applications.read', 'applications.update'],
    ...(overrides.rescueId !== undefined ? { rescueId: overrides.rescueId } : {}),
  } as unknown as Parameters<typeof listHomeVisits>[1];
}

function makeDeps(): { deps: HandlerDeps; query: ReturnType<typeof vi.fn> } {
  const query = vi.fn();
  const pool = { query } as unknown as HandlerDeps['pool'];
  return { deps: { pool, nats: {} } as unknown as HandlerDeps, query };
}

function ownerRow(overrides: Partial<{ user_id: string; rescue_id: string; status: string }> = {}) {
  return {
    user_id: overrides.user_id ?? 'usr-1',
    rescue_id: overrides.rescue_id ?? 'rsc-1',
    status: overrides.status ?? 'submitted',
  };
}

const visitRow = {
  visit_id: 'visit-1',
  application_id: 'app-1',
  scheduled_date: '2026-06-10',
  scheduled_time: '14:00:00',
  assigned_staff: 'staff-1',
  status: 'scheduled',
  notes: 'bring a leash',
  outcome: null,
  outcome_notes: null,
  reschedule_reason: null,
  cancelled_reason: null,
  completed_at: null,
  created_at: new Date('2026-06-01T10:00:00.000Z'),
  updated_at: new Date('2026-06-01T10:00:00.000Z'),
};

describe('listHomeVisits', () => {
  it('throws INVALID_ARGUMENT when application_id is empty', async () => {
    const { deps, query } = makeDeps();
    await expect(
      listHomeVisits(deps, makePrincipal(), { applicationId: '' })
    ).rejects.toBeInstanceOf(HandlerError);
    expect(query).not.toHaveBeenCalled();
  });

  it('throws NOT_FOUND when the application does not exist', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [] });
    await expect(
      listHomeVisits(deps, makePrincipal(), { applicationId: 'missing' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('denies an adopter who is not the application owner', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [ownerRow({ user_id: 'someone-else' })] });
    await expect(
      listHomeVisits(deps, makePrincipal({ userId: 'usr-1' }), { applicationId: 'app-1' })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  // ADS-1261: home visits on a draft application are private to the owning adopter.
  it('denies rescue staff reading home visits on a draft application', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [ownerRow({ status: 'draft' })] });
    await expect(
      listHomeVisits(
        deps,
        makePrincipal({ userId: 'staff-1', roles: ['rescue_staff'], rescueId: 'rsc-1' }),
        { applicationId: 'app-1' }
      )
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('lets the owning adopter read home visits on their own draft', async () => {
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({ rows: [ownerRow({ user_id: 'usr-1', status: 'draft' })] })
      .mockResolvedValueOnce({ rows: [visitRow] });
    const res = await listHomeVisits(deps, makePrincipal({ userId: 'usr-1' }), {
      applicationId: 'app-1',
    });
    expect(res.visits).toHaveLength(1);
  });

  // #1932: who checks the home, what they wrote and what they concluded are staff only.
  it('shows the owning adopter when and how the visit happens, without staff detail', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [ownerRow({ user_id: 'usr-1' })] }).mockResolvedValueOnce({
      rows: [
        {
          ...visitRow,
          status: 'completed',
          outcome: 'rejected',
          outcome_notes: 'garden not secure',
          reschedule_reason: 'checker unavailable',
          cancelled_reason: 'staff reason',
          completed_at: new Date('2026-06-10T15:00:00.000Z'),
        },
      ],
    });

    const res = await listHomeVisits(deps, makePrincipal({ userId: 'usr-1' }), {
      applicationId: 'app-1',
    });

    expect(res.visits).toHaveLength(1);
    expect(res.visits[0]).toEqual({
      visitId: 'visit-1',
      applicationId: 'app-1',
      scheduledDate: '2026-06-10',
      scheduledTime: '14:00:00',
      status: 'completed',
      completedAt: '2026-06-10T15:00:00.000Z',
      createdAt: '2026-06-01T10:00:00.000Z',
      updatedAt: '2026-06-01T10:00:00.000Z',
    });
  });

  it('lets rescue staff of the application rescue list visits', async () => {
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({ rows: [ownerRow({ user_id: 'other', rescue_id: 'rsc-9' })] })
      .mockResolvedValueOnce({ rows: [visitRow] });

    const res = await listHomeVisits(
      deps,
      makePrincipal({ userId: 'staff-1', roles: ['rescue_staff'], rescueId: 'rsc-9' }),
      { applicationId: 'app-1' }
    );

    expect(res.visits).toEqual([
      expect.objectContaining({ assignedStaff: 'staff-1', notes: 'bring a leash' }),
    ]);
  });

  // ADS-1323: the query ran with no LIMIT.
  it('caps the query with a LIMIT (ADS-1323)', async () => {
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({ rows: [ownerRow({ user_id: 'usr-1' })] })
      .mockResolvedValueOnce({ rows: [] });
    await listHomeVisits(deps, makePrincipal({ userId: 'usr-1' }), { applicationId: 'app-1' });
    const [sql] = query.mock.calls[1] as [string, unknown[]];
    expect(sql).toMatch(/LIMIT\s+\d+/i);
  });
});

describe('updateHomeVisit', () => {
  it('throws INVALID_ARGUMENT when visit_id is empty', async () => {
    const { deps, query } = makeDeps();
    await expect(
      updateHomeVisit(deps, makePrincipal(), { applicationId: 'app-1', visitId: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(query).not.toHaveBeenCalled();
  });

  it('throws PERMISSION_DENIED without applications.review scoped to the rescue', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [ownerRow({ rescue_id: 'rsc-1' })] });
    await expect(
      updateHomeVisit(
        deps,
        makePrincipal({ userId: 'staff-1', roles: ['rescue_staff'], rescueId: 'rsc-9' }),
        { applicationId: 'app-1', visitId: 'visit-1' }
      )
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('throws NOT_FOUND when the visit does not belong to the application', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [ownerRow()] }).mockResolvedValueOnce({ rows: [] });
    await expect(
      updateHomeVisit(
        deps,
        makePrincipal({
          userId: 'staff-1',
          roles: ['rescue_staff'],
          rescueId: 'rsc-1',
          permissions: ['applications.review'],
        }),
        { applicationId: 'app-1', visitId: 'missing' }
      )
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('throws INVALID_ARGUMENT on an unrecognised status', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [ownerRow()] }).mockResolvedValueOnce({ rows: [visitRow] });
    await expect(
      updateHomeVisit(
        deps,
        makePrincipal({
          userId: 'staff-1',
          roles: ['rescue_staff'],
          rescueId: 'rsc-1',
          permissions: ['applications.review'],
        }),
        { applicationId: 'app-1', visitId: 'visit-1', status: 'bogus' }
      )
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('throws INVALID_ARGUMENT on an illegal status transition', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [ownerRow()] }).mockResolvedValueOnce({
      rows: [{ ...visitRow, status: 'completed' }],
    });
    await expect(
      updateHomeVisit(
        deps,
        makePrincipal({
          userId: 'staff-1',
          roles: ['rescue_staff'],
          rescueId: 'rsc-1',
          permissions: ['applications.review'],
        }),
        { applicationId: 'app-1', visitId: 'visit-1', status: 'in_progress' }
      )
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('throws INVALID_ARGUMENT on an unrecognised outcome', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [ownerRow()] }).mockResolvedValueOnce({ rows: [visitRow] });
    await expect(
      updateHomeVisit(
        deps,
        makePrincipal({
          userId: 'staff-1',
          roles: ['rescue_staff'],
          rescueId: 'rsc-1',
          permissions: ['applications.review'],
        }),
        { applicationId: 'app-1', visitId: 'visit-1', outcome: 'bogus' }
      )
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('marks the visit in_progress and logs the transition', async () => {
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({ rows: [ownerRow()] })
      .mockResolvedValueOnce({ rows: [visitRow] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ ...visitRow, status: 'in_progress' }] });

    const res = await updateHomeVisit(
      deps,
      makePrincipal({
        userId: 'staff-1',
        roles: ['rescue_staff'],
        rescueId: 'rsc-1',
        permissions: ['applications.review'],
      }),
      { applicationId: 'app-1', visitId: 'visit-1', status: 'in_progress' }
    );

    expect(res.visit?.status).toBe('in_progress');
    const transitionCall = query.mock.calls.find(([sql]) =>
      (sql as string).includes('INSERT INTO home_visit_status_transitions')
    );
    expect(transitionCall?.[1]).toEqual([
      expect.any(String),
      'visit-1',
      'scheduled',
      'in_progress',
      'staff-1',
      null,
    ]);
  });

  it('reschedules without a status change and skips the transition log', async () => {
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({ rows: [ownerRow()] })
      .mockResolvedValueOnce({ rows: [visitRow] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ ...visitRow, scheduled_date: '2026-06-15' }] });

    const res = await updateHomeVisit(
      deps,
      makePrincipal({
        userId: 'staff-1',
        roles: ['rescue_staff'],
        rescueId: 'rsc-1',
        permissions: ['applications.review'],
      }),
      {
        applicationId: 'app-1',
        visitId: 'visit-1',
        scheduledDate: '2026-06-15',
        scheduledTime: '10:00:00',
      }
    );

    expect(res.visit?.scheduledDate).toBe('2026-06-15');
    const transitionCall = query.mock.calls.find(([sql]) =>
      (sql as string).includes('INSERT INTO home_visit_status_transitions')
    );
    expect(transitionCall).toBeUndefined();
  });

  it('completes the visit with outcome + notes', async () => {
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({ rows: [ownerRow()] })
      .mockResolvedValueOnce({ rows: [{ ...visitRow, status: 'in_progress' }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          {
            ...visitRow,
            status: 'completed',
            outcome: 'approved',
            completed_at: new Date('2026-06-10T15:00:00.000Z'),
          },
        ],
      });

    const res = await updateHomeVisit(
      deps,
      makePrincipal({
        userId: 'staff-1',
        roles: ['rescue_staff'],
        rescueId: 'rsc-1',
        permissions: ['applications.review'],
      }),
      {
        applicationId: 'app-1',
        visitId: 'visit-1',
        status: 'completed',
        outcome: 'approved',
        completedAt: '2026-06-10T15:00:00.000Z',
      }
    );

    expect(res.visit?.status).toBe('completed');
    expect(res.visit?.outcome).toBe('approved');
    expect(res.visit?.completedAt).toBe('2026-06-10T15:00:00.000Z');
  });

  // ADS-1272 (defence-in-depth): home visits are a post-submission staff action
  // — even staff of the owning rescue must not mutate one while the application
  // is still a private draft.
  it('denies updating a home visit on a draft application', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [ownerRow({ status: 'draft' })] });
    await expect(
      updateHomeVisit(
        deps,
        makePrincipal({
          userId: 'staff-1',
          roles: ['rescue_staff'],
          rescueId: 'rsc-1',
          permissions: ['applications.review'],
        }),
        { applicationId: 'app-1', visitId: 'visit-1', status: 'in_progress' }
      )
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    // Never reaches the visit SELECT.
    expect(query).toHaveBeenCalledTimes(1);
  });
});

// #1928: visit type, mode and video link.
describe('home visit type, mode and video link', () => {
  const staff = () =>
    makePrincipal({
      userId: 'staff-1',
      roles: ['rescue_staff'],
      rescueId: 'rsc-1',
      permissions: ['applications.review'],
    });
  const scheduledAt = new Date('2026-06-10T13:00:00.000Z');
  const videoRow = {
    ...visitRow,
    visit_type: 'meet_and_greet',
    mode: 'video',
    video_link: 'https://meet.example.org/room/abc',
    scheduled_at: scheduledAt,
  };

  const updateCall = (query: ReturnType<typeof vi.fn>) =>
    query.mock.calls.find(([sql]) => (sql as string).includes('UPDATE home_visits')) as [
      string,
      unknown[],
    ];

  it('lists the type, mode, link and scheduled instant of each visit', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [ownerRow()] }).mockResolvedValueOnce({ rows: [videoRow] });

    const res = await listHomeVisits(deps, makePrincipal(), { applicationId: 'app-1' });

    expect(res.visits[0]).toMatchObject({
      visitType: 'meet_and_greet',
      mode: 'video',
      videoLink: 'https://meet.example.org/room/abc',
      scheduledAt: '2026-06-10T13:00:00.000Z',
    });
  });

  it('omits the link and scheduled instant when a visit has none', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [ownerRow()] }).mockResolvedValueOnce({
      rows: [
        {
          ...visitRow,
          visit_type: 'home_check',
          mode: 'in_person',
          video_link: null,
          scheduled_at: null,
        },
      ],
    });

    const res = await listHomeVisits(deps, makePrincipal(), { applicationId: 'app-1' });

    expect(res.visits[0]).toMatchObject({ visitType: 'home_check', mode: 'in_person' });
    expect(res.visits[0]).not.toHaveProperty('videoLink');
    expect(res.visits[0]).not.toHaveProperty('scheduledAt');
  });

  it('switches a visit to video with a link', async () => {
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({ rows: [ownerRow()] })
      .mockResolvedValueOnce({
        rows: [{ ...visitRow, visit_type: 'home_check', mode: 'in_person', video_link: null }],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [videoRow] });

    await updateHomeVisit(deps, staff(), {
      applicationId: 'app-1',
      visitId: 'visit-1',
      mode: 'video',
      videoLink: 'https://meet.example.org/room/abc',
    });

    const params = updateCall(query)[1];
    expect(params.slice(11)).toEqual(['video', true, 'https://meet.example.org/room/abc']);
  });

  it('clears the link when a video visit goes in person', async () => {
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({ rows: [ownerRow()] })
      .mockResolvedValueOnce({ rows: [videoRow] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ ...videoRow, mode: 'in_person', video_link: null }] });

    await updateHomeVisit(deps, staff(), {
      applicationId: 'app-1',
      visitId: 'visit-1',
      mode: 'in_person',
    });

    expect(updateCall(query)[1].slice(11)).toEqual(['in_person', true, null]);
  });

  it('leaves mode and link alone when the update does not mention them', async () => {
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({ rows: [ownerRow()] })
      .mockResolvedValueOnce({ rows: [videoRow] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [videoRow] });

    await updateHomeVisit(deps, staff(), {
      applicationId: 'app-1',
      visitId: 'visit-1',
      notes: 'running late',
    });

    expect(updateCall(query)[1].slice(11)).toEqual([null, false, null]);
  });

  it.each([
    ['video without a link', { mode: 'video' }],
    ['an http link', { videoLink: 'http://meet.example.org/a' }],
    ['an unrecognised mode', { mode: 'hologram' }],
  ])('rejects %s with INVALID_ARGUMENT and writes nothing', async (_label, extra) => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [ownerRow()] }).mockResolvedValueOnce({
      rows: [{ ...visitRow, visit_type: 'home_check', mode: 'in_person', video_link: null }],
    });

    await expect(
      updateHomeVisit(deps, staff(), { applicationId: 'app-1', visitId: 'visit-1', ...extra })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(updateCall(query)).toBeUndefined();
  });
});

// #1929: checker assignment, the checker's own view, and outcomes with an audit trail.
describe('home visit checkers (#1929)', () => {
  const staff = () =>
    makePrincipal({
      userId: 'staff-1',
      roles: ['rescue_staff'],
      rescueId: 'rsc-1',
      permissions: ['applications.review'],
    });
  const checker = (overrides: { userId?: string; rescueId?: string } = {}) =>
    makePrincipal({
      userId: overrides.userId ?? 'checker-1',
      roles: ['rescue_volunteer'],
      rescueId: overrides.rescueId ?? 'rsc-1',
      permissions: ['home_visits.conduct'],
    });
  const assignedRow = { ...visitRow, assigned_staff: 'checker-1' };
  const req = { applicationId: 'app-1', visitId: 'visit-1' };

  const writes = (query: ReturnType<typeof vi.fn>) =>
    query.mock.calls.filter(([sql]) => /UPDATE home_visits|INSERT INTO/.test(sql as string));

  describe('assigning a checker', () => {
    it('lets staff assign a member of their rescue and audits the assignment', async () => {
      const { deps, query } = makeDeps();
      query
        .mockResolvedValueOnce({ rows: [ownerRow()] })
        .mockResolvedValueOnce({ rows: [visitRow] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ ...visitRow, assigned_staff: 'checker-2' }] });
      listStaffMembers.mockResolvedValueOnce({
        staffMembers: [{ userId: 'checker-2' }, { userId: 'staff-1' }],
      });

      const res = await updateHomeVisit(deps, staff(), { ...req, assignedStaff: 'checker-2' });

      expect(res.visit?.assignedStaff).toBe('checker-2');
      expect(listStaffMembers).toHaveBeenCalledWith({ rescueId: 'rsc-1' }, expect.anything());
      expect(published).toHaveLength(1);
      expect(published[0]).toMatchObject({
        type: 'applications.actionTaken',
        payload: {
          aggregateType: 'home_visit',
          aggregateId: 'visit-1',
          action: 'assign',
          actorUserId: 'staff-1',
          payload: { previousAssignedStaff: 'staff-1', assignedStaff: 'checker-2' },
        },
      });
    });

    it('rejects someone who is not staff of the rescue and writes nothing', async () => {
      const { deps, query } = makeDeps();
      query.mockResolvedValueOnce({ rows: [ownerRow()] });
      listStaffMembers.mockResolvedValueOnce({ staffMembers: [{ userId: 'staff-1' }] });

      await expect(
        updateHomeVisit(deps, staff(), { ...req, assignedStaff: 'someone-from-elsewhere' })
      ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
      expect(writes(query)).toHaveLength(0);
      expect(published).toHaveLength(0);
    });

    it('rejects an empty assigned_staff', async () => {
      const { deps, query } = makeDeps();
      query.mockResolvedValueOnce({ rows: [ownerRow()] });
      await expect(
        updateHomeVisit(deps, staff(), { ...req, assignedStaff: '' })
      ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
      expect(listStaffMembers).not.toHaveBeenCalled();
    });

    it.each([
      [14, 'UNAVAILABLE'],
      [4, 'UNAVAILABLE'],
      [7, 'PERMISSION_DENIED'],
      [13, 'INTERNAL'],
    ])('maps a rescue lookup failure with gRPC code %i to %s', async (code, expected) => {
      const { deps, query } = makeDeps();
      query.mockResolvedValueOnce({ rows: [ownerRow()] });
      listStaffMembers.mockRejectedValueOnce({ code });
      await expect(
        updateHomeVisit(deps, staff(), { ...req, assignedStaff: 'checker-2' })
      ).rejects.toMatchObject({ code: expected });
      expect(writes(query)).toHaveLength(0);
    });

    it('does not let a checker assign anyone, even themselves', async () => {
      const { deps, query } = makeDeps();
      query.mockResolvedValueOnce({ rows: [ownerRow()] });
      await expect(
        updateHomeVisit(deps, checker(), { ...req, assignedStaff: 'checker-1' })
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
      expect(listStaffMembers).not.toHaveBeenCalled();
      expect(writes(query)).toHaveLength(0);
    });

    it('does not audit an assignment that changes nothing', async () => {
      const { deps, query } = makeDeps();
      query
        .mockResolvedValueOnce({ rows: [ownerRow()] })
        .mockResolvedValueOnce({ rows: [assignedRow] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [assignedRow] });
      listStaffMembers.mockResolvedValueOnce({ staffMembers: [{ userId: 'checker-1' }] });
      await updateHomeVisit(deps, staff(), { ...req, assignedStaff: 'checker-1' });
      expect(published).toHaveLength(0);
    });
  });

  describe('recording an outcome', () => {
    it('lets the assigned checker complete their visit and audits the outcome', async () => {
      const { deps, query } = makeDeps();
      query
        .mockResolvedValueOnce({ rows: [ownerRow()] })
        .mockResolvedValueOnce({ rows: [{ ...assignedRow, status: 'in_progress' }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({
          rows: [{ ...assignedRow, status: 'completed', outcome: 'approved' }],
        });

      const res = await updateHomeVisit(deps, checker(), {
        ...req,
        status: 'completed',
        outcome: 'approved',
        outcomeNotes: 'secure garden',
      });

      expect(res.visit).toMatchObject({ status: 'completed', outcome: 'approved' });
      expect(published).toHaveLength(1);
      expect(published[0].payload).toMatchObject({
        action: 'record_outcome',
        actorUserId: 'checker-1',
        payload: { outcome: 'approved', status: 'completed', recordedByAssignedChecker: true },
      });
      // Notes are personal data and stay out of the audit trail.
      expect(JSON.stringify(published[0])).not.toContain('secure garden');
    });

    it('denies a checker a visit assigned to someone else and writes nothing', async () => {
      const { deps, query } = makeDeps();
      query
        .mockResolvedValueOnce({ rows: [ownerRow()] })
        .mockResolvedValueOnce({ rows: [{ ...visitRow, assigned_staff: 'checker-2' }] });
      await expect(
        updateHomeVisit(deps, checker(), { ...req, status: 'completed', outcome: 'approved' })
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
      expect(writes(query)).toHaveLength(0);
      expect(published).toHaveLength(0);
    });

    it('denies a checker an unassigned visit', async () => {
      const { deps, query } = makeDeps();
      query
        .mockResolvedValueOnce({ rows: [ownerRow()] })
        .mockResolvedValueOnce({ rows: [{ ...visitRow, assigned_staff: null }] });
      await expect(
        updateHomeVisit(deps, checker(), { ...req, outcome: 'approved' })
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
      expect(writes(query)).toHaveLength(0);
    });

    it('denies a checker from another rescue', async () => {
      const { deps, query } = makeDeps();
      query.mockResolvedValueOnce({ rows: [ownerRow({ rescue_id: 'rsc-1' })] });
      await expect(
        updateHomeVisit(deps, checker({ rescueId: 'rsc-9' }), { ...req, outcome: 'approved' })
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    });

    it.each([
      ['rescheduling', { scheduledDate: '2026-07-01' }],
      ['cancelling', { status: 'cancelled' }],
      ['a cancellation reason', { cancelledReason: 'no' }],
      ['switching to video', { mode: 'video', videoLink: 'https://meet.example.org/a' }],
    ])('keeps %s staff-only for a checker', async (_label, extra) => {
      const { deps, query } = makeDeps();
      query.mockResolvedValueOnce({ rows: [ownerRow()] });
      await expect(updateHomeVisit(deps, checker(), { ...req, ...extra })).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      });
      expect(writes(query)).toHaveLength(0);
    });

    it.each([
      ['an outcome with no status', { outcome: 'approved' }],
      ['outcome notes with no status', { outcomeNotes: 'x' }],
      ['an outcome while moving to in_progress', { status: 'in_progress', outcome: 'approved' }],
    ])('rejects %s from a checker', async (_label, extra) => {
      const { deps, query } = makeDeps();
      query
        .mockResolvedValueOnce({ rows: [ownerRow()] })
        .mockResolvedValueOnce({ rows: [{ ...assignedRow, status: 'in_progress' }] });
      await expect(updateHomeVisit(deps, checker(), { ...req, ...extra })).rejects.toMatchObject({
        code: 'FAILED_PRECONDITION',
      });
      expect(writes(query)).toHaveLength(0);
    });

    it.each(['completed', 'cancelled'])('rejects a checker changing a %s visit', async terminal => {
      const { deps, query } = makeDeps();
      query.mockResolvedValueOnce({ rows: [ownerRow()] }).mockResolvedValueOnce({
        rows: [{ ...assignedRow, status: terminal, outcome: 'approved' }],
      });
      await expect(
        updateHomeVisit(deps, checker(), { ...req, status: 'completed', outcome: 'rejected' })
      ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
      expect(writes(query)).toHaveLength(0);
      expect(published).toHaveLength(0);
    });

    it('still lets staff correct the outcome of a completed visit', async () => {
      const { deps, query } = makeDeps();
      query
        .mockResolvedValueOnce({ rows: [ownerRow()] })
        .mockResolvedValueOnce({ rows: [{ ...assignedRow, status: 'completed' }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ ...assignedRow, status: 'completed' }] });
      await expect(
        updateHomeVisit(deps, staff(), { ...req, outcome: 'conditional' })
      ).resolves.toBeDefined();
    });

    it('audits an outcome staff record, flagged as not by the checker', async () => {
      const { deps, query } = makeDeps();
      query
        .mockResolvedValueOnce({ rows: [ownerRow()] })
        .mockResolvedValueOnce({ rows: [{ ...assignedRow, status: 'in_progress' }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ ...assignedRow, status: 'completed' }] });
      await updateHomeVisit(deps, staff(), { ...req, status: 'completed', outcome: 'rejected' });
      expect(published[0].payload).toMatchObject({
        action: 'record_outcome',
        payload: { outcome: 'rejected', recordedByAssignedChecker: false },
      });
    });

    it('publishes nothing when the write fails', async () => {
      const { deps, query } = makeDeps();
      query
        .mockResolvedValueOnce({ rows: [ownerRow()] })
        .mockResolvedValueOnce({ rows: [{ ...assignedRow, status: 'in_progress' }] })
        .mockRejectedValueOnce(new Error('db down'));
      await expect(
        updateHomeVisit(deps, checker(), { ...req, status: 'completed', outcome: 'approved' })
      ).rejects.toThrow('db down');
      expect(published).toHaveLength(0);
    });

    it('denies a member holding neither permission', async () => {
      const { deps, query } = makeDeps();
      query.mockResolvedValueOnce({ rows: [ownerRow()] });
      await expect(
        updateHomeVisit(
          deps,
          makePrincipal({
            userId: 'p',
            roles: ['rescue_volunteer'],
            rescueId: 'rsc-1',
            permissions: ['pets.read'],
          }),
          { ...req, outcome: 'approved' }
        )
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    });
  });

  describe('listMyHomeVisits', () => {
    const myRow = {
      visit_id: 'visit-1',
      application_id: 'app-1',
      rescue_id: 'rsc-1',
      scheduled_date: '2026-07-01',
      scheduled_time: '14:00:00',
      scheduled_at: new Date('2026-07-01T13:00:00.000Z'),
      status: 'scheduled',
      visit_type: 'home_check',
      mode: 'in_person',
      video_link: null,
      notes: 'side gate',
      outcome: null,
      outcome_notes: null,
      completed_at: null,
      application_status: 'home_visit_scheduled',
      applicant_name: 'Sam Adopter',
      applicant_phone: '07700 900123',
      address_line: '1 High Street',
      city: 'Leeds',
      postcode: 'LS1 1AA',
      pet_type: 'dog',
      pet_breed: 'Labrador',
    };

    it("lists the caller's visits with only what a visit needs", async () => {
      const { deps, query } = makeDeps();
      query.mockResolvedValueOnce({ rows: [myRow] });

      const res = await listMyHomeVisits(deps, checker(), {});

      expect(res.visits).toEqual([
        {
          visitId: 'visit-1',
          applicationId: 'app-1',
          rescueId: 'rsc-1',
          scheduledDate: '2026-07-01',
          scheduledTime: '14:00:00',
          scheduledAt: '2026-07-01T13:00:00.000Z',
          status: 'scheduled',
          visitType: 'home_check',
          mode: 'in_person',
          notes: 'side gate',
          applicantName: 'Sam Adopter',
          applicantPhone: '07700 900123',
          address: '1 High Street, Leeds, LS1 1AA',
          petType: 'dog',
          petBreed: 'Labrador',
        },
      ]);
    });

    it('queries by the caller and their rescue only, soonest first, with a cap', async () => {
      const { deps, query } = makeDeps();
      query.mockResolvedValueOnce({ rows: [] });
      await listMyHomeVisits(deps, checker(), {});
      const [sql, params] = query.mock.calls[0] as [string, unknown[]];
      expect(params).toEqual(['checker-1', 'rsc-1']);
      expect(sql).toMatch(/v\.assigned_staff = \$1/);
      expect(sql).toMatch(/ORDER BY v\.scheduled_at ASC/);
      expect(sql).toMatch(/LIMIT\s+\d+/i);
      expect(sql).toMatch(/NOT IN \('draft', 'withdrawn'\)/);
    });

    it('withholds the address on a video visit', async () => {
      const { deps, query } = makeDeps();
      query.mockResolvedValueOnce({
        rows: [{ ...myRow, mode: 'video', video_link: 'https://meet.example.org/a' }],
      });
      const res = await listMyHomeVisits(deps, checker(), {});
      expect(res.visits[0]).toMatchObject({
        mode: 'video',
        videoLink: 'https://meet.example.org/a',
      });
      expect(res.visits[0]).not.toHaveProperty('address');
    });

    it.each([
      ['a completed visit', { status: 'completed' }],
      ['a cancelled visit', { status: 'cancelled' }],
      ['a rejected application', { application_status: 'rejected' }],
    ])('drops the adopter phone and address for %s', async (_label, override) => {
      const { deps, query } = makeDeps();
      query.mockResolvedValueOnce({ rows: [{ ...myRow, ...override }] });
      const res = await listMyHomeVisits(deps, checker(), {});
      expect(res.visits).toHaveLength(1);
      expect(res.visits[0]).not.toHaveProperty('applicantPhone');
      expect(res.visits[0]).not.toHaveProperty('address');
    });

    it('never returns the adopter email, date of birth or answers', async () => {
      const { deps, query } = makeDeps();
      query.mockResolvedValueOnce({ rows: [myRow] });
      const res = await listMyHomeVisits(deps, checker(), {});
      const keys = Object.keys(res.visits[0]);
      expect(keys).not.toEqual(expect.arrayContaining(['applicantEmail']));
      const [sql] = query.mock.calls[0] as [string];
      expect(sql).not.toMatch(/applicant_email|dateOfBirth|occupation/);
    });

    it('requires home_visits.conduct and a rescue', async () => {
      const { deps, query } = makeDeps();
      await expect(
        listMyHomeVisits(
          deps,
          makePrincipal({ permissions: ['applications.read'], rescueId: 'rsc-1' }),
          {}
        )
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
      await expect(
        listMyHomeVisits(
          deps,
          makePrincipal({ permissions: ['home_visits.conduct'], roles: ['adopter'] }),
          {}
        )
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
      expect(query).not.toHaveBeenCalled();
    });
  });
});
