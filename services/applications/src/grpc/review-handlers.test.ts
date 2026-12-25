import { describe, expect, it, vi } from 'vitest';

import { ApplicationsV1 } from '@adopt-dont-shop/proto';

import { HandlerError, type HandlerDeps } from './adapter.js';
import type { RescueClient } from './rescue-client.js';
import {
  approve,
  completeHomeVisit,
  markAdopted,
  reject,
  scheduleHomeVisit as scheduleHomeVisitHandler,
  startReview,
  withdraw,
} from './review-handlers.js';

const listStaffMembers = vi.fn();
// Only listStaffMembers is ever called, so the rest of the gRPC client surface is cast away.
const rescueClient = { listStaffMembers } as unknown as RescueClient;
const scheduleHomeVisit = (
  deps: HandlerDeps,
  principal: Parameters<typeof scheduleHomeVisitHandler>[1],
  req: Parameters<typeof scheduleHomeVisitHandler>[2]
) => scheduleHomeVisitHandler(deps, principal, req, rescueClient);

function makePrincipal(
  overrides: Partial<{ userId: string; permissions: string[]; roles: string[] }> = {}
) {
  return {
    userId: overrides.userId ?? 'staff-1',
    roles: overrides.roles ?? ['rescue_staff'],
    permissions: overrides.permissions ?? [
      'applications.review',
      'applications.approve',
      'applications.reject',
      'applications.update',
    ],
    rescueId: 'rsc-1',
  } as unknown as Parameters<typeof startReview>[1];
}

function makeDeps(eventRows: Array<unknown>): {
  deps: HandlerDeps;
  query: ReturnType<typeof vi.fn>;
} {
  const query = vi.fn();
  query.mockResolvedValueOnce({ rows: eventRows });
  query.mockResolvedValue({ rows: [] });
  const pool = { query } as unknown as HandlerDeps['pool'];
  return { deps: { pool, nats: {} } as unknown as HandlerDeps, query };
}

vi.mock('@adopt-dont-shop/events', async () => {
  const actual =
    await vi.importActual<typeof import('@adopt-dont-shop/events')>('@adopt-dont-shop/events');
  return {
    ...actual,
    withTransaction: async (
      deps: { pool: { query: ReturnType<typeof vi.fn> } },
      fn: (scope: {
        client: { query: ReturnType<typeof vi.fn> };
        publish: ReturnType<typeof vi.fn>;
      }) => Promise<unknown>
    ) => {
      const publish = vi.fn();
      const client = { query: deps.pool.query };
      const result = await fn({ client, publish });
      (deps as { _publish?: ReturnType<typeof vi.fn> })._publish = publish;
      return result;
    },
  };
});

function ev(type: string, version: number, extra: Record<string, unknown> = {}) {
  return {
    event_type: type,
    version,
    event_data: {
      type,
      applicationId: 'app-1',
      at: `2026-06-0${version}T12:00:00.000Z`,
      ...extra,
    },
  };
}

// A submitted application: draftCreated (v1) + draftSubmitted (v2).
function submittedStream() {
  return [
    ev('draftCreated', 1, {
      adopterId: 'usr-1',
      petId: 'pet-1',
      rescueId: 'rsc-1',
    }),
    ev('draftSubmitted', 2),
  ];
}

// A stream advanced to under_review.
function underReviewStream() {
  return [...submittedStream(), ev('reviewStarted', 3, { actorUserId: 'staff-1', note: null })];
}

function publishOf(deps: HandlerDeps): ReturnType<typeof vi.fn> {
  return (deps as { _publish?: ReturnType<typeof vi.fn> })._publish!;
}

// The projectReadModel UPSERT is the last query call in a runCommand
// flow. Its actioned_at param (ADS-1025) is what the query.mock.calls
// give us to check without a real DB — see event-store.ts.
function actionedAtParam(query: ReturnType<typeof vi.fn>): unknown {
  const insertCall = query.mock.calls.find(([sql]) =>
    (sql as string).includes('INSERT INTO applications')
  );
  return insertCall?.[1]?.[7];
}

describe('startReview', () => {
  it('throws PERMISSION_DENIED without applications.review', async () => {
    const { deps } = makeDeps(submittedStream());
    await expect(
      startReview(deps, makePrincipal({ permissions: [] }), { applicationId: 'app-1' })
    ).rejects.toBeInstanceOf(HandlerError);
  });

  it('throws INVALID_ARGUMENT on missing application_id', async () => {
    const { deps } = makeDeps([]);
    await expect(startReview(deps, makePrincipal(), { applicationId: '' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('transitions submitted → under_review + publishes reviewStarted', async () => {
    const { deps } = makeDeps(submittedStream());
    const res = await startReview(deps, makePrincipal(), { applicationId: 'app-1', note: 'go' });
    expect(res.application?.status).toBe(
      ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_UNDER_REVIEW
    );
    expect(publishOf(deps).mock.calls[0][0]).toMatchObject({ type: 'applications.reviewStarted' });
  });
});

describe('scheduleHomeVisit', () => {
  it('throws INVALID_ARGUMENT on missing scheduled_at', async () => {
    const { deps } = makeDeps(underReviewStream());
    await expect(
      scheduleHomeVisit(deps, makePrincipal(), { applicationId: 'app-1', scheduledAt: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('transitions under_review → home_visit_scheduled', async () => {
    const { deps } = makeDeps(underReviewStream());
    const res = await scheduleHomeVisit(deps, makePrincipal(), {
      applicationId: 'app-1',
      scheduledAt: '2026-06-10T14:00:00.000Z',
    });
    expect(res.application?.status).toBe(
      ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_HOME_VISIT_SCHEDULED
    );
    expect(publishOf(deps).mock.calls[0][0]).toMatchObject({
      type: 'applications.homeVisitScheduled',
    });
  });

  it('does not ask for the rescue staff when the caller may not schedule for that rescue', async () => {
    const { deps } = makeDeps([
      ev('draftCreated', 1, { adopterId: 'usr-1', petId: 'pet-1', rescueId: 'rsc-other' }),
      ev('draftSubmitted', 2),
    ]);
    await expect(
      scheduleHomeVisit(deps, makePrincipal(), {
        applicationId: 'app-1',
        scheduledAt: '2026-07-01T10:00:00.000Z',
        assignedStaff: 'usr-checker',
      })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(listStaffMembers).not.toHaveBeenCalled();
  });

  // ADS-1152: scheduleHomeVisit seeds the granular home_visits row that
  // UpdateHomeVisit later drives.
  it('inserts a home_visits row + opening transition when none is active', async () => {
    const { deps, query } = makeDeps(underReviewStream());
    await scheduleHomeVisit(deps, makePrincipal({ userId: 'staff-1' }), {
      applicationId: 'app-1',
      scheduledAt: '2026-06-10T14:00:00.000Z',
      note: 'bring a leash',
    });

    const insertVisit = query.mock.calls.find(([sql]) =>
      (sql as string).includes('INSERT INTO home_visits')
    );
    expect(insertVisit?.[1]).toEqual([
      '2026-06-10T14:00:00.000Z',
      expect.any(String),
      'app-1',
      'bring a leash',
      'staff-1',
    ]);
    const insertTransition = query.mock.calls.find(([sql]) =>
      (sql as string).includes('INSERT INTO home_visit_status_transitions')
    );
    expect(insertTransition).toBeDefined();
  });

  it('updates the existing active home_visits row instead of inserting a new one', async () => {
    const { deps, query } = makeDeps(underReviewStream());
    query.mockImplementation((sql: string) => {
      if (sql.includes('SELECT visit_id FROM home_visits')) {
        return Promise.resolve({ rows: [{ visit_id: 'visit-9' }] });
      }
      return Promise.resolve({ rows: [] });
    });

    await scheduleHomeVisit(deps, makePrincipal({ userId: 'staff-1' }), {
      applicationId: 'app-1',
      scheduledAt: '2026-06-11T09:30:00.000Z',
    });

    const update = query.mock.calls.find(([sql]) => (sql as string).includes('UPDATE home_visits'));
    expect(update?.[1]).toEqual([
      '2026-06-11T09:30:00.000Z',
      null,
      'staff-1',
      'visit-9',
      expect.any(String),
    ]);
    const insertVisit = query.mock.calls.find(([sql]) =>
      (sql as string).includes('INSERT INTO home_visits')
    );
    expect(insertVisit).toBeUndefined();
  });

  it.each([
    ['an offset with milliseconds', '2026-06-10T14:00:00.000+01:00', '2026-06-10T13:00:00.000Z'],
    ['an offset without milliseconds', '2026-06-10T14:00:00+01:00', '2026-06-10T13:00:00.000Z'],
    ['a negative offset', '2026-06-10T22:00:00-05:00', '2026-06-11T03:00:00.000Z'],
    ['no offset, read as UTC', '2026-06-10T14:00', '2026-06-10T14:00:00.000Z'],
    ['a bare date, read as midnight UTC', '2026-06-10', '2026-06-10T00:00:00.000Z'],
  ])('records the same UTC instant everywhere for %s', async (_label, scheduledAt, instant) => {
    const { deps, query } = makeDeps(underReviewStream());
    const res = await scheduleHomeVisit(deps, makePrincipal(), {
      applicationId: 'app-1',
      scheduledAt,
    });

    expect(res.application?.homeVisitScheduledAt).toBe(instant);
    expect(publishOf(deps).mock.calls[0][0]).toMatchObject({ payload: { scheduledAt: instant } });
    const insertVisit = query.mock.calls.find(([sql]) =>
      (sql as string).includes('INSERT INTO home_visits')
    );
    expect(insertVisit?.[1]?.[0]).toBe(instant);
  });

  it.each([
    ['free text', 'next Tuesday'],
    ['a non-ISO date', '10 June 2026'],
    ['an impossible time', '2026-06-10T25:00:00Z'],
    ['an impossible month', '2026-13-10T14:00:00Z'],
  ])('rejects %s with INVALID_ARGUMENT before writing anything', async (_label, scheduledAt) => {
    const { deps, query } = makeDeps(underReviewStream());
    await expect(
      scheduleHomeVisit(deps, makePrincipal(), { applicationId: 'app-1', scheduledAt })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(query).not.toHaveBeenCalled();
  });
});

describe('completeHomeVisit', () => {
  it('throws INVALID_ARGUMENT on UNSPECIFIED outcome', async () => {
    const { deps } = makeDeps([
      ...underReviewStream(),
      ev('homeVisitScheduled', 4, {
        scheduledAt: '2026-06-10T14:00:00.000Z',
        actorUserId: 'staff-1',
        note: null,
      }),
    ]);
    await expect(
      completeHomeVisit(deps, makePrincipal(), {
        applicationId: 'app-1',
        outcome: ApplicationsV1.HomeVisitOutcome.HOME_VISIT_OUTCOME_UNSPECIFIED,
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('transitions home_visit_scheduled → home_visit_completed with outcome', async () => {
    const { deps } = makeDeps([
      ...underReviewStream(),
      ev('homeVisitScheduled', 4, {
        scheduledAt: '2026-06-10T14:00:00.000Z',
        actorUserId: 'staff-1',
        note: null,
      }),
    ]);
    const res = await completeHomeVisit(deps, makePrincipal(), {
      applicationId: 'app-1',
      outcome: ApplicationsV1.HomeVisitOutcome.HOME_VISIT_OUTCOME_PASSED,
      notes: 'great fit',
    });
    expect(res.application?.status).toBe(
      ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_HOME_VISIT_COMPLETED
    );
    expect(res.application?.homeVisitOutcome).toBe(
      ApplicationsV1.HomeVisitOutcome.HOME_VISIT_OUTCOME_PASSED
    );
  });
});

// A stream advanced to home_visit_completed (passed) — ready for a
// decision.
function decidableStream() {
  return [
    ...underReviewStream(),
    ev('homeVisitScheduled', 4, {
      scheduledAt: '2026-06-10T14:00:00.000Z',
      actorUserId: 'staff-1',
      note: null,
    }),
    ev('homeVisitCompleted', 5, { outcome: 'passed', actorUserId: 'staff-1', notes: null }),
  ];
}

describe('approve', () => {
  it('throws PERMISSION_DENIED without applications.approve', async () => {
    const { deps } = makeDeps(decidableStream());
    await expect(
      approve(deps, makePrincipal({ permissions: ['applications.review'] }), {
        applicationId: 'app-1',
      })
    ).rejects.toBeInstanceOf(HandlerError);
  });

  it('transitions home_visit_completed → approved + publishes approved', async () => {
    const { deps } = makeDeps(decidableStream());
    const res = await approve(deps, makePrincipal(), { applicationId: 'app-1', notes: 'ok' });
    expect(res.application?.status).toBe(
      ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_APPROVED
    );
    expect(publishOf(deps).mock.calls[0][0]).toMatchObject({ type: 'applications.approved' });
  });

  describe('adoption agreement (#1957)', () => {
    const approveWithAgreementReady = async (ready: boolean) => {
      const { deps, query } = makeDeps(decidableStream());
      query.mockImplementation(async (sql: string) =>
        sql.includes('rescue_agreement_settings') ? { rows: [{ ready }] } : { rows: [] }
      );
      query.mockResolvedValueOnce({ rows: decidableStream() });
      await approve(deps, makePrincipal(), { applicationId: 'app-1' });
      return publishOf(deps)
        .mock.calls.map(([evt]) => evt as { type: string; payload: Record<string, unknown> })
        .filter(evt => evt.type !== 'applications.actionTaken');
    };

    it('also publishes agreementReady, ids only, when the rescue requires an agreement', async () => {
      const events = await approveWithAgreementReady(true);
      expect(events.map(e => e.type).sort()).toEqual([
        'applications.agreementReady',
        'applications.approved',
      ]);
      const ready = events.find(e => e.type === 'applications.agreementReady');
      expect(ready).toMatchObject({
        id: 'applications.agreementReady.app-1',
        payload: {
          applicationId: 'app-1',
          rescueId: expect.any(String),
          adopterId: expect.any(String),
        },
      });
      expect(Object.keys(ready?.payload ?? {}).sort()).toEqual([
        'adopterId',
        'applicationId',
        'petId',
        'rescueId',
      ]);
    });

    it('publishes only approved when agreements are off or have no template', async () => {
      const events = await approveWithAgreementReady(false);
      expect(events.map(e => e.type)).toEqual(['applications.approved']);
    });
  });

  // ADS-1025 — the attribution query filters on actioned_at, stamped by
  // projectReadModel when the fold reaches approved/adopted.
  it('stamps actioned_at with the approved event’s own timestamp', async () => {
    const { deps, query } = makeDeps(decidableStream());
    const res = await approve(deps, makePrincipal(), { applicationId: 'app-1', notes: 'ok' });
    expect(res.application?.decidedAt).toBeTruthy();
    expect(actionedAtParam(query)).toBe(res.application?.decidedAt);
  });
});

describe('reject', () => {
  it('throws INVALID_ARGUMENT on missing reason', async () => {
    const { deps } = makeDeps(decidableStream());
    await expect(
      reject(deps, makePrincipal(), { applicationId: 'app-1', reason: '' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('transitions to rejected with a reason + publishes rejected', async () => {
    const { deps } = makeDeps(decidableStream());
    const res = await reject(deps, makePrincipal(), {
      applicationId: 'app-1',
      reason: 'home unsuitable',
    });
    expect(res.application?.status).toBe(
      ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_REJECTED
    );
    expect(res.application?.rejectionReason).toBe('home unsuitable');
    expect(publishOf(deps).mock.calls[0][0]).toMatchObject({ type: 'applications.rejected' });
  });

  // ADS-1025 — rejected never qualifies for CountAdoptedAdopters, so
  // actioned_at must stay unset even though the application was decided.
  it('leaves actioned_at unset on a rejected application', async () => {
    const { deps, query } = makeDeps(decidableStream());
    await reject(deps, makePrincipal(), { applicationId: 'app-1', reason: 'home unsuitable' });
    expect(actionedAtParam(query)).toBeNull();
  });
});

describe('withdraw', () => {
  it('transitions to withdrawn + publishes withdrawn', async () => {
    const { deps } = makeDeps(submittedStream());
    const res = await withdraw(deps, makePrincipal(), {
      applicationId: 'app-1',
      reason: 'found another pet',
    });
    expect(res.application?.status).toBe(
      ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_WITHDRAWN
    );
    expect(publishOf(deps).mock.calls[0][0]).toMatchObject({ type: 'applications.withdrawn' });
  });

  // #1932: the notes and outcome of a home check are staff only.
  it('answers the adopter without the home check detail, and the rescue with it', async () => {
    const stream = [
      ...submittedStream(),
      ev('homeVisitCompleted', 3, { actorUserId: 's', outcome: 'failed', notes: 'staff only' }),
    ];
    const permissions = ['applications.read', 'applications.update'];
    // No rescueId: an adopter belongs to no rescue.
    const owner = { ...makePrincipal({ userId: 'usr-1', roles: ['adopter'], permissions }) };
    delete owner.rescueId;

    const own = await withdraw(makeDeps(stream).deps, owner, { applicationId: 'app-1' });
    expect(own.application?.homeVisitNotes).toBeUndefined();
    expect(own.application?.homeVisitOutcome).toBeUndefined();

    const staff = makePrincipal({ permissions });
    const theirs = await withdraw(makeDeps(stream).deps, staff, { applicationId: 'app-1' });
    expect(theirs.application?.homeVisitNotes).toBe('staff only');
  });
});

// The application stream is owned by rescue rsc-1 / adopter usr-1. A
// principal that holds the permission but belongs to a DIFFERENT rescue
// must not be able to drive another rescue's application lifecycle.
describe('cross-rescue authorization', () => {
  it('denies startReview from a staffer of another rescue', async () => {
    const foreign = {
      userId: 'staff-9',
      roles: ['rescue_staff'],
      permissions: [
        'applications.review',
        'applications.approve',
        'applications.reject',
        'applications.update',
      ],
      rescueId: 'rsc-2',
    } as unknown as Parameters<typeof startReview>[1];
    const { deps } = makeDeps(submittedStream());
    await expect(startReview(deps, foreign, { applicationId: 'app-1' })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('denies approve / reject / markAdopted from a foreign rescue', async () => {
    const foreign = {
      userId: 'staff-9',
      roles: ['rescue_staff'],
      permissions: [
        'applications.review',
        'applications.approve',
        'applications.reject',
        'applications.update',
      ],
      rescueId: 'rsc-2',
    } as unknown as Parameters<typeof approve>[1];

    const a = makeDeps(decidableStream());
    await expect(approve(a.deps, foreign, { applicationId: 'app-1' })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });

    const r = makeDeps(decidableStream());
    await expect(
      reject(r.deps, foreign, { applicationId: 'app-1', reason: 'no' })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });

    const m = makeDeps([
      ...decidableStream(),
      ev('approved', 6, { actorUserId: 'staff-1', notes: null }),
    ]);
    await expect(markAdopted(m.deps, foreign, { applicationId: 'app-1' })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  it('lets the owning adopter withdraw but denies an unrelated user', async () => {
    const owner = {
      userId: 'usr-1',
      roles: ['adopter'],
      permissions: ['applications.update'],
    } as unknown as Parameters<typeof withdraw>[1];
    const ok = makeDeps(submittedStream());
    await expect(withdraw(ok.deps, owner, { applicationId: 'app-1' })).resolves.toBeDefined();

    const stranger = {
      userId: 'usr-2',
      roles: ['adopter'],
      permissions: ['applications.update'],
    } as unknown as Parameters<typeof withdraw>[1];
    const no = makeDeps(submittedStream());
    await expect(withdraw(no.deps, stranger, { applicationId: 'app-1' })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });
});

// ADS-1164 — a concurrency conflict must surface as a 409, not a 500.
// The command-runner maps both the domain CONCURRENCY code and the
// event-store ConcurrencyError to FAILED_PRECONDITION (the gateway maps
// FAILED_PRECONDITION to HTTP 409).
describe('concurrency conflicts (ADS-1164)', () => {
  it('maps an event-store version race to FAILED_PRECONDITION', async () => {
    // loadAggregate returns a submitted stream, but the append INSERT
    // trips the (aggregate_id, version) unique index — a concurrent writer
    // won the race at the same version.
    const query = vi.fn().mockImplementation((sql: string) => {
      if (sql.includes('SELECT') && sql.includes('application_events')) {
        return Promise.resolve({ rows: submittedStream() });
      }
      if (sql.includes('INSERT INTO application_events')) {
        return Promise.reject(Object.assign(new Error('dup'), { code: '23505' }));
      }
      return Promise.resolve({ rows: [] });
    });
    const deps = { pool: { query }, nats: {} } as unknown as HandlerDeps;
    await expect(
      startReview(deps, makePrincipal(), { applicationId: 'app-1' })
    ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
  });
});

// ADS-1166 — an idempotent no-op command (a second StartReview once the
// application is already under_review) must NOT re-project the read model
// or publish a phantom event, even after an intervening version bump.
describe('idempotent no-op does not project or publish (ADS-1166)', () => {
  it('startReview on an already-under_review aggregate is a clean no-op', async () => {
    // Under review at v3, then an intervening draftAnswersSaved bumps to v4
    // (status stays under_review). A second StartReview yields no events.
    const stream = [
      ...underReviewStream(),
      ev('draftAnswersSaved', 4, { answersPatch: { note: 'follow-up' }, references: null }),
    ];
    const { deps, query } = makeDeps(stream);

    const res = await startReview(deps, makePrincipal(), { applicationId: 'app-1' });

    expect(res.application?.status).toBe(
      ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_UNDER_REVIEW
    );
    // No phantom event published.
    expect(publishOf(deps).mock.calls).toHaveLength(0);
    // No read-model re-projection.
    const projected = query.mock.calls.find(([sql]) =>
      (sql as string).includes('INSERT INTO applications')
    );
    expect(projected).toBeUndefined();
    // Only the loadAggregate SELECT ran — nothing was appended either.
    expect(query.mock.calls).toHaveLength(1);
  });
});

describe('markAdopted', () => {
  it('throws PERMISSION_DENIED without applications.approve', async () => {
    const { deps } = makeDeps([
      ...decidableStream(),
      ev('approved', 6, { actorUserId: 'staff-1', notes: null }),
    ]);
    await expect(
      markAdopted(deps, makePrincipal({ permissions: ['applications.review'] }), {
        applicationId: 'app-1',
      })
    ).rejects.toBeInstanceOf(HandlerError);
  });

  it('transitions approved → adopted + publishes adopted', async () => {
    const { deps } = makeDeps([
      ...decidableStream(),
      ev('approved', 6, { actorUserId: 'staff-1', notes: null }),
    ]);
    const res = await markAdopted(deps, makePrincipal(), { applicationId: 'app-1' });
    expect(res.application?.status).toBe(
      ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_ADOPTED
    );
    expect(publishOf(deps).mock.calls[0][0]).toMatchObject({ type: 'applications.adopted' });
  });

  // #1906 — the check-in clock starts at adoption, inside its transaction.
  describe('post-adoption check-ins', () => {
    function adoptDeps(settings: { enabled: boolean; offsets_days: number[] } | undefined) {
      const m = makeDeps([
        ...decidableStream(),
        ev('approved', 6, { actorUserId: 'staff-1', notes: null }),
      ]);
      const events = [
        ...decidableStream(),
        ev('approved', 6, { actorUserId: 'staff-1', notes: null }),
      ];
      m.query.mockReset();
      m.query.mockResolvedValueOnce({ rows: events });
      m.query.mockImplementation(async (sql: string) => ({
        rows: /FROM adoption_check_in_settings/.test(sql) && settings ? [settings] : [],
        rowCount: 1,
      }));
      return m;
    }

    const insertCheckIns = (query: ReturnType<typeof vi.fn>) =>
      query.mock.calls.find(([sql]) => (sql as string).includes('INSERT INTO adoption_check_ins'));

    it('creates one due row per offset when the rescue has check-ins on', async () => {
      const { deps, query } = adoptDeps({ enabled: true, offsets_days: [3, 21, 90] });
      const res = await markAdopted(deps, makePrincipal(), { applicationId: 'app-1' });

      const params = insertCheckIns(query)?.[1] as unknown[];
      expect(params.slice(0, 4)).toEqual(['app-1', 'usr-1', 'rsc-1', 'pet-1']);
      expect(params[4]).toEqual([3, 21, 90]);
      const dueAt = params[5] as string[];
      const adoptedMs = new Date(res.application?.adoptedAt as string).getTime();
      expect(dueAt.map(d => new Date(d).getTime() - adoptedMs)).toEqual([
        3 * 86_400_000,
        21 * 86_400_000,
        90 * 86_400_000,
      ]);
    });

    it('writes the rows on the same transaction as the adoption, after the read model', async () => {
      const { deps, query } = adoptDeps({ enabled: true, offsets_days: [3] });
      await markAdopted(deps, makePrincipal(), { applicationId: 'app-1' });

      const sqls = query.mock.calls.map(([sql]) => sql as string);
      const projected = sqls.findIndex(s => s.includes('INSERT INTO applications'));
      const checkIns = sqls.findIndex(s => s.includes('INSERT INTO adoption_check_ins'));
      expect(projected).toBeGreaterThanOrEqual(0);
      expect(checkIns).toBeGreaterThan(projected);
    });

    it('creates no rows when the rescue has check-ins off', async () => {
      const { deps, query } = adoptDeps({ enabled: false, offsets_days: [3, 21, 90] });
      await markAdopted(deps, makePrincipal(), { applicationId: 'app-1' });
      expect(insertCheckIns(query)).toBeUndefined();
    });

    it('creates no rows when the rescue never saved settings', async () => {
      const { deps, query } = adoptDeps(undefined);
      await markAdopted(deps, makePrincipal(), { applicationId: 'app-1' });
      expect(insertCheckIns(query)).toBeUndefined();
    });

    it('creates no rows when the adoption is denied', async () => {
      const { deps, query } = adoptDeps({ enabled: true, offsets_days: [3] });
      await expect(
        markAdopted(deps, makePrincipal({ permissions: ['applications.review'] }), {
          applicationId: 'app-1',
        })
      ).rejects.toBeInstanceOf(HandlerError);
      expect(insertCheckIns(query)).toBeUndefined();
    });
  });

  // ADS-1025 — once adopted, actioned_at tracks the later `adopted` event
  // (not the earlier `approved` one), matching "reached APPROVED/ADOPTED".
  it('re-stamps actioned_at with the adopted event’s (later) timestamp', async () => {
    const { deps, query } = makeDeps([
      ...decidableStream(),
      ev('approved', 6, { actorUserId: 'staff-1', notes: null }),
    ]);
    const res = await markAdopted(deps, makePrincipal(), { applicationId: 'app-1' });
    expect(res.application?.adoptedAt).toBeTruthy();
    expect(res.application?.adoptedAt).not.toBe(res.application?.decidedAt);
    expect(actionedAtParam(query)).toBe(res.application?.adoptedAt);
  });
});

// #1928: visit type, mode and video link on ScheduleHomeVisit.
describe('scheduleHomeVisit visit type, mode and video link', () => {
  const scheduledAt = '2026-06-10T14:00:00.000Z';

  const formatWrite = (query: ReturnType<typeof vi.fn>) =>
    query.mock.calls.find(([sql]) => (sql as string).includes('SET visit_type = $1'));

  it('never changes the application status for a meet_and_greet', async () => {
    const { deps, query } = makeDeps(underReviewStream());
    const res = await scheduleHomeVisit(deps, makePrincipal({ userId: 'staff-1' }), {
      applicationId: 'app-1',
      scheduledAt,
      visitType: 'meet_and_greet',
    });

    expect(res.application?.status).toBe(
      ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_UNDER_REVIEW
    );
    // No aggregate transaction ran: nothing published, no event appended.
    expect(publishOf(deps)).toBeUndefined();
    expect(
      query.mock.calls.some(([sql]) => (sql as string).includes('INSERT INTO application_events'))
    ).toBe(false);
    expect(
      query.mock.calls.some(([sql]) => (sql as string).includes('INSERT INTO home_visits'))
    ).toBe(true);
    expect(formatWrite(query)?.[1]).toEqual([
      'meet_and_greet',
      'in_person',
      null,
      expect.any(String),
    ]);
  });

  it('allows a meet_and_greet on an application that is already approved', async () => {
    const { deps } = makeDeps([
      ...underReviewStream(),
      ev('approved', 4, { actorUserId: 'staff-1', reason: null }),
    ]);
    const res = await scheduleHomeVisit(deps, makePrincipal(), {
      applicationId: 'app-1',
      scheduledAt,
      visitType: 'meet_and_greet',
    });
    expect(res.application?.status).toBe(
      ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_APPROVED
    );
  });

  it('looks for an open visit of the same type, so a meet_and_greet never reschedules a home_check', async () => {
    const { deps, query } = makeDeps(underReviewStream());
    await scheduleHomeVisit(deps, makePrincipal(), {
      applicationId: 'app-1',
      scheduledAt,
      visitType: 'meet_and_greet',
    });
    const select = query.mock.calls.find(([sql]) =>
      (sql as string).includes('SELECT visit_id FROM home_visits')
    );
    expect(select?.[1]).toEqual(['app-1', 'meet_and_greet']);
  });

  it('denies a meet_and_greet to staff of another rescue', async () => {
    const { deps } = makeDeps(underReviewStream());
    const principal = { ...makePrincipal(), rescueId: 'rsc-other' } as ReturnType<
      typeof makePrincipal
    >;
    await expect(
      scheduleHomeVisit(deps, principal, {
        applicationId: 'app-1',
        scheduledAt,
        visitType: 'meet_and_greet',
      })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('answers NOT_FOUND for a meet_and_greet on an unknown application', async () => {
    const { deps } = makeDeps([]);
    await expect(
      scheduleHomeVisit(deps, makePrincipal(), {
        applicationId: 'missing',
        scheduledAt,
        visitType: 'meet_and_greet',
      })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('still transitions the application for an explicit home_check', async () => {
    const { deps } = makeDeps(underReviewStream());
    const res = await scheduleHomeVisit(deps, makePrincipal(), {
      applicationId: 'app-1',
      scheduledAt,
      visitType: 'home_check',
    });
    expect(res.application?.status).toBe(
      ApplicationsV1.ApplicationStatus.APPLICATION_STATUS_HOME_VISIT_SCHEDULED
    );
  });

  it('stores a video visit with its https link', async () => {
    const { deps, query } = makeDeps(underReviewStream());
    await scheduleHomeVisit(deps, makePrincipal(), {
      applicationId: 'app-1',
      scheduledAt,
      mode: 'video',
      videoLink: 'https://meet.example.org/room/abc',
    });
    expect(formatWrite(query)?.[1]).toEqual([
      'home_check',
      'video',
      'https://meet.example.org/room/abc',
      expect.any(String),
    ]);
  });

  it('leaves the visit format untouched when no type, mode or link is supplied', async () => {
    const { deps, query } = makeDeps(underReviewStream());
    await scheduleHomeVisit(deps, makePrincipal(), { applicationId: 'app-1', scheduledAt });
    expect(formatWrite(query)).toBeUndefined();
  });

  it.each([
    ['a video visit without a link', { mode: 'video' }],
    ['a link on an in-person visit', { videoLink: 'https://meet.example.org/a' }],
    ['an http link', { mode: 'video', videoLink: 'http://meet.example.org/a' }],
    ['a link with credentials', { mode: 'video', videoLink: 'https://u:pw@meet.example.org/a' }],
    ['a relative link', { mode: 'video', videoLink: '/rooms/a' }],
    ['an unrecognised mode', { mode: 'hologram' }],
    ['an unrecognised visit type', { visitType: 'interview' }],
  ])('rejects %s with INVALID_ARGUMENT before writing anything', async (_label, extra) => {
    const { deps, query } = makeDeps(underReviewStream());
    await expect(
      scheduleHomeVisit(deps, makePrincipal(), { applicationId: 'app-1', scheduledAt, ...extra })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    // Not even the event-stream load: validation runs first.
    expect(query).not.toHaveBeenCalled();
  });
});
