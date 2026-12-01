// Donate-link click counting (ADS-1469).
//
// recordDonationClick is public and anonymous. It stores nothing about the
// visitor: only a per-rescue, per-UTC-day, per-source counter is incremented
// (see migration 017). It is deliberately not audited: a click is not a state
// change a reviewer would reconstruct, and publishing an event per anonymous
// click would turn the audit table into a click log.
//
// getDonationClickCounts is the read side for the rescue Analytics page,
// gated like the rest of that page's data (applications.read, scoped to the
// caller's own rescue by the principal). It is not gated on reports.read.rescue:
// no auth migration grants that permission to any role, so requiring it 403s
// every non-super_admin caller.

import { requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { APPLICATIONS_VIEW } from '@adopt-dont-shop/lib.types';
import {
  RescueV1,
  type GetDonationClickCountsRequest,
  type GetDonationClickCountsResponse,
  type RecordDonationClickRequest,
  type RecordDonationClickResponse,
} from '@adopt-dont-shop/proto';

import { HandlerError, type HandlerDeps } from './handlers.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// Stored values, matching the CHECK on donation_click_counts.source.
const SOURCE_TO_DB: Readonly<Record<number, string>> = {
  [RescueV1.DonationClickSource.DONATION_CLICK_SOURCE_RESCUE_PROFILE]: 'rescue_profile',
  [RescueV1.DonationClickSource.DONATION_CLICK_SOURCE_PET_PAGE]: 'pet_page',
};

const isRealCalendarDate = (value: string): boolean =>
  ISO_DATE_PATTERN.test(value) &&
  new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

export async function recordDonationClick(
  deps: HandlerDeps,
  _principal: Principal | null,
  req: RecordDonationClickRequest
): Promise<RecordDonationClickResponse> {
  const source = SOURCE_TO_DB[req.source];
  if (!UUID_PATTERN.test(req.rescueId) || source === undefined) {
    throw new HandlerError('INVALID_ARGUMENT', 'a valid rescue_id and source are required');
  }

  // One statement: the SELECT yields a row only for a live rescue that has a
  // donation link, so an unknown, deleted or link-less rescue inserts nothing
  // and the caller cannot tell the difference.
  await deps.pool.query(
    `INSERT INTO rescue.donation_click_counts (rescue_id, click_date, source, click_count)
     SELECT rescue_id, (now() AT TIME ZONE 'UTC')::date, $2, 1
       FROM rescue.rescues
      WHERE rescue_id = $1::uuid AND deleted_at IS NULL AND donation_url IS NOT NULL
     ON CONFLICT (rescue_id, click_date, source)
     DO UPDATE SET click_count = rescue.donation_click_counts.click_count + 1`,
    [req.rescueId, source]
  );
  return {};
}

type CountRow = {
  donation_link_set: boolean;
  rescue_profile: string;
  pet_page: string;
};

export async function getDonationClickCounts(
  deps: HandlerDeps,
  principal: Principal | null,
  req: GetDonationClickCountsRequest
): Promise<GetDonationClickCountsResponse> {
  if (!principal?.userId) {
    throw new HandlerError('UNAUTHENTICATED', 'authentication required');
  }
  const { rescueId } = principal;
  if (!rescueId || !requirePermission(principal, APPLICATIONS_VIEW, { rescueId })) {
    throw new HandlerError('PERMISSION_DENIED', `'${APPLICATIONS_VIEW}' required for this rescue`);
  }
  if (
    !isRealCalendarDate(req.startDate) ||
    !isRealCalendarDate(req.endDate) ||
    req.startDate > req.endDate
  ) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      'start_date and end_date must be YYYY-MM-DD with start_date on or before end_date'
    );
  }

  const { rows } = await deps.pool.query<CountRow>(
    `SELECT r.donation_url IS NOT NULL AS donation_link_set,
            COALESCE(SUM(c.click_count) FILTER (WHERE c.source = 'rescue_profile'), 0)::text
              AS rescue_profile,
            COALESCE(SUM(c.click_count) FILTER (WHERE c.source = 'pet_page'), 0)::text
              AS pet_page
       FROM rescue.rescues r
       LEFT JOIN rescue.donation_click_counts c
         ON c.rescue_id = r.rescue_id AND c.click_date BETWEEN $2::date AND $3::date
      WHERE r.rescue_id = $1::uuid AND r.deleted_at IS NULL
      GROUP BY r.donation_url`,
    [rescueId, req.startDate, req.endDate]
  );
  const row = rows[0];
  if (!row) {
    throw new HandlerError('NOT_FOUND', 'rescue not found');
  }

  const rescueProfile = Number.parseInt(row.rescue_profile, 10);
  const petPage = Number.parseInt(row.pet_page, 10);
  return {
    donationLinkSet: row.donation_link_set,
    total: rescueProfile + petPage,
    rescueProfile,
    petPage,
  };
}
