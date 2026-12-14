import type { NatsConnection } from 'nats';
import type { Pool } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Principal } from '@adopt-dont-shop/authz';
import type { Permission, RescueId, UserId } from '@adopt-dont-shop/lib.types';
import { RescueV1 } from '@adopt-dont-shop/proto';

import type { HandlerDeps } from './handlers.js';
import {
  decideRecruitmentApplication,
  listMyRecruitmentApplications,
  listRecruitmentApplications,
  setRecruitmentAcceptance,
  submitRecruitmentApplication,
} from './recruitment-handlers.js';

const RESCUE_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_RESCUE_ID = '22222222-2222-4222-8222-222222222222';
const APPLICATION_ID = '33333333-3333-4333-8333-333333333333';
const APPLICANT_ID = '44444444-4444-4444-8444-444444444444';
const STAFF_ID = '55555555-5555-4555-8555-555555555555';

const APPLICANT: Principal = {
  userId: APPLICANT_ID as UserId,
  roles: ['adopter'],
  permissions: [],
};

const STAFF: Principal = {
  userId: STAFF_ID as UserId,
  roles: ['rescue_staff'],
  permissions: [
    'foster.read' as Permission,
    'foster.update' as Permission,
    'rescues.update' as Permission,
  ],
  rescueId: RESCUE_ID as RescueId,
};

const OTHER_RESCUE_STAFF: Principal = { ...STAFF, rescueId: OTHER_RESCUE_ID as RescueId };

const VALID_ANSWERS = {
  reason: 'I have a spare room and time to give a cat a calm start.',
  experience: 'Fostered kittens for two years.',
  hasOtherPets: true,
  hasChildren: false,
  speciesComfort: ['cat', 'dog'],
  availability: 'Weekday evenings and weekends.',
};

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
  return {
    deps,
    pool,
    clientQuery,
    publish,
    // Queue the result of the next query the handler runs inside its transaction.
    next: (rows: unknown[]) => script.push({ rows }),
  };
}

type Mocks = ReturnType<typeof makeMocks>;

// The decoded `{ id, payload }` envelopes published on `subject`.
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

const applicationRow = (overrides: Record<string, unknown> = {}) => ({
  application_id: APPLICATION_ID,
  rescue_id: RESCUE_ID,
  user_id: APPLICANT_ID,
  kind: 'foster',
  status: 'submitted',
  answers: VALID_ANSWERS,
  decided_by: null,
  decided_at: null,
  decision_note: null,
  created_at: new Date('2026-06-01T10:00:00Z'),
  updated_at: new Date('2026-06-01T10:00:00Z'),
  ...overrides,
});

const submitReq = (overrides: Partial<RescueV1.SubmitRecruitmentApplicationRequest> = {}) => ({
  rescueId: RESCUE_ID,
  kind: RescueV1.RecruitmentKind.RECRUITMENT_KIND_FOSTER,
  answersJson: JSON.stringify(VALID_ANSWERS),
  ...overrides,
});

const OPEN_FOR_FOSTER = {
  accepts_foster_applications: true,
  accepts_volunteer_applications: false,
};

describe('submitRecruitmentApplication', () => {
  let mocks: Mocks;
  beforeEach(() => {
    mocks = makeMocks();
  });

  it('records a submitted application for the caller and announces it', async () => {
    mocks.next([OPEN_FOR_FOSTER]);
    mocks.next([applicationRow()]);

    const res = await submitRecruitmentApplication(mocks.deps, APPLICANT, submitReq());

    expect(res.application).toMatchObject({
      rescueId: RESCUE_ID,
      userId: APPLICANT_ID,
      kind: RescueV1.RecruitmentKind.RECRUITMENT_KIND_FOSTER,
      status: RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_SUBMITTED,
    });
    const insert = mocks.clientQuery.mock.calls.find(([sql]) =>
      /INSERT INTO rescue\.recruitment_applications/.test(sql as string)
    );
    // The applicant is always the caller, never a request field.
    expect((insert?.[1] as unknown[])[2]).toBe(APPLICANT_ID);

    const [submitted] = publishedOn(mocks, 'rescue.recruitmentApplicationSubmitted');
    expect(submitted.payload).toMatchObject({
      rescueId: RESCUE_ID,
      userId: APPLICANT_ID,
      kind: 'foster',
    });
  });

  it('writes one audit event that carries no answers', async () => {
    mocks.next([OPEN_FOR_FOSTER]);
    mocks.next([applicationRow()]);

    await submitRecruitmentApplication(mocks.deps, APPLICANT, submitReq());

    const audits = publishedOn(mocks, 'rescue.actionTaken');
    expect(audits).toHaveLength(1);
    expect(audits[0].payload).toMatchObject({
      aggregateType: 'recruitment_application',
      aggregateId: expect.any(String),
      action: 'submit',
      actorUserId: APPLICANT_ID,
      payload: { rescueId: RESCUE_ID, kind: 'foster' },
    });
    expect(JSON.stringify(audits[0].payload)).not.toContain('spare room');
  });

  it('refuses with FAILED_PRECONDITION when the rescue has not opted in to that kind', async () => {
    mocks.next([OPEN_FOR_FOSTER]);

    await expect(
      submitRecruitmentApplication(
        mocks.deps,
        APPLICANT,
        submitReq({ kind: RescueV1.RecruitmentKind.RECRUITMENT_KIND_VOLUNTEER })
      )
    ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('refuses with FAILED_PRECONDITION for a rescue that is closed by default', async () => {
    mocks.next([{ accepts_foster_applications: false, accepts_volunteer_applications: false }]);

    await expect(
      submitRecruitmentApplication(mocks.deps, APPLICANT, submitReq())
    ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
  });

  it('refuses with ALREADY_EXISTS when a live application of that kind exists', async () => {
    mocks.next([OPEN_FOR_FOSTER]);
    mocks.next([]);

    await expect(
      submitRecruitmentApplication(mocks.deps, APPLICANT, submitReq())
    ).rejects.toMatchObject({ code: 'ALREADY_EXISTS' });
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('refuses with NOT_FOUND for an unknown rescue', async () => {
    mocks.next([]);

    await expect(
      submitRecruitmentApplication(mocks.deps, APPLICANT, submitReq())
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('rejects an unspecified kind', async () => {
    await expect(
      submitRecruitmentApplication(
        mocks.deps,
        APPLICANT,
        submitReq({ kind: RescueV1.RecruitmentKind.RECRUITMENT_KIND_UNSPECIFIED })
      )
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects a malformed rescue id before touching the database', async () => {
    await expect(
      submitRecruitmentApplication(mocks.deps, APPLICANT, submitReq({ rescueId: 'not-an-id' }))
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(mocks.pool.connect).not.toHaveBeenCalled();
  });

  describe('answers', () => {
    const rejects = async (answersJson: string) => {
      await expect(
        submitRecruitmentApplication(mocks.deps, APPLICANT, submitReq({ answersJson }))
      ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
      expect(mocks.pool.connect).not.toHaveBeenCalled();
    };

    it('rejects text that is not JSON', async () => {
      await rejects('not json');
    });

    it('rejects unknown keys such as an address or a document', async () => {
      await rejects(JSON.stringify({ ...VALID_ANSWERS, homeAddress: '1 High Street' }));
    });

    it('rejects a missing answer', async () => {
      const { availability: _omitted, ...rest } = VALID_ANSWERS;
      void _omitted;
      await rejects(JSON.stringify(rest));
    });

    it('rejects yes/no answers that are not booleans', async () => {
      await rejects(JSON.stringify({ ...VALID_ANSWERS, hasChildren: 'yes' }));
    });

    it('rejects an unknown or empty species list', async () => {
      await rejects(JSON.stringify({ ...VALID_ANSWERS, speciesComfort: ['dragon'] }));
      await rejects(JSON.stringify({ ...VALID_ANSWERS, speciesComfort: [] }));
    });

    it('rejects a free-text answer over its limit', async () => {
      await rejects(JSON.stringify({ ...VALID_ANSWERS, reason: 'x'.repeat(1001) }));
    });

    it('rejects a payload over the size limit', async () => {
      await rejects(JSON.stringify({ ...VALID_ANSWERS, padding: 'x'.repeat(5000) }));
    });
  });
});

describe('listRecruitmentApplications', () => {
  let mocks: Mocks;
  beforeEach(() => {
    mocks = makeMocks();
  });

  const listReq = (overrides: Partial<RescueV1.ListRecruitmentApplicationsRequest> = {}) => ({
    rescueId: RESCUE_ID,
    kindFilter: RescueV1.RecruitmentKind.RECRUITMENT_KIND_UNSPECIFIED,
    statusFilter: RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_UNSPECIFIED,
    ...overrides,
  });

  it("returns the rescue's applications to its own staff", async () => {
    mocks.pool.query.mockResolvedValueOnce({ rows: [applicationRow()] });

    const res = await listRecruitmentApplications(mocks.deps, STAFF, listReq());

    expect(res.applications).toHaveLength(1);
    expect(res.applications[0]).toMatchObject({
      applicationId: APPLICATION_ID,
      kind: RescueV1.RecruitmentKind.RECRUITMENT_KIND_FOSTER,
    });
    expect(JSON.parse(res.applications[0].answersJson)).toEqual(VALID_ANSWERS);
  });

  it('scopes the query to the rescue and applies the filters', async () => {
    await listRecruitmentApplications(
      mocks.deps,
      STAFF,
      listReq({
        kindFilter: RescueV1.RecruitmentKind.RECRUITMENT_KIND_VOLUNTEER,
        statusFilter: RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_SUBMITTED,
      })
    );

    const [sql, params] = mocks.pool.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('rescue_id = $1');
    expect(params.slice(0, 3)).toEqual([RESCUE_ID, 'volunteer', 'submitted']);
  });

  it('refuses staff of another rescue', async () => {
    await expect(
      listRecruitmentApplications(mocks.deps, OTHER_RESCUE_STAFF, listReq())
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(mocks.pool.query).not.toHaveBeenCalled();
  });

  it('refuses a signed-in user with no staff permission', async () => {
    await expect(
      listRecruitmentApplications(mocks.deps, APPLICANT, listReq())
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  it('rejects a malformed rescue id', async () => {
    await expect(
      listRecruitmentApplications(mocks.deps, STAFF, listReq({ rescueId: '' }))
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });
});

describe('listMyRecruitmentApplications', () => {
  let mocks: Mocks;
  beforeEach(() => {
    mocks = makeMocks();
  });

  it("returns the caller's own applications without any staff permission", async () => {
    mocks.pool.query.mockResolvedValueOnce({ rows: [applicationRow()] });

    const res = await listMyRecruitmentApplications(mocks.deps, APPLICANT, {});

    expect(res.applications).toHaveLength(1);
    expect(res.applications[0]).toMatchObject({
      applicationId: APPLICATION_ID,
      rescueId: RESCUE_ID,
      kind: RescueV1.RecruitmentKind.RECRUITMENT_KIND_FOSTER,
      status: RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_SUBMITTED,
    });
  });

  it('scopes the query to the caller, never to a user id from the request', async () => {
    await listMyRecruitmentApplications(mocks.deps, APPLICANT, {});

    const [sql, params] = mocks.pool.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('user_id = $1');
    expect(params[0]).toBe(APPLICANT_ID);
  });

  it('narrows to one rescue when a rescue id is given', async () => {
    await listMyRecruitmentApplications(mocks.deps, APPLICANT, { rescueId: RESCUE_ID });

    const [sql, params] = mocks.pool.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('rescue_id = $2');
    expect(params.slice(0, 2)).toEqual([APPLICANT_ID, RESCUE_ID]);
  });

  it('rejects a malformed rescue id', async () => {
    await expect(
      listMyRecruitmentApplications(mocks.deps, APPLICANT, { rescueId: 'not-an-id' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(mocks.pool.query).not.toHaveBeenCalled();
  });
});

describe('decideRecruitmentApplication', () => {
  let mocks: Mocks;
  beforeEach(() => {
    mocks = makeMocks();
  });

  const decideReq = (
    overrides: Partial<RescueV1.DecideRecruitmentApplicationRequest> = {}
  ): RescueV1.DecideRecruitmentApplicationRequest => ({
    applicationId: APPLICATION_ID,
    decision: RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_APPROVED,
    ...overrides,
  });

  it('approves a submitted application, notifies and audits it', async () => {
    mocks.next([applicationRow()]);
    mocks.next([
      applicationRow({
        status: 'approved',
        decided_by: STAFF_ID,
        decided_at: new Date('2026-06-02T09:00:00Z'),
      }),
    ]);

    const res = await decideRecruitmentApplication(mocks.deps, STAFF, decideReq());

    expect(res.application).toMatchObject({
      status: RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_APPROVED,
      decidedBy: STAFF_ID,
    });
    const [decided] = publishedOn(mocks, 'rescue.recruitmentApplicationDecided');
    expect(decided.payload).toMatchObject({
      applicationId: APPLICATION_ID,
      rescueId: RESCUE_ID,
      userId: APPLICANT_ID,
      kind: 'foster',
      status: 'approved',
    });
    const [audit] = publishedOn(mocks, 'rescue.actionTaken');
    expect(audit.payload).toMatchObject({
      aggregateType: 'recruitment_application',
      aggregateId: APPLICATION_ID,
      action: 'approve',
      actorUserId: STAFF_ID,
    });
  });

  it('declines a submitted application and records the note', async () => {
    mocks.next([applicationRow()]);
    mocks.next([
      applicationRow({
        status: 'declined',
        decided_by: STAFF_ID,
        decided_at: new Date('2026-06-02T09:00:00Z'),
        decision_note: 'No capacity right now.',
      }),
    ]);

    const res = await decideRecruitmentApplication(
      mocks.deps,
      STAFF,
      decideReq({
        decision: RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_DECLINED,
        decisionNote: '  No capacity right now.  ',
      })
    );

    expect(res.application?.status).toBe(RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_DECLINED);
    const update = mocks.clientQuery.mock.calls.find(([sql]) =>
      /UPDATE rescue\.recruitment_applications/.test(sql as string)
    );
    expect(update?.[1]).toEqual([APPLICATION_ID, 'declined', STAFF_ID, 'No capacity right now.']);
    expect(publishedOn(mocks, 'rescue.actionTaken')[0].payload).toMatchObject({ action: 'reject' });
  });

  it('records an approved volunteer as a status only, granting no role or membership', async () => {
    mocks.next([applicationRow({ kind: 'volunteer' })]);
    mocks.next([applicationRow({ kind: 'volunteer', status: 'approved', decided_by: STAFF_ID })]);

    await decideRecruitmentApplication(mocks.deps, STAFF, decideReq());

    const sqlRun = mocks.clientQuery.mock.calls.map(([sql]) => sql as string);
    expect(sqlRun.some(sql => /staff_members/.test(sql))).toBe(false);
    expect(publishedOn(mocks, 'auth.roleAssigned')).toHaveLength(0);
  });

  it('refuses staff of another rescue and changes nothing', async () => {
    mocks.next([applicationRow()]);

    await expect(
      decideRecruitmentApplication(mocks.deps, OTHER_RESCUE_STAFF, decideReq())
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(
      mocks.clientQuery.mock.calls.some(([sql]) =>
        /UPDATE rescue\.recruitment_applications/.test(sql as string)
      )
    ).toBe(false);
  });

  it('refuses a second decision with FAILED_PRECONDITION', async () => {
    mocks.next([applicationRow({ status: 'declined' })]);

    await expect(
      decideRecruitmentApplication(mocks.deps, STAFF, decideReq())
    ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('refuses an unknown application with NOT_FOUND', async () => {
    mocks.next([]);

    await expect(
      decideRecruitmentApplication(mocks.deps, STAFF, decideReq())
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it.each([
    RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_UNSPECIFIED,
    RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_SUBMITTED,
    RescueV1.RecruitmentStatus.RECRUITMENT_STATUS_WITHDRAWN,
  ])('rejects decision %s', async decision => {
    await expect(
      decideRecruitmentApplication(mocks.deps, STAFF, decideReq({ decision }))
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('rejects an over-long decision note', async () => {
    await expect(
      decideRecruitmentApplication(mocks.deps, STAFF, decideReq({ decisionNote: 'x'.repeat(501) }))
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });
});

describe('setRecruitmentAcceptance', () => {
  let mocks: Mocks;
  beforeEach(() => {
    mocks = makeMocks();
  });

  it('turns a switch on, leaves the other as it was and audits the change', async () => {
    mocks.next([{ accepts_foster_applications: true, accepts_volunteer_applications: false }]);

    const res = await setRecruitmentAcceptance(mocks.deps, STAFF, {
      rescueId: RESCUE_ID,
      acceptsFosterApplications: true,
    });

    expect(res).toEqual({ acceptsFosterApplications: true, acceptsVolunteerApplications: false });
    const update = mocks.clientQuery.mock.calls.find(([sql]) =>
      /UPDATE rescue\.rescues/.test(sql as string)
    );
    expect(update?.[1]).toEqual([RESCUE_ID, true, null]);
    expect(publishedOn(mocks, 'rescue.actionTaken')[0].payload).toMatchObject({
      aggregateType: 'rescue',
      aggregateId: RESCUE_ID,
      action: 'update',
      actorUserId: STAFF_ID,
    });
  });

  it('refuses staff of another rescue', async () => {
    await expect(
      setRecruitmentAcceptance(mocks.deps, OTHER_RESCUE_STAFF, {
        rescueId: RESCUE_ID,
        acceptsFosterApplications: true,
      })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(mocks.pool.connect).not.toHaveBeenCalled();
  });

  it('requires at least one switch', async () => {
    await expect(
      setRecruitmentAcceptance(mocks.deps, STAFF, { rescueId: RESCUE_ID })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('reports NOT_FOUND for an unknown rescue', async () => {
    mocks.next([]);

    await expect(
      setRecruitmentAcceptance(mocks.deps, STAFF, {
        rescueId: RESCUE_ID,
        acceptsVolunteerApplications: true,
      })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
