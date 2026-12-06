// NATS → gateway membership-cache invalidation (ENG-1508).
//
// authenticate.ts memoises each rescue-staff user's rescueId for minutes, and
// service handlers authorise on the stamped principal.rescueId without
// re-checking membership. service.rescue publishes rescue.staffMemberRemoved
// after the removal commits; this drops the user's cached entry so their next
// request re-resolves membership (NOT_FOUND → no x-rescue-id). It does the same
// for rescue.staffMemberUpdated, which is published when a member is promoted to
// or demoted from rescue admin (#2451), so the admin permissions follow at once.
//
// Every replica must see the event (each holds its own in-process cache), so
// each gets its own deliverNew durable, same as auth-subscriber.ts.

import { randomUUID } from 'node:crypto';

import type { NatsConnection } from 'nats';

import { subscribe, type SubscriptionHandle } from '@adopt-dont-shop/events';

import { invalidateRescueIdCache } from '../middleware/authenticate.js';
import { type ServiceLogger } from '../logger.js';

const REPLICA_ID = randomUUID();

// The durable name is fresh each boot, so JetStream drops it once the process
// has been gone this long instead of keeping every old replica's consumer.
const INACTIVE_THRESHOLD_MS = 60 * 60_000;

export type RegisterRescueMembershipSubscribersOptions = {
  nats: NatsConnection;
  logger: ServiceLogger;
};

// Mirrors what service.rescue publishes for both subjects (staff-foster-handlers.ts).
type StaffMemberRemovedPayload = {
  staffMemberId: string;
  rescueId: string;
  userId: string;
};

// Removal drops the rescue scope; an update (a title change, a promotion or a demotion)
// can change the admin flag. Either way the cached membership must be re-read.
const MEMBERSHIP_SUBJECTS = ['rescue.staffMemberRemoved', 'rescue.staffMemberUpdated'] as const;

export const registerRescueMembershipSubscribers = (
  opts: RegisterRescueMembershipSubscribersOptions
): SubscriptionHandle[] => {
  const { nats, logger } = opts;

  return MEMBERSHIP_SUBJECTS.map(subject =>
    subscribe<StaffMemberRemovedPayload>(
      nats,
      {
        subject,
        durable: `gw-rescue-membership-${subject.replace(/\./g, '-')}-${REPLICA_ID}`,
        deliverNew: true,
        inactiveThresholdMs: INACTIVE_THRESHOLD_MS,
        onError: (err, ctx) => {
          logger.error('rescue membership subscriber failed', { subject: ctx.subject }, err);
        },
      },
      payload => {
        invalidateRescueIdCache(payload.userId);
        logger.info('rescue membership cache invalidated', { userId: payload.userId });
      }
    )
  );
};
