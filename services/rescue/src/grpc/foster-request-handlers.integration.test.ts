// Real-Postgres coverage for placement request broadcasts (#1925): who a request goes to, who may
// answer, who may read and close it, the per-rescue and per-foster daily limits, events published
// only on commit, and GDPR erasure.
//
// Skipped (not silently passed) when DATABASE_URL isn't set — see docs/testing.md.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Principal } from '@adopt-dont-shop/authz';
import type { Permission, RescueId, UserId } from '@adopt-dont-shop/lib.types';
import { PetsV1, RescueV1, type GetPetRequest } from '@adopt-dont-shop/proto';
import { makeNatsDouble, type TestDatabase } from '@adopt-dont-shop/test-utils';

import { eraseRescue } from '../gdpr/erase.js';
import { createExclusiveTestDatabase } from '../test-support/exclusive-test-database.js';

import {
  closeFosterRequest,
  getFosterRequest,
  listFosterRequests,
  makeCreateFosterRequest,
  respondToFosterRequest,
} from './foster-request-handlers.js';
import type { HandlerDeps } from './handlers.js';
import type { PetsClient } from './pets-client.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const SETUP_TIMEOUT_MS = 120_000;
let db: TestDatabase;

const CAN_TAKE = RescueV1.FosterRequestAnswer.FOSTER_REQUEST_ANSWER_CAN_TAKE;
const CANNOT = RescueV1.FosterRequestAnswer.FOSTER_REQUEST_ANSWER_CANNOT;
const FILLED = RescueV1.FosterRequestStatus.FOSTER_REQUEST_STATUS_FILLED;
const CANCELLED = RescueV1.FosterRequestStatus.FOSTER_REQUEST_STATUS_CANCELLED;
const OPEN = RescueV1.FosterRequestStatus.FOSTER_REQUEST_STATUS_OPEN;

const MESSAGE = 'Gentle tabby needs a quiet room from Friday';
// Days from today, as YYYY-MM-DD: needed_by may not be in the past.
const inDays = (days: number): string =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const NEEDED_BY = inDays(30);

const staffFor = (rescueId: string, overrides: Partial<Principal> = {}): Principal => ({
  userId: randomUUID() as UserId,
  roles: ['rescue_staff'],
  permissions: ['foster.request.send' as Permission],
  rescueId: rescueId as RescueId,
  ...overrides,
});
const asUser = (userId: string): Principal => ({
  userId: userId as UserId,
  roles: ['adopter'],
  permissions: [],
});

const nats = makeNatsDouble();
const deps = (): HandlerDeps =>
  ({ pool: db.pool, nats: nats.connection }) as unknown as HandlerDeps;

type PetShape = { rescueId: string; type?: PetsV1.PetType; size?: PetsV1.PetSize };
// A pets service that knows one cat of a given size per call.
const petsFor = (pet: PetShape): PetsClient =>
  ({
    getPet: vi.fn(async ({ petId }: GetPetRequest) => ({
      pet: {
        petId,
        rescueId: pet.rescueId,
        type: pet.type ?? PetsV1.PetType.PET_TYPE_CAT,
        size: pet.size ?? PetsV1.PetSize.PET_SIZE_SMALL,
      },
    })),
    close: vi.fn(),
  }) as unknown as PetsClient;

const send = (
  staff: Principal,
  rescueId: string,
  overrides: { message?: string; neededBy?: string; pet?: Partial<PetShape>; petId?: string } = {}
) =>
  makeCreateFosterRequest(petsFor({ rescueId, ...overrides.pet }))(deps(), staff, {
    rescueId,
    petId: overrides.petId ?? randomUUID(),
    message: overrides.message ?? MESSAGE,
    neededBy: overrides.neededBy ?? NEEDED_BY,
  });

const insertRescue = async (): Promise<string> => {
  const rescueId = randomUUID();
  await db.pool.query(
    `INSERT INTO rescues (rescue_id, name, email, address, city, zip_code, contact_person)
     VALUES ($1, $2, $3, '1 High St', 'London', 'SW1A 1AA', 'Alex')`,
    [rescueId, `Rescue ${rescueId}`, `${rescueId}@example.com`]
  );
  return rescueId;
};

type ProfileOverrides = Partial<{
  status: 'available' | 'paused';
  capacity: number;
  species: string[];
  sizes: string[];
  availableFrom: string | null;
  availableUntil: string | null;
  contactable: boolean;
}>;

// A matching foster unless told otherwise: available, contactable, takes small cats.
const insertFoster = async (
  rescueId: string,
  overrides: ProfileOverrides = {}
): Promise<string> => {
  const userId = randomUUID();
  const p = {
    status: 'available',
    capacity: 2,
    species: ['cat'],
    sizes: ['small'],
    availableFrom: null,
    availableUntil: null,
    contactable: true,
    ...overrides,
  };
  await db.pool.query(
    `INSERT INTO foster_profiles
       (rescue_id, user_id, status, capacity, species, sizes, available_from, available_until, contactable)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      rescueId,
      userId,
      p.status,
      p.capacity,
      p.species,
      p.sizes,
      p.availableFrom,
      p.availableUntil,
      p.contactable,
    ]
  );
  return userId;
};

type Envelope = { id: string; payload: Record<string, unknown> };
const publishedOn = (subject: string): Envelope[] =>
  nats.published
    .filter(call => call.subject === subject)
    .map(call => JSON.parse(new TextDecoder().decode(call.data)) as Envelope);

const rowCount = async (table: string): Promise<number> =>
  Number((await db.pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count);

const answer = (userId: string, requestId: string, a = CAN_TAKE, note?: string) =>
  respondToFosterRequest(deps(), asUser(userId), { requestId, answer: a, note });

describe.skipIf(!process.env.DATABASE_URL)('foster placement requests', () => {
  beforeAll(async () => {
    db = await createExclusiveTestDatabase({
      schemaPrefix: 'rescue',
      exactSchemaName: true,
      migrationsDir: MIGRATIONS_DIR,
      registerTsxLoader: true,
    });
  }, SETUP_TIMEOUT_MS);

  afterAll(async () => {
    await db?.drop();
  }, SETUP_TIMEOUT_MS);

  beforeEach(async () => {
    await db.pool.query('TRUNCATE rescues, event_outbox CASCADE');
    nats.clearPublished();
  });

  it('sends only to matching, available, contactable fosters of the same rescue', async () => {
    const rescueId = await insertRescue();
    const otherRescueId = await insertRescue();
    const match = await insertFoster(rescueId);
    const openEnded = await insertFoster(rescueId, {
      species: ['cat', 'dog'],
      sizes: ['small', 'medium'],
      availableFrom: NEEDED_BY,
      availableUntil: NEEDED_BY,
    });
    // Each of these fails exactly one criterion.
    await insertFoster(rescueId, { status: 'paused' });
    await insertFoster(rescueId, { capacity: 0 });
    await insertFoster(rescueId, { contactable: false });
    await insertFoster(rescueId, { species: ['dog'] });
    await insertFoster(rescueId, { sizes: ['large'] });
    await insertFoster(rescueId, { availableFrom: inDays(31) });
    await insertFoster(rescueId, { availableUntil: inDays(29) });
    await insertFoster(otherRescueId);

    const { request } = await send(staffFor(rescueId), rescueId);

    expect(request).toMatchObject({
      rescueId,
      message: MESSAGE,
      species: 'cat',
      size: 'small',
      neededBy: NEEDED_BY,
      status: OPEN,
      recipientCount: 2,
    });
    const recipients = await db.pool.query(
      'SELECT user_id FROM foster_request_recipients WHERE request_id = $1',
      [request?.requestId]
    );
    expect(recipients.rows.map(r => r.user_id).sort()).toEqual([match, openEnded].sort());
    const [sent] = publishedOn('rescue.fosterRequestSent');
    expect(sent?.payload.recipientUserIds).toEqual(expect.arrayContaining([match, openEnded]));
    expect(sent?.payload.recipientUserIds).toHaveLength(2);
  });

  it('creates a request with no recipients and publishes no broadcast when nobody matches', async () => {
    const rescueId = await insertRescue();
    await insertFoster(rescueId, { species: ['dog'] });

    const { request } = await send(staffFor(rescueId), rescueId);

    expect(request?.recipientCount).toBe(0);
    expect(publishedOn('rescue.fosterRequestSent')).toHaveLength(0);
    expect(publishedOn('rescue.actionTaken')).toHaveLength(1);
  });

  it('carries ids only: no message, note or name in the events', async () => {
    const rescueId = await insertRescue();
    const foster = await insertFoster(rescueId);
    const staff = staffFor(rescueId);

    const { request } = await send(staff, rescueId);
    await answer(foster, request?.requestId ?? '', CAN_TAKE, 'My spare room is free');
    await closeFosterRequest(deps(), staff, {
      requestId: request?.requestId ?? '',
      status: FILLED,
    });

    const everything = JSON.stringify(nats.published.map(c => new TextDecoder().decode(c.data)));
    expect(everything).not.toContain(MESSAGE);
    expect(everything).not.toContain('spare room');
    expect(publishedOn('rescue.actionTaken').map(e => e.payload.action)).toEqual([
      'broadcast',
      'respond',
      'close',
    ]);
    expect(publishedOn('rescue.actionTaken')[0]?.payload).toMatchObject({
      aggregateType: 'foster_request',
      aggregateId: request?.requestId,
      actorUserId: staff.userId,
      payload: { rescueId, recipientCount: 1 },
    });
  });

  it('refuses staff of another rescue, a pet from another rescue, and bad input', async () => {
    const rescueId = await insertRescue();
    const otherRescueId = await insertRescue();

    await expect(send(staffFor(otherRescueId), rescueId)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await expect(send(staffFor(rescueId, { permissions: [] }), rescueId)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await expect(
      makeCreateFosterRequest(petsFor({ rescueId: otherRescueId }))(deps(), staffFor(rescueId), {
        rescueId,
        petId: randomUUID(),
        message: MESSAGE,
        neededBy: NEEDED_BY,
      })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await expect(send(staffFor(rescueId), rescueId, { message: '  ' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
    await expect(
      send(staffFor(rescueId), rescueId, { neededBy: '2026-02-30' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await expect(
      send(staffFor(rescueId), rescueId, { neededBy: '2020-01-01' })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(await rowCount('foster_requests')).toBe(0);
    expect(nats.published).toHaveLength(0);
  });

  it('lets only a recipient answer, and a new answer replaces the old one', async () => {
    const rescueId = await insertRescue();
    const recipient = await insertFoster(rescueId);
    const notMatching = await insertFoster(rescueId, { species: ['dog'] });
    const otherRescueFoster = await insertFoster(await insertRescue());
    const { request } = await send(staffFor(rescueId), rescueId);
    const requestId = request?.requestId ?? '';

    for (const outsider of [notMatching, otherRescueFoster, randomUUID()]) {
      await expect(answer(outsider, requestId)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    }
    expect(await rowCount('foster_request_responses')).toBe(0);

    await answer(recipient, requestId, CAN_TAKE, 'Friday is fine');
    const changed = await answer(recipient, requestId, CANNOT, 'Sorry, plans changed');

    expect(changed.response).toMatchObject({ userId: recipient, answer: CANNOT });
    expect(await rowCount('foster_request_responses')).toBe(1);
    await expect(
      answer(recipient, requestId, RescueV1.FosterRequestAnswer.FOSTER_REQUEST_ANSWER_UNSPECIFIED)
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await expect(answer(recipient, randomUUID())).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('shows staff every reply in time order, and a recipient only their own', async () => {
    const rescueId = await insertRescue();
    const first = await insertFoster(rescueId);
    const second = await insertFoster(rescueId);
    const third = await insertFoster(rescueId);
    const staff = staffFor(rescueId);
    const { request } = await send(staff, rescueId);
    const requestId = request?.requestId ?? '';

    await answer(second, requestId, CAN_TAKE);
    await answer(third, requestId, CANNOT, 'Away that week');
    await answer(first, requestId, CAN_TAKE);
    // Changing an answer moves it to the back: ordered by when it was given.
    await answer(second, requestId, CANNOT);

    const seen = await getFosterRequest(deps(), staff, { requestId });
    expect(seen.request?.responses.map(r => r.userId)).toEqual([third, first, second]);
    const listed = await listFosterRequests(deps(), staff, {
      rescueId,
      statusFilter: RescueV1.FosterRequestStatus.FOSTER_REQUEST_STATUS_UNSPECIFIED,
    });
    expect(listed.requests[0]?.responses.map(r => r.userId)).toEqual([third, first, second]);

    const own = await getFosterRequest(deps(), asUser(third), { requestId });
    expect(own.request?.message).toBe(MESSAGE);
    expect(own.request?.responses.map(r => r.userId)).toEqual([third]);
    await expect(
      getFosterRequest(deps(), asUser(await insertFoster(rescueId, { species: ['dog'] })), {
        requestId,
      })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('keeps another rescue’s staff from reading, listing or closing a request', async () => {
    const rescueId = await insertRescue();
    const otherRescueId = await insertRescue();
    const { request } = await send(staffFor(rescueId), rescueId);
    const requestId = request?.requestId ?? '';
    const outsider = staffFor(otherRescueId);

    // Another rescue's staff are told the request does not exist, same as for a missing id.
    await expect(getFosterRequest(deps(), outsider, { requestId })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(
      listFosterRequests(deps(), outsider, {
        rescueId,
        statusFilter: RescueV1.FosterRequestStatus.FOSTER_REQUEST_STATUS_UNSPECIFIED,
      })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await expect(
      closeFosterRequest(deps(), outsider, { requestId, status: CANCELLED })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const stillOpen = await getFosterRequest(deps(), staffFor(rescueId), { requestId });
    expect(stillOpen.request?.status).toBe(OPEN);
  });

  it('closes a request once, stops answers, and filters the list by status', async () => {
    const rescueId = await insertRescue();
    const foster = await insertFoster(rescueId);
    const staff = staffFor(rescueId);
    const { request } = await send(staff, rescueId);
    const requestId = request?.requestId ?? '';
    await send(staff, rescueId);

    const closed = await closeFosterRequest(deps(), staff, { requestId, status: FILLED });

    expect(closed.request).toMatchObject({ status: FILLED });
    expect(closed.request?.closedAt).toBeTruthy();
    await expect(answer(foster, requestId)).rejects.toMatchObject({
      code: 'FAILED_PRECONDITION',
    });
    await expect(
      closeFosterRequest(deps(), staff, { requestId, status: CANCELLED })
    ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' });
    await expect(
      closeFosterRequest(deps(), staff, { requestId, status: OPEN })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    const open = await listFosterRequests(deps(), staff, { rescueId, statusFilter: OPEN });
    const filled = await listFosterRequests(deps(), staff, { rescueId, statusFilter: FILLED });
    expect(open.requests).toHaveLength(1);
    expect(filled.requests.map(r => r.requestId)).toEqual([requestId]);
  });

  it('tells the other fosters who offered that a filled request is no longer needed', async () => {
    const rescueId = await insertRescue();
    const assigned = await insertFoster(rescueId);
    const otherOffer = await insertFoster(rescueId);
    const declined = await insertFoster(rescueId);
    const silent = await insertFoster(rescueId);
    const staff = staffFor(rescueId);
    const petId = randomUUID();
    const { request } = await send(staff, rescueId, { petId });
    const requestId = request?.requestId ?? '';
    await answer(assigned, requestId, CAN_TAKE);
    await answer(otherOffer, requestId, CAN_TAKE);
    await answer(declined, requestId, CANNOT);
    // Assign: the placement is created first, then the request is closed as filled.
    await db.pool.query(
      `INSERT INTO foster_placements (placement_id, rescue_id, pet_id, foster_user_id, start_date)
       VALUES ($1, $2, $3, $4, now())`,
      [randomUUID(), rescueId, petId, assigned]
    );

    await closeFosterRequest(deps(), staff, { requestId, status: FILLED });

    const filled = publishedOn('rescue.fosterRequestFilled');
    expect(filled).toHaveLength(1);
    expect(filled[0]?.id).toBe(`rescue.fosterRequestFilled.${requestId}`);
    expect(filled[0]?.payload).toMatchObject({
      requestId,
      rescueId,
      petId,
      notifyUserIds: [otherOffer],
    });
    expect(filled[0]?.payload.notifyUserIds).not.toContain(silent);
  });

  it('publishes no filled event when a request is cancelled or nobody else offered', async () => {
    const rescueId = await insertRescue();
    const foster = await insertFoster(rescueId);
    const staff = staffFor(rescueId);
    const petId = randomUUID();
    const cancelled = await send(staff, rescueId);
    const filled = await send(staff, rescueId, { petId });
    await answer(foster, cancelled.request?.requestId ?? '', CAN_TAKE);
    await answer(foster, filled.request?.requestId ?? '', CAN_TAKE);
    await db.pool.query(
      `INSERT INTO foster_placements (placement_id, rescue_id, pet_id, foster_user_id, start_date)
       VALUES ($1, $2, $3, $4, now())`,
      [randomUUID(), rescueId, petId, foster]
    );

    await closeFosterRequest(deps(), staff, {
      requestId: cancelled.request?.requestId ?? '',
      status: CANCELLED,
    });
    await closeFosterRequest(deps(), staff, {
      requestId: filled.request?.requestId ?? '',
      status: FILLED,
    });

    expect(publishedOn('rescue.fosterRequestFilled')).toHaveLength(0);
  });

  it('limits a rescue to 5 requests a day, even when sent at the same moment', async () => {
    const rescueId = await insertRescue();
    await insertFoster(rescueId);
    const staff = staffFor(rescueId);

    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () => send(staff, rescueId))
    );

    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(5);
    const refused = results.filter(r => r.status === 'rejected');
    expect(refused).toHaveLength(3);
    expect(
      refused.every(r => (r as PromiseRejectedResult).reason.code === 'FAILED_PRECONDITION')
    ).toBe(true);
    expect(await rowCount('foster_requests')).toBe(5);
    expect(publishedOn('rescue.actionTaken')).toHaveLength(5);

    // Another rescue is not affected, and a request older than a day stops counting.
    const otherRescueId = await insertRescue();
    await expect(send(staffFor(otherRescueId), otherRescueId)).resolves.toBeDefined();
    await db.pool.query(
      `UPDATE foster_requests SET created_at = now() - interval '25 hours' WHERE rescue_id = $1`,
      [rescueId]
    );
    await expect(send(staff, rescueId)).resolves.toBeDefined();
  });

  it('skips a foster who has already been sent 2 requests today', async () => {
    const rescueId = await insertRescue();
    const busy = await insertFoster(rescueId);
    const fresh = await insertFoster(rescueId);
    const staff = staffFor(rescueId);
    // Two requests that only the busy foster matches (the other takes dogs only for now).
    await db.pool.query(`UPDATE foster_profiles SET species = '{dog}' WHERE user_id = $1`, [fresh]);
    await send(staff, rescueId);
    await send(staff, rescueId);
    await db.pool.query(`UPDATE foster_profiles SET species = '{cat}' WHERE user_id = $1`, [fresh]);

    const { request } = await send(staff, rescueId);

    const recipients = await db.pool.query(
      'SELECT user_id FROM foster_request_recipients WHERE request_id = $1',
      [request?.requestId]
    );
    expect(recipients.rows.map(r => r.user_id)).toEqual([fresh]);
    expect(busy).not.toBe(fresh);
  });

  it('stops a foster whose profile was removed from reading or answering an open request', async () => {
    const rescueId = await insertRescue();
    const removed = await insertFoster(rescueId);
    const kept = await insertFoster(rescueId);
    const { request } = await send(staffFor(rescueId), rescueId);
    const requestId = request?.requestId ?? '';
    await answer(removed, requestId);
    await db.pool.query('DELETE FROM foster_profiles WHERE user_id = $1', [removed]);

    await expect(getFosterRequest(deps(), asUser(removed), { requestId })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(answer(removed, requestId, CANNOT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(answer(kept, requestId)).resolves.toBeDefined();
  });

  it('keeps the 2-a-day limit per foster even when different rescues broadcast at the same moment', async () => {
    const shared = randomUUID();
    const rescueIds = await Promise.all(Array.from({ length: 6 }, insertRescue));
    for (const rescueId of rescueIds) {
      await db.pool.query(
        `INSERT INTO foster_profiles (rescue_id, user_id, status, capacity, species, sizes)
         VALUES ($1, $2, 'available', 2, '{cat}', '{small}')`,
        [rescueId, shared]
      );
    }

    await Promise.all(rescueIds.map(rescueId => send(staffFor(rescueId), rescueId)));

    const sent = await db.pool.query(
      'SELECT count(*)::int AS n FROM foster_request_recipients WHERE user_id = $1',
      [shared]
    );
    expect(sent.rows[0].n).toBe(2);
    const events = publishedOn('rescue.fosterRequestSent');
    expect(events).toHaveLength(2);
  });

  it('publishes and stores nothing when the write fails', async () => {
    const missingRescueId = randomUUID();
    const foster = randomUUID();

    await expect(send(staffFor(missingRescueId), missingRescueId)).rejects.toBeDefined();

    expect(foster).toBeDefined();
    expect(await rowCount('foster_requests')).toBe(0);
    expect(await rowCount('foster_request_recipients')).toBe(0);
    expect(await rowCount('event_outbox')).toBe(0);
    expect(nats.published).toHaveLength(0);
  });

  it('is removed by GDPR erasure of a foster or a staff member, and only theirs', async () => {
    const rescueId = await insertRescue();
    const erased = await insertFoster(rescueId);
    const kept = await insertFoster(rescueId);
    const staff = staffFor(rescueId);
    const { request } = await send(staff, rescueId);
    const requestId = request?.requestId ?? '';
    await answer(erased, requestId, CAN_TAKE, 'private note');
    await answer(kept, requestId, CANNOT);

    const erase = async (userId: string) => {
      const client = await db.pool.connect();
      try {
        await eraseRescue(client, {
          userId,
          correlationId: 'corr-1',
          requestedAt: '2026-06-15T00:00:00Z',
        });
      } finally {
        client.release();
      }
    };
    await erase(erased);
    const afterFoster = await getFosterRequest(deps(), staff, { requestId });
    expect(afterFoster.request?.responses.map(r => r.userId)).toEqual([kept]);
    expect(afterFoster.request?.recipientCount).toBe(1);

    await erase(staff.userId);
    const afterStaff = await db.pool.query(
      'SELECT created_by FROM foster_requests WHERE request_id = $1',
      [requestId]
    );
    expect(afterStaff.rows[0].created_by).toBeNull();
  });
});
