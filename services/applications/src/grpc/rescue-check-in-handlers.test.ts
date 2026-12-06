// Behaviour of the rescue check-in list (#1909) against a fake pool: who may read it and how
// the request is paged and filtered. Which rows come back runs against real Postgres in
// rescue-check-in-handlers.integration.test.ts.
import { randomUUID } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import type { Principal } from '@adopt-dont-shop/authz';
import {
  APPLICATIONS_VIEW,
  type Permission,
  type RescueId,
  type UserId,
} from '@adopt-dont-shop/lib.types';
import { makeNatsDouble, testPrincipal } from '@adopt-dont-shop/test-utils';

import type { HandlerDeps } from './adapter.js';
import { listCheckIns, MAX_CHECK_IN_PAGE_SIZE } from './rescue-check-in-handlers.js';

const RESCUE_ID = randomUUID();
const OTHER_RESCUE_ID = randomUUID();

type Row = {
  check_in_id: string;
  application_id: string;
  adopter_id: string;
  pet_id: string;
  offset_days: number;
  due_at: Date;
  sent_at: Date;
  responded_at: Date | null;
  mood: string | null;
  note: string | null;
};

const ROW: Row = {
  check_in_id: randomUUID(),
  application_id: randomUUID(),
  adopter_id: randomUUID(),
  pet_id: randomUUID(),
  offset_days: 21,
  due_at: new Date('2026-06-04T08:00:00.000Z'),
  sent_at: new Date('2026-06-04T09:00:00.000Z'),
  responded_at: new Date('2026-06-05T10:00:00.000Z'),
  mood: 'struggling',
  note: 'Barking at night',
};

// UserId and RescueId are branded strings with no runtime form, so casts are the only way to build them.
const staff = (
  rescueId: string = RESCUE_ID,
  permissions: Permission[] = [APPLICATIONS_VIEW]
): Principal =>
  testPrincipal({
    userId: randomUUID() as UserId,
    roles: ['rescue_staff'],
    permissions,
    rescueId: rescueId as RescueId,
  });

function setup(rows: Row[] = [ROW], total = rows.length) {
  const query = vi.fn(async (sql: string, _params: unknown[] = []) =>
    sql.includes('count(*)') ? { rows: [{ total: String(total) }] } : { rows }
  );
  const pool = { query } as unknown as HandlerDeps['pool'];
  const deps: HandlerDeps = { pool, nats: makeNatsDouble().connection };
  return { deps, query };
}

const list = (deps: HandlerDeps, principal: Principal, overrides = {}) =>
  listCheckIns(deps, principal, {
    rescueId: RESCUE_ID,
    needsAttentionOnly: false,
    page: 0,
    limit: 0,
    ...overrides,
  });

const listParams = (query: ReturnType<typeof setup>['query']) =>
  query.mock.calls.find(([sql]) => !sql.includes('count(*)'))?.[1];

describe('listCheckIns', () => {
  it("returns the rescue's check-ins with answer, note and total", async () => {
    const { deps } = setup([ROW], 41);

    const res = await list(deps, staff());

    expect(res.total).toBe(41);
    expect(res.checkIns).toEqual([
      {
        checkInId: ROW.check_in_id,
        applicationId: ROW.application_id,
        adopterId: ROW.adopter_id,
        petId: ROW.pet_id,
        offsetDays: 21,
        dueAt: '2026-06-04T08:00:00.000Z',
        sentAt: '2026-06-04T09:00:00.000Z',
        respondedAt: '2026-06-05T10:00:00.000Z',
        mood: 'struggling',
        note: 'Barking at night',
      },
    ]);
  });

  it('leaves answer fields unset for an unanswered check-in', async () => {
    const { deps } = setup([{ ...ROW, responded_at: null, mood: null, note: null }]);

    const [checkIn] = (await list(deps, staff())).checkIns;

    expect(checkIn).not.toHaveProperty('respondedAt');
    expect(checkIn).not.toHaveProperty('mood');
    expect(checkIn).not.toHaveProperty('note');
  });

  it.each([
    ['staff of another rescue', staff(OTHER_RESCUE_ID)],
    ['staff without applications.read', staff(RESCUE_ID, [])],
    [
      'an adopter',
      testPrincipal({
        userId: randomUUID() as UserId,
        roles: ['adopter'],
        permissions: [APPLICATIONS_VIEW],
      }),
    ],
    [
      'a super_admin who is not on the rescue',
      testPrincipal({ userId: randomUUID() as UserId, roles: ['super_admin'], permissions: [] }),
    ],
  ])('refuses %s without touching the database', async (_label, principal) => {
    const { deps, query } = setup();

    await expect(list(deps, principal)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(query).not.toHaveBeenCalled();
  });

  it('refuses a rescue id that is not a UUID', async () => {
    const { deps } = setup();
    await expect(list(deps, staff('not-a-uuid'), { rescueId: 'not-a-uuid' })).rejects.toMatchObject(
      { code: 'INVALID_ARGUMENT' }
    );
  });

  it('pages with a default size and caps the size', async () => {
    const defaults = setup();
    await list(defaults.deps, staff());
    expect(listParams(defaults.query)).toEqual([RESCUE_ID, false, 20, 0]);

    const capped = setup();
    await list(capped.deps, staff(), { page: 3, limit: 500 });
    expect(listParams(capped.query)).toEqual([
      RESCUE_ID,
      false,
      MAX_CHECK_IN_PAGE_SIZE,
      2 * MAX_CHECK_IN_PAGE_SIZE,
    ]);
  });

  it('passes the needs-attention filter through', async () => {
    const { deps, query } = setup();
    await list(deps, staff(), { needsAttentionOnly: true });
    expect(listParams(query)?.[1]).toBe(true);
  });
});
