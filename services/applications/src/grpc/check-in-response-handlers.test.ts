// Behaviour of the adopter check-in handlers (#1908) against a fake pool: who may answer,
// what an answer may contain, and which events it publishes. The SQL (which rows are
// pending, the once-only guard) runs against real Postgres in
// check-in-response-handlers.integration.test.ts.
import { randomUUID } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import type { Principal } from '@adopt-dont-shop/authz';
import {
  APPLICATIONS_UPDATE,
  APPLICATIONS_VIEW,
  type Permission,
  type UserId,
} from '@adopt-dont-shop/lib.types';
import { makeNatsDouble, testPrincipal } from '@adopt-dont-shop/test-utils';

import type { HandlerDeps } from './adapter.js';
import {
  listMyPendingCheckIns,
  MAX_CHECK_IN_NOTE_LENGTH,
  respondToCheckIn,
} from './check-in-response-handlers.js';

const ADOPTER_ID = randomUUID();
const CHECK_IN_ID = randomUUID();
const APPLICATION_ID = randomUUID();
const RESCUE_ID = randomUUID();
const PET_ID = randomUUID();
const NOTE = 'Bo still hides under the bed at 3am';

// UserId is a branded string with no runtime form, so a cast is the only way to build one.
const adopter = (permissions: Permission[] = [APPLICATIONS_VIEW, APPLICATIONS_UPDATE]): Principal =>
  testPrincipal({ userId: ADOPTER_ID as UserId, roles: ['adopter'], permissions });

type CheckInFixture = {
  sent_at: Date | null;
  responded_at: Date | null;
  mood: string | null;
};

const SENT = new Date('2026-06-04T09:00:00.000Z');
const DUE = new Date('2026-06-04T08:00:00.000Z');

const checkInRow = (overrides: Partial<CheckInFixture> = {}) => ({
  check_in_id: CHECK_IN_ID,
  application_id: APPLICATION_ID,
  adopter_id: ADOPTER_ID,
  rescue_id: RESCUE_ID,
  pet_id: PET_ID,
  offset_days: 3,
  due_at: DUE,
  sent_at: SENT,
  responded_at: null,
  mood: null,
  ...overrides,
});

type FakeOptions = {
  // What the locked lookup returns; undefined means no row for this caller.
  locked?: Partial<CheckInFixture> | null;
  pending?: ReturnType<typeof checkInRow>[];
  failOn?: string;
};

// `query` serves both pool and transaction-client calls, which is how withTransaction sees it.
function setup(options: FakeOptions = {}) {
  const statements: { sql: string; params: unknown[] }[] = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    statements.push({ sql, params });
    if (options.failOn !== undefined && sql.includes(options.failOn)) {
      throw new Error('boom');
    }
    if (sql.includes('FOR UPDATE OF c')) {
      return { rows: options.locked === null ? [] : [checkInRow(options.locked ?? {})] };
    }
    if (sql.includes('UPDATE adoption_check_ins')) {
      return {
        rows: [
          checkInRow({
            responded_at: new Date('2026-06-05T10:00:00.000Z'),
            mood: params[1] as string,
          }),
        ],
      };
    }
    if (sql.includes('FROM adoption_check_ins')) {
      return { rows: options.pending ?? [] };
    }
    return { rows: [] };
  });
  const client = { query, release: vi.fn() };
  const pool = { query, connect: async () => client } as unknown as HandlerDeps['pool'];
  const nats = makeNatsDouble();
  const deps: HandlerDeps = { pool, nats: nats.connection };
  return { deps, nats, statements };
}

type Published = { subject: string; envelope: { payload: Record<string, unknown> } };

function published(nats: ReturnType<typeof makeNatsDouble>): Published[] {
  const decoder = new TextDecoder();
  return nats.publishSpy.mock.calls.map(([subject, data]) => ({
    subject: subject as string,
    envelope: JSON.parse(decoder.decode(data as Uint8Array)) as {
      payload: Record<string, unknown>;
    },
  }));
}

const subjects = (nats: ReturnType<typeof makeNatsDouble>) => published(nats).map(p => p.subject);

const answer = (deps: HandlerDeps, principal: Principal, overrides = {}) =>
  respondToCheckIn(deps, principal, {
    checkInId: CHECK_IN_ID,
    mood: 'going_well',
    ...overrides,
  });

const writes = (statements: { sql: string; params: unknown[] }[]) =>
  statements.filter(s => s.sql.includes('UPDATE adoption_check_ins'));

describe('respondToCheckIn', () => {
  it('records the answer and returns the answered check-in', async () => {
    const { deps, statements } = setup();

    const res = await answer(deps, adopter(), { mood: 'some_challenges', note: NOTE });

    expect(res.checkIn).toMatchObject({
      checkInId: CHECK_IN_ID,
      applicationId: APPLICATION_ID,
      mood: 'some_challenges',
      respondedAt: '2026-06-05T10:00:00.000Z',
    });
    expect(writes(statements)[0].params).toEqual([CHECK_IN_ID, 'some_challenges', NOTE]);
  });

  it('only looks up check-ins where the caller is the adopter', async () => {
    const { deps, statements } = setup();

    await answer(deps, adopter());

    const lookup = statements.find(s => s.sql.includes('FOR UPDATE OF c'));
    expect(lookup?.sql).toContain('c.adopter_id = $2');
    expect(lookup?.params).toEqual([CHECK_IN_ID, ADOPTER_ID]);
  });

  it("reports another adopter's check-in as not found and writes nothing", async () => {
    const { deps, nats, statements } = setup({ locked: null });

    await expect(answer(deps, adopter())).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(writes(statements)).toHaveLength(0);
    expect(nats.publishSpy).not.toHaveBeenCalled();
  });

  it('does not let a super admin answer on the adopter’s behalf', async () => {
    const { deps, statements } = setup({ locked: null });
    const admin = testPrincipal({ userId: randomUUID() as UserId, roles: ['super_admin'] });

    await expect(answer(deps, admin)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const lookup = statements.find(s => s.sql.includes('FOR UPDATE OF c'));
    expect(lookup?.params[1]).toBe(admin.userId);
  });

  it('denies a caller without applications.update before touching the database', async () => {
    const { deps, statements } = setup();

    await expect(answer(deps, adopter([APPLICATIONS_VIEW]))).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    expect(statements).toHaveLength(0);
  });

  it('rejects a second answer and publishes nothing', async () => {
    const { deps, nats, statements } = setup({
      locked: { responded_at: new Date('2026-06-04T12:00:00.000Z'), mood: 'going_well' },
    });

    await expect(answer(deps, adopter(), { mood: 'struggling' })).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
    });
    expect(writes(statements)).toHaveLength(0);
    expect(nats.publishSpy).not.toHaveBeenCalled();
  });

  it('rejects an answer to a check-in that has not been sent yet', async () => {
    const { deps, statements } = setup({ locked: { sent_at: null } });

    await expect(answer(deps, adopter())).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
    expect(writes(statements)).toHaveLength(0);
  });

  it.each([
    ['an unknown mood', { mood: 'fine' }],
    ['an empty mood', { mood: '' }],
    ['a malformed check-in id', { checkInId: 'not-a-uuid' }],
    ['a note over the limit', { note: 'x'.repeat(MAX_CHECK_IN_NOTE_LENGTH + 1) }],
  ])('rejects %s before touching the database', async (_label, overrides) => {
    const { deps, statements } = setup();

    await expect(answer(deps, adopter(), overrides)).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
    expect(statements).toHaveLength(0);
  });

  it('accepts a note of exactly the limit, counting characters rather than code units', async () => {
    const { deps, statements } = setup();
    const note = '🐶'.repeat(MAX_CHECK_IN_NOTE_LENGTH);

    await answer(deps, adopter(), { note });

    expect(writes(statements)[0].params[2]).toBe(note);
  });

  it('stores a blank note as no note', async () => {
    const { deps, statements } = setup();

    await answer(deps, adopter(), { note: '   ' });

    expect(writes(statements)[0].params[2]).toBeNull();
  });

  it('publishes applications.checkInResponded and an audit event, without the note', async () => {
    const { deps, nats } = setup();

    await answer(deps, adopter(), { mood: 'going_well', note: NOTE });

    expect(subjects(nats).sort()).toEqual([
      'applications.actionTaken',
      'applications.checkInResponded',
    ]);
    const responded = published(nats).find(p => p.subject === 'applications.checkInResponded');
    expect(responded?.envelope.payload).toEqual({
      checkInId: CHECK_IN_ID,
      applicationId: APPLICATION_ID,
      adopterId: ADOPTER_ID,
      rescueId: RESCUE_ID,
      petId: PET_ID,
      offsetDays: 3,
      mood: 'going_well',
      hasNote: true,
      respondedAt: '2026-06-05T10:00:00.000Z',
    });
    const audit = published(nats).find(p => p.subject === 'applications.actionTaken');
    expect(audit?.envelope.payload).toMatchObject({
      aggregateType: 'adoption_check_in',
      aggregateId: CHECK_IN_ID,
      actorUserId: ADOPTER_ID,
      action: 'respond',
    });
  });

  it('also publishes applications.checkInStruggling for a struggling answer', async () => {
    const { deps, nats } = setup();

    await answer(deps, adopter(), { mood: 'struggling' });

    expect(subjects(nats)).toContain('applications.checkInStruggling');
    const flag = published(nats).find(p => p.subject === 'applications.checkInStruggling');
    expect(flag?.envelope.payload).toMatchObject({
      checkInId: CHECK_IN_ID,
      applicationId: APPLICATION_ID,
      rescueId: RESCUE_ID,
      mood: 'struggling',
    });
  });

  it.each(['going_well', 'some_challenges'])(
    'does not publish the struggling flag for %s',
    async mood => {
      const { deps, nats } = setup();

      await answer(deps, adopter(), { mood });

      expect(subjects(nats)).not.toContain('applications.checkInStruggling');
    }
  );

  it('never puts the note in an event or an error message', async () => {
    const ok = setup();
    await answer(ok.deps, adopter(), { mood: 'struggling', note: NOTE });
    for (const p of published(ok.nats)) {
      expect(JSON.stringify(p.envelope)).not.toContain('hides under the bed');
    }

    const tooLong = `${NOTE} ${'x'.repeat(MAX_CHECK_IN_NOTE_LENGTH)}`;
    const rejected = await answer(setup().deps, adopter(), { note: tooLong }).catch(
      (err: unknown) => err
    );
    expect(String((rejected as Error).message)).not.toContain('hides under the bed');
  });

  it('publishes nothing when the write fails', async () => {
    const { deps, nats } = setup({ failOn: 'UPDATE adoption_check_ins' });

    await expect(answer(deps, adopter(), { mood: 'struggling' })).rejects.toThrow();
    expect(nats.publishSpy).not.toHaveBeenCalled();
  });
});

describe('listMyPendingCheckIns', () => {
  it("returns the caller's pending check-ins", async () => {
    const { deps, statements } = setup({ pending: [checkInRow()] });

    const res = await listMyPendingCheckIns(deps, adopter(), {});

    expect(res.checkIns).toEqual([
      {
        checkInId: CHECK_IN_ID,
        applicationId: APPLICATION_ID,
        rescueId: RESCUE_ID,
        petId: PET_ID,
        offsetDays: 3,
        dueAt: DUE.toISOString(),
        sentAt: SENT.toISOString(),
      },
    ]);
    expect(statements[0].params).toEqual([ADOPTER_ID]);
  });

  it('denies a caller without applications.read', async () => {
    const { deps, statements } = setup();

    await expect(
      listMyPendingCheckIns(deps, adopter([APPLICATIONS_UPDATE]), {})
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(statements).toHaveLength(0);
  });
});
