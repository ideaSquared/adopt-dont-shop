import { describe, expect, it, vi } from 'vitest';

import { ApplicationsV1 } from '@adopt-dont-shop/proto';

import type { ApplicationEvent } from '../domain/index.js';

import { HandlerError, type HandlerDeps } from './adapter.js';
import { getApplication, listApplications } from './read-handlers.js';

const S = ApplicationsV1.ApplicationStatus;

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
    permissions: overrides.permissions ?? ['applications.read'],
    ...(overrides.rescueId !== undefined ? { rescueId: overrides.rescueId } : {}),
  } as unknown as Parameters<typeof getApplication>[1];
}

function makeDeps(): { deps: HandlerDeps; query: ReturnType<typeof vi.fn> } {
  const query = vi.fn();
  const pool = { query } as unknown as HandlerDeps['pool'];
  return { deps: { pool, nats: {} } as unknown as HandlerDeps, query };
}

// An event-store row as loadEventRows reads it.
function storeRow(version: number, event: ApplicationEvent, actor: string | null = null): unknown {
  return {
    event_id: `evt-${version}`,
    event_data: event,
    occurred_at: new Date(`2026-06-0${version}T12:00:00.000Z`),
    actor_user_id: actor,
    version,
  };
}

const draftCreated: ApplicationEvent = {
  type: 'draftCreated',
  applicationId: 'app-1',
  adopterId: 'usr-1',
  petId: 'pet-1',
  rescueId: 'rsc-1',
  at: '2026-06-01T12:00:00.000Z',
};

const draftSubmitted: ApplicationEvent = {
  type: 'draftSubmitted',
  applicationId: 'app-1',
  at: '2026-06-02T12:00:00.000Z',
};

// A submitted application's event-store rows (loadEventRows shape).
function submittedRows(): unknown[] {
  return [storeRow(1, draftCreated), storeRow(2, draftSubmitted)];
}

// A submitted application's rows as loadAggregate reads them (just
// event_data matters — fold ignores the rest).
function aggregateRows(): unknown[] {
  return [{ event_data: draftCreated }, { event_data: draftSubmitted }];
}

describe('getApplication', () => {
  it('throws INVALID_ARGUMENT on missing application_id', async () => {
    const { deps } = makeDeps();
    await expect(
      getApplication(deps, makePrincipal(), { applicationId: '', includeTimeline: false })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('throws NOT_FOUND for an unknown aggregate', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [] });
    await expect(
      getApplication(deps, makePrincipal(), { applicationId: 'app-x', includeTimeline: false })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('lets the owning adopter read their application', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: submittedRows() });
    const res = await getApplication(deps, makePrincipal(), {
      applicationId: 'app-1',
      includeTimeline: false,
    });
    expect(res.application?.status).toBe(S.APPLICATION_STATUS_SUBMITTED);
    expect(res.application?.adopterId).toBe('usr-1');
    expect(res.timeline).toEqual([]);
  });

  it('denies a different adopter', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: submittedRows() });
    await expect(
      getApplication(deps, makePrincipal({ userId: 'usr-2' }), {
        applicationId: 'app-1',
        includeTimeline: false,
      })
    ).rejects.toBeInstanceOf(HandlerError);
  });

  it('lets rescue staff of the application’s rescue read it', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: submittedRows() });
    const res = await getApplication(
      deps,
      makePrincipal({ userId: 'staff-1', roles: ['rescue_staff'], rescueId: 'rsc-1' }),
      { applicationId: 'app-1', includeTimeline: false }
    );
    expect(res.application?.status).toBe(S.APPLICATION_STATUS_SUBMITTED);
  });

  // ADS-1261: a draft application is private to the owning adopter until it is
  // submitted — rescue staff are denied until it leaves draft.
  it('lets the owning adopter read their own draft', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [storeRow(1, draftCreated)] });
    const res = await getApplication(deps, makePrincipal(), {
      applicationId: 'app-1',
      includeTimeline: false,
    });
    expect(res.application?.status).toBe(S.APPLICATION_STATUS_DRAFT);
    expect(res.application?.adopterId).toBe('usr-1');
  });

  it('denies rescue staff reading a draft application', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [storeRow(1, draftCreated)] });
    await expect(
      getApplication(
        deps,
        makePrincipal({ userId: 'staff-1', roles: ['rescue_staff'], rescueId: 'rsc-1' }),
        { applicationId: 'app-1', includeTimeline: false }
      )
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('includes the timeline when requested', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: submittedRows() }).mockResolvedValueOnce({ rows: [] });
    const res = await getApplication(deps, makePrincipal(), {
      applicationId: 'app-1',
      includeTimeline: true,
    });
    expect(res.timeline).toHaveLength(2);
    expect(res.timeline[1]).toMatchObject({ toStatus: S.APPLICATION_STATUS_SUBMITTED });
  });
});

describe('listApplications', () => {
  it('throws PERMISSION_DENIED without applications.read', async () => {
    const { deps } = makeDeps();
    await expect(
      listApplications(deps, makePrincipal({ permissions: [] }), {
        limit: 20,
        statusFilter: S.APPLICATION_STATUS_UNSPECIFIED,
      })
    ).rejects.toBeInstanceOf(HandlerError);
  });

  it('scopes an adopter to their own user id and folds each aggregate', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({
      rows: [{ application_id: 'app-1', created_at: new Date('2026-06-02T12:00:00.000Z') }],
    });
    query.mockResolvedValue({ rows: aggregateRows() });

    const res = await listApplications(deps, makePrincipal({ userId: 'usr-1' }), {
      limit: 20,
      statusFilter: S.APPLICATION_STATUS_UNSPECIFIED,
    });

    expect(res.applications).toHaveLength(1);
    expect(res.applications[0].status).toBe(S.APPLICATION_STATUS_SUBMITTED);
    // The index query is parameterised with the principal's own user id.
    const indexParams = query.mock.calls[0][1] as unknown[];
    expect(indexParams).toContain('usr-1');
    expect(res.nextCursor).toBeUndefined();
  });

  it('pins rescue staff to their own rescue', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [] });
    await listApplications(
      deps,
      makePrincipal({ userId: 'staff-1', roles: ['rescue_staff'], rescueId: 'rsc-9' }),
      { limit: 20, statusFilter: S.APPLICATION_STATUS_UNSPECIFIED }
    );
    const indexParams = query.mock.calls[0][1] as unknown[];
    expect(indexParams).toContain('rsc-9');
  });

  it('lets an admin holding applications.read:any list every rescue, narrowed by filter', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValue({ rows: [] });
    const admin = makePrincipal({
      userId: 'adm-1',
      roles: ['admin'],
      permissions: ['applications.read', 'applications.read:any'],
    });

    await listApplications(deps, admin, {
      limit: 20,
      statusFilter: S.APPLICATION_STATUS_UNSPECIFIED,
    });
    await listApplications(deps, admin, {
      limit: 20,
      statusFilter: S.APPLICATION_STATUS_UNSPECIFIED,
      rescueIdFilter: 'rsc-2',
    });

    expect(query.mock.calls[0][1]).toEqual([21]);
    expect(query.mock.calls[1][1]).toEqual(['rsc-2', 21]);
  });

  it('keeps an admin without applications.read:any scoped to their own applications', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [] });
    await listApplications(deps, makePrincipal({ userId: 'adm-1', roles: ['admin'] }), {
      limit: 20,
      statusFilter: S.APPLICATION_STATUS_UNSPECIFIED,
      rescueIdFilter: 'rsc-2',
    });
    expect(query.mock.calls[0][1]).toEqual(['adm-1', 21]);
  });

  it("narrows rescue staff to one pet's applications without leaving their rescue", async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ total: '0' }] });
    await listApplications(
      deps,
      makePrincipal({ userId: 'staff-1', roles: ['rescue_staff'], rescueId: 'rsc-9' }),
      { limit: 20, page: 1, statusFilter: S.APPLICATION_STATUS_UNSPECIFIED, petIdFilter: 'pet-7' }
    );
    const [pageSql, pageParams] = query.mock.calls[0] as [string, unknown[]];
    const [countSql, countParams] = query.mock.calls[1] as [string, unknown[]];
    expect(pageSql).toMatch(/pet_id = \$\d+/);
    expect(pageParams).toEqual(expect.arrayContaining(['rsc-9', 'pet-7']));
    expect(countSql).toMatch(/pet_id = \$\d+/);
    expect(countParams).toEqual(expect.arrayContaining(['rsc-9', 'pet-7']));
  });

  describe('staff search and filters', () => {
    const staff = () =>
      makePrincipal({ userId: 'staff-1', roles: ['rescue_staff'], rescueId: 'rsc-9' });
    const listWith = async (filters: Record<string, string>) => {
      const { deps, query } = makeDeps();
      query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ total: '0' }] });
      await listApplications(deps, staff(), {
        limit: 20,
        page: 1,
        statusFilter: S.APPLICATION_STATUS_UNSPECIFIED,
        ...filters,
      });
      const [pageSql, pageParams] = query.mock.calls[0] as [string, unknown[]];
      const [countSql, countParams] = query.mock.calls[1] as [string, unknown[]];
      return { pageSql, pageParams, countSql, countParams };
    };

    it("searches the applicant's name and email as a literal substring", async () => {
      const { pageSql, pageParams, countSql } = await listWith({ search: 'jane_%' });
      expect(pageSql).toMatch(/applicant_name ILIKE \$\d+ OR applicant_email ILIKE \$\d+/);
      expect(countSql).toMatch(/applicant_name ILIKE/);
      expect(pageParams).toContain('%jane\\_\\%%');
      expect(pageParams).toContain('rsc-9');
    });

    it('filters by pet type case-insensitively and breed as a substring', async () => {
      const { pageSql, pageParams } = await listWith({
        petTypeFilter: 'Dog',
        petBreedFilter: 'retriever',
      });
      expect(pageSql).toMatch(/pet_type = \$\d+/);
      expect(pageSql).toMatch(/pet_breed ILIKE \$\d+/);
      expect(pageParams).toEqual(expect.arrayContaining(['dog', '%retriever%']));
    });

    it('filters by priority and submitted date range', async () => {
      const { pageSql, pageParams } = await listWith({
        priorityFilter: 'high',
        submittedFrom: '2026-01-01T00:00:00.000Z',
        submittedTo: '2026-02-01T00:00:00.000Z',
      });
      expect(pageSql).toMatch(/priority = \$\d+/);
      expect(pageSql).toMatch(/submitted_at >= \$\d+/);
      expect(pageSql).toMatch(/submitted_at <= \$\d+/);
      expect(pageParams).toEqual(
        expect.arrayContaining(['high', '2026-01-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z'])
      );
    });

    it('rejects an unknown priority and an unparseable date', async () => {
      const { deps } = makeDeps();
      const base = { limit: 20, page: 1, statusFilter: S.APPLICATION_STATUS_UNSPECIFIED };
      await expect(
        listApplications(deps, staff(), { ...base, priorityFilter: 'medium' })
      ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
      await expect(
        listApplications(deps, staff(), { ...base, submittedFrom: 'last tuesday' })
      ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    });
  });

  it('applies a status filter as the DB enum string', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [] });
    await listApplications(deps, makePrincipal(), {
      limit: 20,
      statusFilter: S.APPLICATION_STATUS_APPROVED,
    });
    const indexParams = query.mock.calls[0][1] as unknown[];
    expect(indexParams).toContain('approved');
  });

  it('decodes a supplied cursor into a correctly-parameterised keyset predicate', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: [] });

    const cursor = Buffer.from(
      JSON.stringify({ createdAt: '2026-06-02T12:00:00.000Z', applicationId: 'app-1' }),
      'utf8'
    ).toString('base64url');

    await listApplications(deps, makePrincipal({ userId: 'usr-1' }), {
      limit: 20,
      statusFilter: S.APPLICATION_STATUS_UNSPECIFIED,
      cursor,
    });

    const sql = query.mock.calls[0][0] as string;
    const params = query.mock.calls[0][1] as unknown[];
    // user_id = $1, then the keyset predicate references $2 (created_at)
    // twice and $3 (application_id) once, LIMIT is the final placeholder.
    expect(sql).toContain('(created_at < $2 OR (created_at = $2 AND application_id < $3))');
    // $1 user id, $2 cursor created_at, $3 cursor application_id, $4 limit+1.
    expect(params).toEqual(['usr-1', '2026-06-02T12:00:00.000Z', 'app-1', 21]);
  });

  it('rejects a malformed cursor with INVALID_ARGUMENT', async () => {
    const { deps } = makeDeps();
    await expect(
      listApplications(deps, makePrincipal(), {
        limit: 20,
        statusFilter: S.APPLICATION_STATUS_UNSPECIFIED,
        cursor: 'not-a-valid-cursor!!!',
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('emits a next_cursor when more rows exist', async () => {
    const { deps, query } = makeDeps();
    // limit 1 → fetch 2; two index rows means hasMore.
    query.mockResolvedValueOnce({
      rows: [
        { application_id: 'app-1', created_at: new Date('2026-06-02T12:00:00.000Z') },
        { application_id: 'app-0', created_at: new Date('2026-06-01T12:00:00.000Z') },
      ],
    });
    query.mockResolvedValue({ rows: aggregateRows() });

    const res = await listApplications(deps, makePrincipal(), {
      limit: 1,
      statusFilter: S.APPLICATION_STATUS_UNSPECIFIED,
    });

    expect(res.applications).toHaveLength(1);
    expect(res.nextCursor).toBeDefined();
  });

  it('offset mode returns a page plus a real total via COUNT(*) when page is set', async () => {
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({
        rows: [{ application_id: 'app-1', created_at: new Date('2026-06-02T12:00:00.000Z') }],
      }) // the OFFSET page of index rows
      .mockResolvedValueOnce({ rows: [{ total: '42' }] }) // the COUNT(*)
      .mockResolvedValue({ rows: aggregateRows() }); // per-aggregate fold

    // page not in the pre-regen ListApplicationsRequest type yet — cast as
    // the existing tests cast the untyped shapes they build.
    const res = await listApplications(deps, makePrincipal({ userId: 'usr-1' }), {
      page: 2,
      limit: 20,
      statusFilter: S.APPLICATION_STATUS_UNSPECIFIED,
    } as never);

    expect(res.applications).toHaveLength(1);
    expect(res.applications[0].status).toBe(S.APPLICATION_STATUS_SUBMITTED);
    // Real total from the COUNT, and no keyset cursor in offset mode.
    expect(res.total).toBe(42);
    expect(res.nextCursor).toBeUndefined();

    // The page query uses OFFSET; a separate COUNT(*) produces the total.
    const pageSql = query.mock.calls[0][0] as string;
    expect(pageSql).toContain('OFFSET');
    expect(pageSql).not.toContain('application_id <'); // no cursor predicate
    const countSql = query.mock.calls[1][0] as string;
    expect(countSql).toContain('COUNT(*)');
    // Scope ($1 = own user id), then LIMIT + OFFSET = (page-1)*limit = 20.
    expect(query.mock.calls[0][1]).toEqual(['usr-1', 20, 20]);
    expect(query.mock.calls[1][1]).toEqual(['usr-1']);
  });

  // ADS-1165 — the gateway maps drafts to null and drops them from `data`,
  // so a COUNT that still includes drafts yields a total larger than the
  // rows returned, breaking totalPages / hasNext. Both the page query and
  // the COUNT must exclude drafts so total tracks what the caller receives.
  it('excludes drafts from the page query and the COUNT (ADS-1165)', async () => {
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({
        rows: [{ application_id: 'app-1', created_at: new Date('2026-06-02T12:00:00.000Z') }],
      }) // OFFSET page of index rows (drafts already excluded by the query)
      .mockResolvedValueOnce({ rows: [{ total: '1' }] }) // COUNT(*) over non-drafts
      .mockResolvedValue({ rows: aggregateRows() });

    const res = await listApplications(deps, makePrincipal({ userId: 'usr-1' }), {
      page: 1,
      limit: 20,
      statusFilter: S.APPLICATION_STATUS_UNSPECIFIED,
    } as never);

    const pageSql = query.mock.calls[0][0] as string;
    const countSql = query.mock.calls[1][0] as string;
    expect(pageSql).toContain("status <> 'draft'");
    expect(countSql).toContain("status <> 'draft'");
    expect(res.total).toBe(1);
  });

  it('offset mode scopes the COUNT to the caller, never widening visibility', async () => {
    const { deps, query } = makeDeps();
    query
      .mockResolvedValueOnce({ rows: [] }) // empty page
      .mockResolvedValueOnce({ rows: [{ total: '0' }] }); // COUNT(*)

    const res = await listApplications(
      deps,
      makePrincipal({ userId: 'staff-1', roles: ['rescue_staff'], rescueId: 'rsc-9' }),
      { page: 1, limit: 20, statusFilter: S.APPLICATION_STATUS_UNSPECIFIED } as never
    );

    expect(res.applications).toEqual([]);
    expect(res.total).toBe(0);
    // The COUNT is pinned to the staff member's own rescue.
    expect(query.mock.calls[1][1]).toContain('rsc-9');
  });
});

// #1932: a home check's notes and outcome are the rescue's own assessment.
describe('home-visit detail on an application', () => {
  const at = '2026-06-03T12:00:00.000Z';
  const events: ApplicationEvent[] = [
    draftCreated,
    draftSubmitted,
    { type: 'reviewStarted', applicationId: 'app-1', actorUserId: 's', note: 'staff: review', at },
    {
      type: 'homeVisitScheduled',
      applicationId: 'app-1',
      actorUserId: 's',
      scheduledAt: at,
      note: 'staff: schedule',
      at,
    },
    {
      type: 'homeVisitCompleted',
      applicationId: 'app-1',
      actorUserId: 's',
      outcome: 'failed',
      notes: 'staff: outcome',
      at,
    },
    { type: 'rejected', applicationId: 'app-1', actorUserId: 's', reason: 'no garden', at },
  ];
  // The adopter starts and submits it; staff 's' does the rest.
  const rows = events.map((event, i) => storeRow(i + 1, event, i < 2 ? 'usr-1' : 's'));
  const adopter = makePrincipal();
  const staff = makePrincipal({ userId: 's', roles: ['rescue_staff'], rescueId: 'rsc-1' });
  const platform = makePrincipal({
    userId: 'admin-1',
    roles: ['admin'],
    permissions: ['applications.read', 'applications.read:any'],
  });

  const read = async (principal: typeof adopter) => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows }).mockResolvedValueOnce({ rows: [] });
    return getApplication(deps, principal, { applicationId: 'app-1', includeTimeline: true });
  };
  const list = async (principal: typeof adopter, paging: { page?: number }) => {
    const { deps, query } = makeDeps();
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('COUNT(*)')) {
        return { rows: [{ total: '1' }] };
      }
      return sql.includes('FROM applications')
        ? { rows: [{ application_id: 'app-1', created_at: new Date(at) }] }
        : { rows };
    });
    const res = await listApplications(deps, principal, {
      limit: 20,
      statusFilter: S.APPLICATION_STATUS_UNSPECIFIED,
      ...paging,
    });
    return res.applications[0];
  };

  it('is left out of what the adopter reads, who still sees the decision and its reason', async () => {
    const res = await read(adopter);

    expect(res.application).not.toHaveProperty('homeVisitNotes');
    expect(res.application).not.toHaveProperty('homeVisitOutcome');
    expect(res.application?.homeVisitCompletedAt).toBe(at);
    expect(res.application?.rejectionReason).toBe('no garden');
    expect(res.timeline).toHaveLength(6);
    expect(res.timeline.flatMap(e => e.note ?? [])).toEqual(['no garden']);
    // Their own steps carry their id. Who acted for the rescue is not theirs to see.
    expect([...new Set(res.timeline.map(e => e.actorUserId))].sort()).toEqual(['', 'usr-1']);
  });

  it('is there for the rescue', async () => {
    const res = await read(staff);

    expect(res.application?.homeVisitNotes).toBe('staff: outcome');
    expect(res.application?.homeVisitOutcome).toBeDefined();
    expect(res.timeline.at(-1)?.actorUserId).toBe('s');
    expect(res.timeline.flatMap(e => e.note ?? [])).toEqual([
      'staff: review',
      'staff: schedule',
      'staff: outcome',
      'no garden',
    ]);
  });

  it.each([{ page: 1 }, {}])('follows the same rule in a list (%o)', async paging => {
    expect(await list(adopter, paging)).not.toHaveProperty('homeVisitNotes');
    expect(await list(adopter, paging)).not.toHaveProperty('homeVisitOutcome');
    expect((await list(staff, paging)).homeVisitNotes).toBe('staff: outcome');
    expect((await list(platform, paging)).homeVisitNotes).toBe('staff: outcome');
  });

  it('tells the adopter a decision was made without saying which member of staff made it', async () => {
    const res = await read(adopter);

    expect(res.application?.decidedAt).toBe(at);
    expect(res.application).not.toHaveProperty('decidedBy');
    expect(await list(adopter, {})).not.toHaveProperty('decidedBy');
    expect((await read(staff)).application?.decidedBy).toBe('s');
    expect((await list(platform, {})).decidedBy).toBe('s');
  });

  it('keeps the adopter as the one who decided when they withdrew', async () => {
    const { deps, query } = makeDeps();
    const withdrawn = [
      ...rows.slice(0, 2),
      storeRow(
        3,
        { type: 'withdrawn', applicationId: 'app-1', actorUserId: 'usr-1', reason: 'moving', at },
        'usr-1'
      ),
    ];
    query.mockResolvedValueOnce({ rows: withdrawn });

    const res = await getApplication(deps, adopter, {
      applicationId: 'app-1',
      includeTimeline: false,
    });

    expect(res.application?.decidedBy).toBe('usr-1');
  });
});

describe('getApplication timeline with visits', () => {
  const K = ApplicationsV1.TimelineEntryKind;

  it('merges visit entries with status entries, oldest first, when the timeline is asked for', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: submittedRows() });
    query.mockResolvedValueOnce({
      rows: [
        {
          entry_id: 'tr-1',
          visit_id: 'visit-1',
          visit_type: 'meet_and_greet',
          kind: 'booked',
          occurred_at: new Date('2026-06-01T18:00:00.000Z'),
          actor_user_id: 'usr-1',
          scheduled_at: new Date('2026-06-09T10:00:00.000Z'),
          outcome: null,
        },
      ],
    });

    const res = await getApplication(deps, makePrincipal(), {
      applicationId: 'app-1',
      includeTimeline: true,
    });

    expect(res.timeline.map(e => e.entryId)).toEqual(['evt-1', 'tr-1', 'evt-2']);
    expect(res.timeline[1]).toMatchObject({
      kind: K.TIMELINE_ENTRY_KIND_VISIT_BOOKED,
      toStatus: S.APPLICATION_STATUS_UNSPECIFIED,
      visitType: 'meet_and_greet',
    });
    expect(res.timeline[0].kind ?? K.TIMELINE_ENTRY_KIND_UNSPECIFIED).toBe(
      K.TIMELINE_ENTRY_KIND_UNSPECIFIED
    );
  });

  it('does not read visits when the timeline is not asked for', async () => {
    const { deps, query } = makeDeps();
    query.mockResolvedValueOnce({ rows: submittedRows() });

    await getApplication(deps, makePrincipal(), { applicationId: 'app-1', includeTimeline: false });

    expect(query).toHaveBeenCalledTimes(1);
  });
});
