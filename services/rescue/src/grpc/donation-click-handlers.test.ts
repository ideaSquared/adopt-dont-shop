import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';

import {
  APPLICATIONS_VIEW,
  FOSTER_READ,
  RESCUE_SETTINGS_VIEW,
  type Permission,
  type RescueId,
} from '@adopt-dont-shop/lib.types';
import { RescueV1 } from '@adopt-dont-shop/proto';
import { makeNatsDouble, testPrincipal } from '@adopt-dont-shop/test-utils';

import { getDonationClickCounts, recordDonationClick } from './donation-click-handlers.js';
import type { HandlerDeps } from './handlers.js';

const RESCUE_ID = '3f1f1a52-6d0c-4a3b-9a3e-0d8c8d0b6a11' as RescueId;
const OTHER_RESCUE_ID = '9b3c7c10-1c7e-4a5e-8f55-6c1f3a2b4d22' as RescueId;

const PET_PAGE = RescueV1.DonationClickSource.DONATION_CLICK_SOURCE_PET_PAGE;
const RESCUE_PROFILE = RescueV1.DonationClickSource.DONATION_CLICK_SOURCE_RESCUE_PROFILE;
const UNSPECIFIED = RescueV1.DonationClickSource.DONATION_CLICK_SOURCE_UNSPECIFIED;

const makeDeps = (rows: unknown[] = []) => {
  const query = vi.fn().mockResolvedValue({ rows, rowCount: rows.length });
  const nats = makeNatsDouble();
  const deps = { pool: { query } as unknown as Pool, nats } as unknown as HandlerDeps;
  return { deps, query, nats };
};

// What the gateway stamps for a rescue manager: the rescue_staff role's seeded
// grants (auth migrations 016 and 034, none of which grants 'reports.read.rescue')
// plus the rescueId it resolves from the staff membership.
const SEEDED_RESCUE_STAFF_PERMISSIONS: Permission[] = [
  'pets.read',
  APPLICATIONS_VIEW,
  RESCUE_SETTINGS_VIEW,
  FOSTER_READ,
];

const staff = (overrides: { permissions?: Permission[]; rescueId?: RescueId | undefined } = {}) =>
  testPrincipal({
    roles: ['rescue_staff'],
    permissions: overrides.permissions ?? SEEDED_RESCUE_STAFF_PERMISSIONS,
    rescueId: 'rescueId' in overrides ? overrides.rescueId : RESCUE_ID,
  });

const RANGE = { startDate: '2026-11-01', endDate: '2026-11-30' };

describe('recordDonationClick', () => {
  it('counts a click for a valid rescue and source without needing a caller identity', async () => {
    const { deps, query } = makeDeps();

    const res = await recordDonationClick(deps, null, { rescueId: RESCUE_ID, source: PET_PAGE });

    expect(res).toEqual({});
    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('INSERT INTO rescue.donation_click_counts');
    expect(sql).toContain('ON CONFLICT');
    expect(params).toEqual([RESCUE_ID, 'pet_page']);
  });

  it('maps the rescue profile source to its stored value', async () => {
    const { deps, query } = makeDeps();

    await recordDonationClick(deps, null, { rescueId: RESCUE_ID, source: RESCUE_PROFILE });

    expect((query.mock.calls[0] as [string, unknown[]])[1]).toEqual([RESCUE_ID, 'rescue_profile']);
  });

  it('only counts for a live rescue that has a donation link set', async () => {
    const { deps, query } = makeDeps();

    await recordDonationClick(deps, null, { rescueId: RESCUE_ID, source: PET_PAGE });

    const [sql] = query.mock.calls[0] as [string];
    expect(sql).toContain('deleted_at IS NULL');
    expect(sql).toContain('donation_url IS NOT NULL');
  });

  it('answers the same way when no rescue row matched, so it does not reveal which rescues exist', async () => {
    const { deps } = makeDeps([]);

    await expect(
      recordDonationClick(deps, null, { rescueId: OTHER_RESCUE_ID, source: PET_PAGE })
    ).resolves.toEqual({});
  });

  it('does not emit an audit event, since a public click is not a forensic state change', async () => {
    const { deps, nats } = makeDeps();

    await recordDonationClick(deps, null, { rescueId: RESCUE_ID, source: PET_PAGE });

    expect(nats.publishSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['a malformed rescue id', 'not-a-uuid', PET_PAGE],
    ['an empty rescue id', '', PET_PAGE],
    ['an unspecified source', RESCUE_ID, UNSPECIFIED],
  ])('rejects %s without touching the database', async (_label, rescueId, source) => {
    const { deps, query } = makeDeps();

    await expect(recordDonationClick(deps, null, { rescueId, source })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
    expect(query).not.toHaveBeenCalled();
  });
});

describe('getDonationClickCounts', () => {
  const COUNT_ROW = { donation_link_set: true, rescue_profile: '4', pet_page: '9' };

  it('returns the totals for the caller own rescue over the date range', async () => {
    const { deps, query } = makeDeps([COUNT_ROW]);

    const res = await getDonationClickCounts(deps, staff(), RANGE);

    expect(res).toEqual({ donationLinkSet: true, total: 13, rescueProfile: 4, petPage: 9 });
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('rescue.donation_click_counts');
    expect(params).toEqual([RESCUE_ID, '2026-11-01', '2026-11-30']);
  });

  it('reports zero clicks and an unset link for a rescue with neither', async () => {
    const { deps } = makeDeps([{ donation_link_set: false, rescue_profile: '0', pet_page: '0' }]);

    const res = await getDonationClickCounts(deps, staff(), RANGE);

    expect(res).toEqual({ donationLinkSet: false, total: 0, rescueProfile: 0, petPage: 0 });
  });

  it('lets a super admin bound to a rescue read it', async () => {
    const { deps } = makeDeps([COUNT_ROW]);
    const admin = testPrincipal({ roles: ['super_admin'], permissions: [], rescueId: RESCUE_ID });

    await expect(getDonationClickCounts(deps, admin, RANGE)).resolves.toMatchObject({ total: 13 });
  });

  it('rejects an unauthenticated caller', async () => {
    const { deps } = makeDeps([COUNT_ROW]);

    await expect(getDonationClickCounts(deps, null, RANGE)).rejects.toMatchObject({
      code: 'UNAUTHENTICATED',
    });
  });

  it('lets a rescue manager carrying only the seeded rescue_staff permissions read their rescue', async () => {
    const { deps } = makeDeps([COUNT_ROW]);

    await expect(getDonationClickCounts(deps, staff(), RANGE)).resolves.toMatchObject({
      total: 13,
    });
  });

  it('reads the rescue of the principal, never one named by the caller', async () => {
    const { deps, query } = makeDeps([COUNT_ROW]);

    await getDonationClickCounts(deps, staff({ rescueId: OTHER_RESCUE_ID }), RANGE);

    expect((query.mock.calls[0] as [string, unknown[]])[1]).toEqual([
      OTHER_RESCUE_ID,
      '2026-11-01',
      '2026-11-30',
    ]);
  });

  it('rejects a caller without the applications read permission', async () => {
    const { deps, query } = makeDeps([COUNT_ROW]);

    await expect(
      getDonationClickCounts(deps, staff({ permissions: [] }), RANGE)
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(query).not.toHaveBeenCalled();
  });

  it('rejects a caller who is not bound to a rescue', async () => {
    const { deps, query } = makeDeps([COUNT_ROW]);

    await expect(
      getDonationClickCounts(deps, staff({ rescueId: undefined }), RANGE)
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(query).not.toHaveBeenCalled();
  });

  it('answers NOT_FOUND when the caller rescue no longer exists', async () => {
    const { deps } = makeDeps([]);

    await expect(getDonationClickCounts(deps, staff(), RANGE)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it.each([
    ['a missing start date', '', '2026-11-30'],
    ['a malformed end date', '2026-11-01', '30/11/2026'],
    ['an impossible calendar date', '2026-02-31', '2026-03-05'],
    ['an end before the start', '2026-11-30', '2026-11-01'],
  ])('rejects %s', async (_label, startDate, endDate) => {
    const { deps, query } = makeDeps([COUNT_ROW]);

    await expect(
      getDonationClickCounts(deps, staff(), { startDate, endDate })
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(query).not.toHaveBeenCalled();
  });
});
