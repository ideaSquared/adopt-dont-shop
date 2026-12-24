// Cross-service NATS subscribers — the translation layer between
// upstream domain events (applications.submitted, applications.approved,
// applications.rejected) and the user-facing notification rows the
// gRPC layer also creates.
//
// Discipline:
//
//   - Each handler invokes createNotification with the SYSTEM_PRINCIPAL
//     so the permission gate short-circuits. No new SQL paths — every
//     notification still goes through the canonical handler.
//   - @adopt-dont-shop/events.subscribe wraps each callback with the
//     CAD-#4 poison-pill protection: handler exceptions are reported
//     via onError, the loop continues, malformed JSON is a clean skip.
//   - Subscribers share a NATS queue group ('notifications-workers')
//     so horizontally-scaled replicas share work — only one replica
//     receives each event copy.
//   - registerSubscribers returns the Subscription handles so callers
//     can drain them explicitly if needed; the index.ts shutdown path
//     drains the whole NatsConnection which handles this transitively.
//
// Idempotency note: this commit does NOT dedupe by event id. Phase 1.4b
// adds a processed_events(event_id PK) table so the same upstream event
// redelivered (network retry, JetStream replay) doesn't create two
// notification rows. For now the canonical handler's INSERT generates
// a fresh notification_id per call.

import { status as GrpcStatus } from '@grpc/grpc-js';
import type { NatsConnection } from 'nats';

import { subscribe, type SubscriptionHandle } from '@adopt-dont-shop/events';

import { AuthV1, NotificationsV1, type CreateNotificationRequest } from '@adopt-dont-shop/proto';

import type { AuthUserClient } from '../grpc/auth-client.js';
import { createNotification, type HandlerDeps } from '../grpc/handlers.js';
import type { PetsFavoritersClient } from '../grpc/pets-client.js';
import type { RescueStaffClient } from '../grpc/rescue-client.js';

import type {
  ApplicationAdoptedEvent,
  ApplicationAgreementReadyEvent,
  ApplicationAgreementSignedEvent,
  ApplicationApprovedEvent,
  ApplicationCheckInDueEvent,
  ApplicationCheckInStrugglingEvent,
  ApplicationHomeVisitCompletedEvent,
  ApplicationHomeVisitScheduledEvent,
  ApplicationRejectedEvent,
  ApplicationReferenceRequestExpiredEvent,
  ApplicationStaffNudgeDueEvent,
  ApplicationVisitReminderDueEvent,
  ApplicationSubmittedEvent,
  ApplicationWaitlistInvitedEvent,
  AuthAccountDeletionRequestedEvent,
  AuthRescueRegistrationAttemptedEvent,
  AuthRoleAssignedEvent,
  AuthUserInvitedEvent,
  AuthUserLoggedInEvent,
  ChatMessageCreatedEvent,
  PetDeletedEvent,
  PetStatusChangedEvent,
  RecruitmentApplicationDecidedEvent,
  RecruitmentApplicationSubmittedEvent,
  RescueFosterRequestFilledEvent,
  RescueFosterRequestSentEvent,
  RescueRejectedEvent,
  RescueStaffInvitationCancelledEvent,
  RescueVerifiedEvent,
} from './event-types.js';
import { SYSTEM_PRINCIPAL } from './system-principal.js';
import { registerAuthEmailSubscribers, type AuthEmailConfig } from './auth-emails.js';
import { type ServiceLogger } from '../logger.js';

export type RegisterSubscribersOptions = {
  nats: NatsConnection;
  deps: HandlerDeps;
  logger: ServiceLogger;
  // Cross-service clients for recipient discovery. Optional — when a
  // client is absent (its gRPC URL isn't configured) the corresponding
  // fan-out no-ops gracefully, exactly like Broadcast degrades without
  // authGrpcUrl. The wire path stays subscribed either way.
  petsClient?: PetsFavoritersClient;
  rescueClient?: RescueStaffClient;
  // Reads the recipient's account state. Required by the applications.checkInDue
  // subscriber, which sends nothing when it cannot confirm the adopter's account
  // is still active.
  authClient?: AuthUserClient;
  // Client app origin (FRONTEND_URL) for links in notifications and their
  // emails. Required by the applications.waitlistInvited subscriber.
  frontendUrl?: string;
  // When set, also sends the verification and password-reset emails.
  authEmail?: AuthEmailConfig;
};

// Durable-consumer name prefix so multiple replicas of service.notifications
// share work — all replicas bind the SAME durable per subject, so JetStream
// delivers each message to exactly one of them. The string is part of the
// deployment contract; changing it elsewhere means duplicate handling during
// the rollover. One durable per subject (subject dots → dashes) keeps each
// subscriber's redelivery cursor independent.
const DURABLE_PREFIX = 'notifications-workers';

const durableFor = (subject: string): string => `${DURABLE_PREFIX}-${subject.replace(/\./g, '-')}`;

// Build the dedup options for a delivered event. `meta.id` is the
// publisher's envelope id; the subject scopes the claim so lifecycle
// events that reuse an aggregate id (applications.* publish every state
// under the application id) don't collide. When a publisher omits the id
// we cannot dedupe — fall back to always-create rather than silently
// dropping a notification.
const dedupFor = (
  subject: string,
  meta: { id?: string }
): { dedup: { consumer: string; eventId: string } } | undefined =>
  meta.id ? { dedup: { consumer: subject, eventId: meta.id } } : undefined;

// Per-recipient dedup key for fan-out subjects (one event → N rows). The
// recipient is appended to the event id so the first recipient's claim
// doesn't suppress everyone else's notification. Mirrors the chat handler's
// inline `${meta.id}:${userId}` key.
const perRecipientDedup = (
  subject: string,
  meta: { id?: string },
  recipientUserId: string
): { dedup: { consumer: string; eventId: string } } | undefined =>
  meta.id ? { dedup: { consumer: subject, eventId: `${meta.id}:${recipientUserId}` } } : undefined;

// A simple-event route descriptor: a subject paired with the pure
// translator that turns its payload into a CreateNotificationRequest.
// `defineRoute` captures the payload type T per row so each `build` stays
// strongly typed to its own event shape (no `any`, no widening). The
// generic registrar below consumes these uniformly.
type SimpleEventRoute = {
  subject: string;
  register: (ctx: SimpleRouteContext) => SubscriptionHandle;
};

type SimpleRouteContext = {
  nats: NatsConnection;
  deps: HandlerDeps;
  onError: (err: unknown, ctx: { subject: string }) => void;
};

const defineRoute = <TPayload>(
  subject: string,
  build: (payload: TPayload) => CreateNotificationRequest
): SimpleEventRoute => ({
  subject,
  register: ({ nats, deps, onError }) =>
    subscribe<TPayload>(
      nats,
      { subject, durable: durableFor(subject), onError },
      async (payload, meta) => {
        await createNotification(deps, SYSTEM_PRINCIPAL, build(payload), dedupFor(subject, meta));
      }
    ),
});

// The table itself (SIMPLE_EVENT_ROUTES) is declared at the bottom of
// the file, after the build* translators it references — those are
// `const` declarations and so live in the temporal dead zone until then.
// registerSubscribers only READS the table at call time, by which point
// the module is fully initialised, so its forward reference is safe.

export const registerSubscribers = (opts: RegisterSubscribersOptions): SubscriptionHandle[] => {
  const { nats, deps, logger, petsClient, rescueClient, authClient, frontendUrl, authEmail } = opts;

  const onError = (err: unknown, ctx: { subject: string }): void => {
    logger.error('subscriber handler failed', { subject: ctx.subject }, err);
  };

  const subscriptions: SubscriptionHandle[] = [];

  // Simple single-recipient events first — same order as the table.
  for (const route of SIMPLE_EVENT_ROUTES) {
    subscriptions.push(route.register({ nats, deps, onError }));
  }

  // auth.userRegistered / auth.passwordResetRequested / auth.emailChange* —
  // verification, reset and email-change emails, queued straight onto the
  // email worker (see auth-emails.ts).
  if (authEmail) {
    subscriptions.push(
      ...registerAuthEmailSubscribers({
        nats,
        pool: deps.pool,
        logger,
        config: authEmail,
        onError,
      })
    );
  }

  // auth.userInvited — see AuthUserInvitedEvent for why this stays
  // log-only: the invitee has no account yet, so there's no in-app
  // recipient, and emailing the redeem-invitation link needs frontend +
  // config pieces that don't exist yet. The email + token are PII/secret
  // — keep them out of operational logs, identifiers are enough to trace.
  subscriptions.push(
    subscribe<AuthUserInvitedEvent>(
      nats,
      { subject: 'auth.userInvited', durable: durableFor('auth.userInvited'), onError },
      async payload => {
        logger.info('auth.userInvited received', {
          userId: payload.userId,
          role: payload.role,
          sendInvitation: payload.sendInvitation,
        });
      }
    )
  );

  // pets.statusChanged — fan a pet_update notification out to every user
  // who FAVOURITED the pet. Recipient discovery is PetService.ListFavoriters
  // (a system-principal gRPC read). When the pets client isn't configured
  // the fan-out no-ops gracefully — the wire path stays subscribed either
  // way. pets.deleted stays log-only (no recipient derivable here).
  subscriptions.push(
    subscribe<PetStatusChangedEvent>(
      nats,
      { subject: 'pets.statusChanged', durable: durableFor('pets.statusChanged'), onError },
      async (payload, meta) => {
        if (!petsClient) {
          logger.warn('pets.statusChanged fan-out skipped — no PETS_GRPC_URL configured', {
            petId: payload.petId,
          });
          return;
        }
        const favouriters = await petsClient.listFavoriters(payload.petId);
        // Each favouriter gets one row; one recipient's failure must not
        // abort the rest (poison-pill protection — same as the chat handler).
        for (const userId of favouriters) {
          try {
            await createNotification(
              deps,
              SYSTEM_PRINCIPAL,
              buildPetStatusChangedCreate(payload, userId),
              perRecipientDedup('pets.statusChanged', meta, userId)
            );
          } catch (err) {
            logger.warn(
              'pets.statusChanged notification create failed',
              { petId: payload.petId, recipientUserId: userId },
              err
            );
          }
        }
      }
    )
  );

  subscriptions.push(
    subscribe<PetDeletedEvent>(
      nats,
      { subject: 'pets.deleted', durable: durableFor('pets.deleted'), onError },
      async payload => {
        logger.info('pets.deleted received', {
          petId: payload.petId,
          rescueId: payload.rescueId,
        });
      }
    )
  );

  // rescue.verified / rescue.rejected — fan a system-announcement
  // notification out to the rescue's staff. Recipient discovery is
  // RescueService.ListStaffMembers (a system-principal gRPC read); the
  // rescue name (for the body) comes from RescueService.Get. When the
  // rescue client isn't configured the fan-out no-ops gracefully.
  // rescue.staffInvited is not part of this staff fan-out: it carries an
  // email for a not-yet-user and is emailed by auth-emails.ts.
  subscriptions.push(
    subscribe<RescueVerifiedEvent>(
      nats,
      { subject: 'rescue.verified', durable: durableFor('rescue.verified'), onError },
      async (payload, meta) => {
        if (!rescueClient) {
          logger.warn('rescue.verified fan-out skipped — no RESCUE_GRPC_URL configured', {
            rescueId: payload.rescueId,
          });
          return;
        }
        const staff = await rescueClient.listStaffMembers(payload.rescueId);
        const rescueName = await rescueClient.getRescueName(payload.rescueId);
        for (const userId of staff) {
          try {
            await createNotification(
              deps,
              SYSTEM_PRINCIPAL,
              buildRescueVerifiedCreate(payload, rescueName, userId),
              perRecipientDedup('rescue.verified', meta, userId)
            );
          } catch (err) {
            logger.warn(
              'rescue.verified notification create failed',
              { rescueId: payload.rescueId, recipientUserId: userId },
              err
            );
          }
        }
      }
    )
  );

  subscriptions.push(
    subscribe<RescueRejectedEvent>(
      nats,
      { subject: 'rescue.rejected', durable: durableFor('rescue.rejected'), onError },
      async (payload, meta) => {
        if (!rescueClient) {
          logger.warn('rescue.rejected fan-out skipped — no RESCUE_GRPC_URL configured', {
            rescueId: payload.rescueId,
          });
          return;
        }
        const staff = await rescueClient.listStaffMembers(payload.rescueId);
        const rescueName = await rescueClient.getRescueName(payload.rescueId);
        for (const userId of staff) {
          try {
            await createNotification(
              deps,
              SYSTEM_PRINCIPAL,
              buildRescueRejectedCreate(payload, rescueName, userId),
              perRecipientDedup('rescue.rejected', meta, userId)
            );
          } catch (err) {
            logger.warn(
              'rescue.rejected notification create failed',
              { rescueId: payload.rescueId, recipientUserId: userId },
              err
            );
          }
        }
      }
    )
  );

  // applications.staffNudgeDue — fan a reminder notification out to the
  // rescue's staff (ADS-1463, AC #2). Same recipient-discovery / fail-open
  // shape as the rescue.verified / rescue.rejected fan-outs above: no
  // RescueService client configured means the fan-out no-ops rather than
  // throwing.
  subscriptions.push(
    subscribe<ApplicationStaffNudgeDueEvent>(
      nats,
      {
        subject: 'applications.staffNudgeDue',
        durable: durableFor('applications.staffNudgeDue'),
        onError,
      },
      async (payload, meta) => {
        if (!rescueClient) {
          logger.warn(
            'applications.staffNudgeDue fan-out skipped — no RESCUE_GRPC_URL configured',
            { applicationId: payload.applicationId }
          );
          return;
        }
        const staff = await rescueClient.listStaffMembers(payload.rescueId);
        // Unlike the rescue.* fan-outs, this event is the application's only
        // reminder: the producer has already stamped last_nudged_at and will
        // never send another. So after trying every recipient, a failure
        // throws, and JetStream redelivers; the per-recipient dedup keys make
        // the replay a no-op for recipients that already succeeded.
        let failed = 0;
        for (const userId of staff) {
          try {
            await createNotification(
              deps,
              SYSTEM_PRINCIPAL,
              buildApplicationStaffNudgeDueCreate(payload, userId),
              perRecipientDedup('applications.staffNudgeDue', meta, userId)
            );
          } catch (err) {
            failed += 1;
            logger.warn(
              'applications.staffNudgeDue notification create failed',
              { applicationId: payload.applicationId, recipientUserId: userId },
              err
            );
          }
        }
        if (failed > 0) {
          throw new Error('applications.staffNudgeDue: notification create failed for some staff');
        }
      }
    )
  );

  // applications.referenceRequestExpired — tell the rescue's staff a referee never answered
  // (#1938). Same shape as staffNudgeDue, and like it this is the staff's only prompt (the
  // producer stamped the request expired and never re-emits), so a failed recipient throws after
  // all were tried and JetStream redelivers; the per-recipient dedup keys make the replay a no-op
  // for the rest.
  subscriptions.push(
    subscribe<ApplicationReferenceRequestExpiredEvent>(
      nats,
      {
        subject: 'applications.referenceRequestExpired',
        durable: durableFor('applications.referenceRequestExpired'),
        onError,
      },
      async (payload, meta) => {
        if (!rescueClient) {
          logger.warn(
            'applications.referenceRequestExpired fan-out skipped — no RESCUE_GRPC_URL configured',
            { applicationId: payload.applicationId }
          );
          return;
        }
        const staff = await rescueClient.listStaffMembers(payload.rescueId);
        let failed = 0;
        for (const userId of staff) {
          try {
            await createNotification(
              deps,
              SYSTEM_PRINCIPAL,
              buildApplicationReferenceRequestExpiredCreate(payload, userId),
              perRecipientDedup('applications.referenceRequestExpired', meta, userId)
            );
          } catch (err) {
            failed += 1;
            logger.warn(
              'applications.referenceRequestExpired notification create failed',
              { applicationId: payload.applicationId, recipientUserId: userId },
              err
            );
          }
        }
        if (failed > 0) {
          throw new Error(
            'applications.referenceRequestExpired: notification create failed for some staff'
          );
        }
      }
    )
  );

  // applications.waitlistInvited — tell the invited adopter a spot opened. The
  // in-app row is email-worthy (application_status), so the email channel
  // adapter mails it too, gated by the same preferences. The pet name is
  // decoration: when the pets client is absent or the lookup fails the
  // notification still goes out with a generic title. Redelivery is a no-op
  // via the subject-scoped dedup claim.
  subscriptions.push(
    subscribe<ApplicationWaitlistInvitedEvent>(
      nats,
      {
        subject: 'applications.waitlistInvited',
        durable: durableFor('applications.waitlistInvited'),
        onError,
      },
      async (payload, meta) => {
        if (!payload.userId || !payload.petId || !formatInviteExpiry(payload.inviteExpiresAt)) {
          throw new Error('applications.waitlistInvited: malformed payload');
        }
        if (!frontendUrl) {
          logger.warn('applications.waitlistInvited skipped — no FRONTEND_URL configured', {
            petId: payload.petId,
          });
          return;
        }
        const petName = await petsClient?.getPetName(payload.petId).catch(() => null);
        await createNotification(
          deps,
          SYSTEM_PRINCIPAL,
          buildApplicationWaitlistInvitedCreate(payload, petName ?? null, frontendUrl),
          dedupFor('applications.waitlistInvited', meta)
        );
      }
    )
  );

  // applications.checkInDue — a post-adoption check-in fell due (#1907). The
  // adopter gets an in-app follow_up notification linking to the check-in
  // page; follow_up is email-worthy, so the email channel adapter also mails
  // it when their preferences allow. Nothing is sent to an adopter whose
  // account is gone (erased) or no longer active (deactivated, suspended or
  // withdrawn): without an auth client to check that, the event is skipped.
  // Redelivery is a no-op via the subject-scoped dedup claim.
  subscriptions.push(
    subscribe<ApplicationCheckInDueEvent>(
      nats,
      {
        subject: 'applications.checkInDue',
        durable: durableFor('applications.checkInDue'),
        onError,
      },
      async (payload, meta) => {
        if (!payload.checkInId || !payload.adopterId || !payload.applicationId) {
          throw new Error('applications.checkInDue: malformed payload');
        }
        if (!frontendUrl || !authClient) {
          logger.warn('applications.checkInDue skipped — FRONTEND_URL or AUTH_GRPC_URL missing', {
            applicationId: payload.applicationId,
          });
          return;
        }
        if (!(await isActiveAccount(authClient, payload.adopterId))) {
          logger.info('applications.checkInDue skipped — adopter account not active', {
            applicationId: payload.applicationId,
          });
          return;
        }
        const petName = payload.petId
          ? await petsClient?.getPetName(payload.petId).catch(() => null)
          : null;
        await createNotification(
          deps,
          SYSTEM_PRINCIPAL,
          buildApplicationCheckInDueCreate(payload, petName ?? null, frontendUrl),
          dedupFor('applications.checkInDue', meta)
        );
      }
    )
  );

  // applications.visitReminderDue — a visit is 24 hours away (#1933). The adopter and the
  // assigned checker each get an in-app notification; home_visit_scheduled is email-worthy and
  // gated by the application-updates preference, so the email channel adapter mails it when their
  // preferences allow. An account that is gone or no longer active is skipped. The producer has
  // already stamped the visit and will not send another, so a failed recipient throws after all
  // were tried and JetStream redelivers; the per-recipient dedup keys make the replay a no-op for
  // recipients that already succeeded.
  subscriptions.push(
    subscribe<ApplicationVisitReminderDueEvent>(
      nats,
      {
        subject: 'applications.visitReminderDue',
        durable: durableFor('applications.visitReminderDue'),
        onError,
      },
      async (payload, meta) => {
        if (!payload.visitId || !payload.adopterId || !formatVisitWhen(payload.scheduledAt)) {
          throw new Error('applications.visitReminderDue: malformed payload');
        }
        if (!authClient) {
          logger.warn('applications.visitReminderDue skipped — no AUTH_GRPC_URL configured', {
            applicationId: payload.applicationId,
          });
          return;
        }
        // The checker's reminder carries the video link, so it only goes to someone who is still
        // on the rescue's staff. Without a rescue client the staff list cannot be checked and the
        // checker is left out; the adopter is still reminded.
        const checkerId =
          payload.checkerUserId && payload.checkerUserId !== payload.adopterId
            ? payload.checkerUserId
            : null;
        let checkerIsStaff = false;
        let failed = 0;
        if (checkerId && rescueClient) {
          try {
            checkerIsStaff = (await rescueClient.listStaffMembers(payload.rescueId)).includes(
              checkerId
            );
          } catch (err) {
            failed += 1;
            logger.warn(
              'applications.visitReminderDue staff lookup failed',
              { applicationId: payload.applicationId },
              err
            );
          }
        } else if (checkerId) {
          logger.warn('applications.visitReminderDue checker skipped — no RESCUE_GRPC_URL', {
            applicationId: payload.applicationId,
          });
        }
        const recipients: Array<{ userId: string; role: 'adopter' | 'checker' }> = [
          { userId: payload.adopterId, role: 'adopter' },
          ...(checkerId && checkerIsStaff ? [{ userId: checkerId, role: 'checker' as const }] : []),
        ];
        for (const { userId, role } of recipients) {
          try {
            if (!(await isActiveAccount(authClient, userId))) {
              logger.info('applications.visitReminderDue skipped — account not active', {
                applicationId: payload.applicationId,
              });
              continue;
            }
            await createNotification(
              deps,
              SYSTEM_PRINCIPAL,
              buildApplicationVisitReminderDueCreate(payload, userId, role),
              perRecipientDedup('applications.visitReminderDue', meta, userId)
            );
          } catch (err) {
            failed += 1;
            logger.warn(
              'applications.visitReminderDue notification create failed',
              { applicationId: payload.applicationId, recipientUserId: userId },
              err
            );
          }
        }
        if (failed > 0) {
          throw new Error('applications.visitReminderDue: notification create failed');
        }
      }
    )
  );

  // applications.checkInStruggling — an adopter answered a check-in
  // "struggling" (#1909). Every staff member of that rescue gets a reminder so
  // the adoption shows up for attention. Same recipient discovery and fail-open
  // shape as staffNudgeDue, and like it this is the staff's only prompt, so a
  // failed recipient throws after all were tried and JetStream redelivers; the
  // per-recipient dedup keys make the replay a no-op for the rest.
  subscriptions.push(
    subscribe<ApplicationCheckInStrugglingEvent>(
      nats,
      {
        subject: 'applications.checkInStruggling',
        durable: durableFor('applications.checkInStruggling'),
        onError,
      },
      async (payload, meta) => {
        if (!rescueClient) {
          logger.warn(
            'applications.checkInStruggling fan-out skipped — no RESCUE_GRPC_URL configured',
            { applicationId: payload.applicationId }
          );
          return;
        }
        const staff = await rescueClient.listStaffMembers(payload.rescueId);
        let failed = 0;
        for (const userId of staff) {
          try {
            await createNotification(
              deps,
              SYSTEM_PRINCIPAL,
              buildApplicationCheckInStrugglingCreate(payload, userId),
              perRecipientDedup('applications.checkInStruggling', meta, userId)
            );
          } catch (err) {
            failed += 1;
            logger.warn(
              'applications.checkInStruggling notification create failed',
              { applicationId: payload.applicationId, recipientUserId: userId },
              err
            );
          }
        }
        if (failed > 0) {
          throw new Error(
            'applications.checkInStruggling: notification create failed for some staff'
          );
        }
      }
    )
  );

  // applications.agreementReady — an approval for a rescue that requires a signed adoption
  // agreement (#1957). Tells the adopter to sign. Fixed text, ids only; redelivery is a no-op via
  // the subject-scoped dedup claim. Without FRONTEND_URL the notification still goes out, just
  // without a link. applications.approved is untouched: rescues without agreements never emit this.
  subscriptions.push(
    subscribe<ApplicationAgreementReadyEvent>(
      nats,
      {
        subject: 'applications.agreementReady',
        durable: durableFor('applications.agreementReady'),
        onError,
      },
      async (payload, meta) => {
        if (!payload.adopterId || !payload.applicationId) {
          throw new Error('applications.agreementReady: malformed payload');
        }
        await createNotification(
          deps,
          SYSTEM_PRINCIPAL,
          buildApplicationAgreementReadyCreate(payload, frontendUrl),
          dedupFor('applications.agreementReady', meta)
        );
      }
    )
  );

  // applications.agreementSigned — confirm to the adopter and tell every staff member of the
  // rescue (#1957). Each recipient has its own dedup key, so a JetStream redelivery after a
  // partial failure only creates what is missing. A failed recipient throws after all were tried
  // so the event is redelivered. Without a rescue client the adopter is still confirmed.
  subscriptions.push(
    subscribe<ApplicationAgreementSignedEvent>(
      nats,
      {
        subject: 'applications.agreementSigned',
        durable: durableFor('applications.agreementSigned'),
        onError,
      },
      async (payload, meta) => {
        if (!payload.adopterId || !payload.applicationId || !payload.rescueId) {
          throw new Error('applications.agreementSigned: malformed payload');
        }
        const staff = rescueClient ? await rescueClient.listStaffMembers(payload.rescueId) : [];
        if (!rescueClient) {
          logger.warn(
            'applications.agreementSigned staff fan-out skipped — no RESCUE_GRPC_URL configured',
            { applicationId: payload.applicationId }
          );
        }
        const recipients = [
          {
            request: buildApplicationAgreementSignedAdopterCreate(payload, frontendUrl),
            dedup: perRecipientDedup('applications.agreementSigned', meta, 'adopter'),
          },
          ...staff.map(userId => ({
            request: buildApplicationAgreementSignedStaffCreate(payload, userId),
            dedup: perRecipientDedup('applications.agreementSigned', meta, userId),
          })),
        ];
        let failed = 0;
        for (const { request, dedup } of recipients) {
          try {
            await createNotification(deps, SYSTEM_PRINCIPAL, request, dedup);
          } catch (err) {
            failed += 1;
            logger.warn(
              'applications.agreementSigned notification create failed',
              { applicationId: payload.applicationId, recipientUserId: request.userId },
              err
            );
          }
        }
        if (failed > 0) {
          throw new Error('applications.agreementSigned: notification create failed for some');
        }
      }
    )
  );

  // rescue.recruitmentApplicationSubmitted — tell the rescue's staff a
  // foster or volunteer application is waiting. Same recipient discovery and
  // fail-open shape as rescue.verified. Like staffNudgeDue, this event is the
  // staff's only prompt, so a failed recipient throws after all were tried and
  // JetStream redelivers; the per-recipient dedup keys make the replay a no-op
  // for recipients that already succeeded.
  subscriptions.push(
    subscribe<RecruitmentApplicationSubmittedEvent>(
      nats,
      {
        subject: 'rescue.recruitmentApplicationSubmitted',
        durable: durableFor('rescue.recruitmentApplicationSubmitted'),
        onError,
      },
      async (payload, meta) => {
        if (!rescueClient) {
          logger.warn(
            'rescue.recruitmentApplicationSubmitted fan-out skipped — no RESCUE_GRPC_URL configured',
            { applicationId: payload.applicationId }
          );
          return;
        }
        const staff = await rescueClient.listStaffMembers(payload.rescueId);
        const rescueName = await rescueClient.getRescueName(payload.rescueId);
        let failed = 0;
        for (const userId of staff) {
          try {
            await createNotification(
              deps,
              SYSTEM_PRINCIPAL,
              buildRecruitmentApplicationSubmittedCreate(payload, rescueName, userId),
              perRecipientDedup('rescue.recruitmentApplicationSubmitted', meta, userId)
            );
          } catch (err) {
            failed += 1;
            logger.warn(
              'rescue.recruitmentApplicationSubmitted notification create failed',
              { applicationId: payload.applicationId, recipientUserId: userId },
              err
            );
          }
        }
        if (failed > 0) {
          throw new Error(
            'rescue.recruitmentApplicationSubmitted: notification create failed for some staff'
          );
        }
      }
    )
  );

  // rescue.recruitmentApplicationDecided — tell the applicant the outcome. The
  // rescue name is decoration: when the rescue client is absent or the lookup
  // fails the notification still goes out with a generic body.
  subscriptions.push(
    subscribe<RecruitmentApplicationDecidedEvent>(
      nats,
      {
        subject: 'rescue.recruitmentApplicationDecided',
        durable: durableFor('rescue.recruitmentApplicationDecided'),
        onError,
      },
      async (payload, meta) => {
        const rescueName = await rescueClient?.getRescueName(payload.rescueId).catch(() => null);
        await createNotification(
          deps,
          SYSTEM_PRINCIPAL,
          buildRecruitmentApplicationDecidedCreate(payload, rescueName ?? null),
          dedupFor('rescue.recruitmentApplicationDecided', meta)
        );
      }
    )
  );

  // rescue.fosterRequestSent — tell each foster the rescue asked. The event
  // carries only the recipient ids; the rescue name is decoration, so a failed
  // lookup still sends the notification with a generic body. The in-app row is
  // always written; the email channel adapter then applies the foster's
  // preferences. Like staffNudgeDue this event is the fosters' only prompt, so
  // a failed recipient throws after all were tried and JetStream redelivers; the
  // per-recipient dedup keys make the replay a no-op for recipients already done.
  subscriptions.push(
    subscribe<RescueFosterRequestSentEvent>(
      nats,
      {
        subject: 'rescue.fosterRequestSent',
        durable: durableFor('rescue.fosterRequestSent'),
        onError,
      },
      async (payload, meta) => {
        const rescueName = await rescueClient?.getRescueName(payload.rescueId).catch(() => null);
        let failed = 0;
        for (const userId of payload.recipientUserIds) {
          try {
            await createNotification(
              deps,
              SYSTEM_PRINCIPAL,
              buildFosterRequestSentCreate(payload, rescueName ?? null, userId, frontendUrl),
              perRecipientDedup('rescue.fosterRequestSent', meta, userId)
            );
          } catch (err) {
            failed += 1;
            logger.warn(
              'rescue.fosterRequestSent notification create failed',
              { requestId: payload.requestId, recipientUserId: userId },
              err
            );
          }
        }
        if (failed > 0) {
          throw new Error('rescue.fosterRequestSent: notification create failed for some fosters');
        }
      }
    )
  );

  // rescue.fosterRequestFilled — tell each foster who offered but was not chosen that the
  // request is no longer needed. Same shape and redelivery rules as rescue.fosterRequestSent.
  subscriptions.push(
    subscribe<RescueFosterRequestFilledEvent>(
      nats,
      {
        subject: 'rescue.fosterRequestFilled',
        durable: durableFor('rescue.fosterRequestFilled'),
        onError,
      },
      async (payload, meta) => {
        const rescueName = await rescueClient?.getRescueName(payload.rescueId).catch(() => null);
        let failed = 0;
        for (const userId of payload.notifyUserIds) {
          try {
            await createNotification(
              deps,
              SYSTEM_PRINCIPAL,
              buildFosterRequestFilledCreate(payload, rescueName ?? null, userId, frontendUrl),
              perRecipientDedup('rescue.fosterRequestFilled', meta, userId)
            );
          } catch (err) {
            failed += 1;
            logger.warn(
              'rescue.fosterRequestFilled notification create failed',
              { requestId: payload.requestId, recipientUserId: userId },
              err
            );
          }
        }
        if (failed > 0) {
          throw new Error(
            'rescue.fosterRequestFilled: notification create failed for some fosters'
          );
        }
      }
    )
  );

  // rescue.staffInvitationCancelled — stays
  // log-only (no account/recipient to notify in-app, and a "cancelled"
  // email isn't critical enough to add).
  subscriptions.push(
    subscribe<RescueStaffInvitationCancelledEvent>(
      nats,
      {
        subject: 'rescue.staffInvitationCancelled',
        durable: durableFor('rescue.staffInvitationCancelled'),
        onError,
      },
      async payload => {
        logger.info('rescue.staffInvitationCancelled received', {
          invitationId: payload.invitationId,
          rescueId: payload.rescueId,
        });
      }
    )
  );

  // chat.messageCreated — fan a NOTIFICATION_TYPE_MESSAGE_RECEIVED row
  // out to every recipient (participants minus the sender). The
  // realtime ping is already handled by the gateway WS subscriber; this
  // creates the durable Notification row so offline users have a
  // record + an unread badge to come back to.
  subscriptions.push(
    subscribe<ChatMessageCreatedEvent>(
      nats,
      { subject: 'chat.messageCreated', durable: durableFor('chat.messageCreated'), onError },
      async (payload, meta) => {
        const recipients = payload.participantUserIds.filter(id => id !== payload.senderUserId);
        // Each recipient gets one in-app notification. Errors from a
        // single recipient must not abort the others (CAD lesson #4 —
        // poison-pill subscribers); wrap each in its own try/catch.
        for (const userId of recipients) {
          try {
            // One event fans out to N rows, so the dedup key includes the
            // recipient — otherwise the first recipient's claim would
            // suppress everyone else's notification.
            const dedup = meta.id
              ? { dedup: { consumer: 'chat.messageCreated', eventId: `${meta.id}:${userId}` } }
              : undefined;
            await createNotification(
              deps,
              SYSTEM_PRINCIPAL,
              buildChatMessageReceivedCreate(payload, userId),
              dedup
            );
          } catch (err) {
            logger.warn(
              'chat.messageCreated notification create failed',
              { chatId: payload.chatId, messageId: payload.messageId, recipientUserId: userId },
              err
            );
          }
        }
      }
    )
  );

  logger.info('NATS subscribers registered', {
    count: subscriptions.length,
    durablePrefix: DURABLE_PREFIX,
  });

  return subscriptions;
};

// --- Translation: domain event → CreateNotificationRequest ----------
//
// Pure functions, exported so they're testable in isolation without
// spinning up NATS. The runtime path is `event → translate → handler`;
// asserting the translation here is the cheapest signal for "we set
// the right type/channel/title for this event".

export const buildApplicationSubmittedCreate = (
  event: ApplicationSubmittedEvent
): CreateNotificationRequest => ({
  userId: event.adopterId as string,
  type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_APPLICATION_STATUS,
  channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
  priority: NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_NORMAL,
  title: 'Application received',
  message:
    'Your application has been submitted and is awaiting review. Most rescues respond within a few business days.',
  dataJson: JSON.stringify({
    applicationId: event.applicationId,
    petId: event.petId,
    rescueId: event.rescueId,
  }),
  templateVariablesJson: '{}',
  relatedEntityType:
    NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_APPLICATION,
  relatedEntityId: event.applicationId,
});

export const buildApplicationApprovedCreate = (
  event: ApplicationApprovedEvent
): CreateNotificationRequest => ({
  userId: event.adopterId as string,
  type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_ADOPTION_APPROVED,
  channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
  // Approvals are a big deal — bump priority so the in-app pinger
  // takes notice. Email channel will fire from a sibling worker on the
  // same event.
  priority: NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_HIGH,
  title: 'Application approved! 🎉',
  message: 'Your application has been approved. Next steps will follow shortly.',
  dataJson: JSON.stringify({
    applicationId: event.applicationId,
    petId: event.petId,
    rescueId: event.rescueId,
  }),
  templateVariablesJson: '{}',
  relatedEntityType:
    NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_APPLICATION,
  relatedEntityId: event.applicationId,
});

export const buildApplicationRejectedCreate = (
  event: ApplicationRejectedEvent
): CreateNotificationRequest => ({
  userId: event.adopterId as string,
  type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_ADOPTION_REJECTED,
  channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
  priority: NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_NORMAL,
  title: 'Application update',
  message: event.reason
    ? `Your application was not approved. Reason: ${event.reason}`
    : 'Your application was not approved.',
  dataJson: JSON.stringify({
    applicationId: event.applicationId,
    petId: event.petId,
    rescueId: event.rescueId,
    reason: event.reason ?? null,
  }),
  templateVariablesJson: '{}',
  relatedEntityType:
    NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_APPLICATION,
  relatedEntityId: event.applicationId,
});

// applications.homeVisitScheduled — the adopter needs the date, so a
// HIGH-priority in-app ping. The timestamp rides in data_json (not the
// message body) so the SPA formats it in the user's locale.
export const buildApplicationHomeVisitScheduledCreate = (
  event: ApplicationHomeVisitScheduledEvent
): CreateNotificationRequest => ({
  userId: event.adopterId as string,
  type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_HOME_VISIT_SCHEDULED,
  channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
  priority: NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_HIGH,
  title: 'Home visit scheduled',
  message: 'A home visit has been scheduled for your application. Check the details for the date.',
  dataJson: JSON.stringify({
    applicationId: event.applicationId,
    rescueId: event.rescueId,
    scheduledAt: event.scheduledAt,
  }),
  templateVariablesJson: '{}',
  relatedEntityType:
    NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_HOME_VISIT,
  relatedEntityId: event.applicationId,
});

// applications.homeVisitCompleted — tell the adopter the visit is done.
// The pass/fail outcome stays in data_json so the dashboard frames it
// appropriately rather than the raw enum landing in a notification body.
export const buildApplicationHomeVisitCompletedCreate = (
  event: ApplicationHomeVisitCompletedEvent
): CreateNotificationRequest => ({
  userId: event.adopterId as string,
  type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_APPLICATION_STATUS,
  channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
  priority: NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_NORMAL,
  title: 'Home visit completed',
  message: 'Your home visit is complete. The rescue will be in touch with the next steps.',
  dataJson: JSON.stringify({
    applicationId: event.applicationId,
    rescueId: event.rescueId,
    outcome: event.outcome,
  }),
  templateVariablesJson: '{}',
  relatedEntityType:
    NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_HOME_VISIT,
  relatedEntityId: event.applicationId,
});

// applications.adopted — the celebratory final event. HIGH priority so
// the SPA pinger surfaces it prominently.
export const buildApplicationAdoptedCreate = (
  event: ApplicationAdoptedEvent
): CreateNotificationRequest => ({
  userId: event.adopterId as string,
  type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_APPLICATION_STATUS,
  channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
  priority: NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_HIGH,
  title: 'Adoption complete! 🎉',
  message:
    'Congratulations — your adoption is now complete. Thank you for giving a pet a loving home!',
  dataJson: JSON.stringify({
    applicationId: event.applicationId,
    petId: event.petId,
    rescueId: event.rescueId,
  }),
  templateVariablesJson: '{}',
  relatedEntityType:
    NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_ADOPTION,
  relatedEntityId: event.applicationId,
});

// applications.staffNudgeDue — one recipient (a rescue staff member) per
// call, same shape as buildRescueVerifiedCreate. NOTIFICATION_TYPE_REMINDER
// is the closest existing fit; HIGH priority because this exists to pull
// staff attention toward a backlog item the adopter is waiting on.
export const buildApplicationStaffNudgeDueCreate = (
  event: ApplicationStaffNudgeDueEvent,
  recipientUserId: string
): CreateNotificationRequest => ({
  userId: recipientUserId,
  type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_REMINDER,
  channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
  priority: NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_HIGH,
  title: 'Application awaiting a response',
  message: `An application has had no action for ${event.inactivityDays} days.`,
  dataJson: JSON.stringify({
    applicationId: event.applicationId,
    petId: event.petId,
    rescueId: event.rescueId,
  }),
  templateVariablesJson: '{}',
  relatedEntityType:
    NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_APPLICATION,
  relatedEntityId: event.applicationId,
});

// applications.referenceRequestExpired — one recipient (a rescue staff member) per call. The
// referee is not named: staff open the application to see who it was and to send the request
// again.
export const buildApplicationReferenceRequestExpiredCreate = (
  event: ApplicationReferenceRequestExpiredEvent,
  recipientUserId: string
): CreateNotificationRequest => ({
  userId: recipientUserId,
  type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_REMINDER,
  channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
  priority: NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_NORMAL,
  title: 'Reference request expired',
  message:
    'A referee did not answer before the reference request expired. Open the application to send it again.',
  dataJson: JSON.stringify({
    applicationId: event.applicationId,
    rescueId: event.rescueId,
    referenceId: event.referenceId,
  }),
  templateVariablesJson: '{}',
  relatedEntityType:
    NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_APPLICATION,
  relatedEntityId: event.applicationId,
});

// applications.checkInStruggling — one recipient (a rescue staff member) per
// call. The adopter's note is not included: staff read it on the check-ins
// page, which only that rescue's staff can open.
export const buildApplicationCheckInStrugglingCreate = (
  event: ApplicationCheckInStrugglingEvent,
  recipientUserId: string
): CreateNotificationRequest => ({
  userId: recipientUserId,
  type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_REMINDER,
  channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
  priority: NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_HIGH,
  title: 'An adopter needs support',
  message: `An adopter said they are struggling at their ${event.offsetDays}-day check-in.`,
  dataJson: JSON.stringify({
    checkInId: event.checkInId,
    applicationId: event.applicationId,
    petId: event.petId,
    rescueId: event.rescueId,
  }),
  templateVariablesJson: '{}',
  relatedEntityType:
    NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_APPLICATION,
  relatedEntityId: event.applicationId,
});

// "2 December 2026 at 14:30 GMT" — UK local time per the uk-localization
// skill (DST-aware zone abbreviation), independent of the server's locale.
// undefined for a missing or unparseable timestamp.
const formatInviteExpiry = (iso: string | undefined): string | undefined => {
  const date = new Date(iso ?? '');
  if (Number.isNaN(date.getTime())) {
    return undefined;
  }
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'short',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find(p => p.type === type)?.value ?? '';
  return `${part('day')} ${part('month')} ${part('year')} at ${part('hour')}:${part('minute')} ${part('timeZoneName')}`;
};

// applications.waitlistInvited — the adopter's slot is held until the invite
// expires. `actionUrl` (the pet's page in the client app) rides in data_json:
// the SPA deep-links from it and the email channel adapter renders it as the
// link in the email.
export const buildApplicationWaitlistInvitedCreate = (
  event: ApplicationWaitlistInvitedEvent,
  petName: string | null,
  frontendUrl: string
): CreateNotificationRequest => {
  const name = petName ?? 'a pet you are waiting for';
  const expiry = formatInviteExpiry(event.inviteExpiresAt) ?? event.inviteExpiresAt;
  return {
    userId: event.userId,
    type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_APPLICATION_STATUS,
    channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
    priority: NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_HIGH,
    title: `A spot opened for ${name}`,
    message: `A place for ${name} is being held for you until ${expiry}. Apply before then to secure it.`,
    dataJson: JSON.stringify({
      entryId: event.entryId,
      petId: event.petId,
      rescueId: event.rescueId,
      inviteExpiresAt: event.inviteExpiresAt,
      actionUrl: `${frontendUrl.replace(/\/+$/, '')}/pets/${encodeURIComponent(event.petId)}`,
    }),
    templateVariablesJson: '{}',
    relatedEntityType:
      NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_PET,
    relatedEntityId: event.petId,
  };
};

const applicationActionUrl = (
  applicationId: string,
  frontendUrl: string | undefined
): { actionUrl?: string } =>
  frontendUrl
    ? {
        actionUrl: `${frontendUrl.replace(/\/+$/, '')}/applications/${encodeURIComponent(applicationId)}`,
      }
    : {};

// applications.agreementReady — ask the adopter to sign. APPLICATION_STATUS is email-worthy, so
// the email channel adapter mails it too, gated by the adopter's preferences. Fixed text: no pet,
// rescue or agreement wording. `actionUrl` (the application page in the client app) rides in
// data_json and is left out when FRONTEND_URL is not configured.
export const buildApplicationAgreementReadyCreate = (
  event: ApplicationAgreementReadyEvent,
  frontendUrl: string | undefined
): CreateNotificationRequest => ({
  userId: event.adopterId,
  type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_APPLICATION_STATUS,
  channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
  priority: NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_HIGH,
  title: 'Your adoption agreement is ready to sign',
  message: 'Your application was approved. Open it to review and sign your adoption agreement.',
  dataJson: JSON.stringify({
    applicationId: event.applicationId,
    rescueId: event.rescueId,
    ...applicationActionUrl(event.applicationId, frontendUrl),
  }),
  templateVariablesJson: '{}',
  relatedEntityType:
    NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_APPLICATION,
  relatedEntityId: event.applicationId,
});

// applications.agreementSigned — confirm to the adopter. No typed name, agreement text or hash.
export const buildApplicationAgreementSignedAdopterCreate = (
  event: ApplicationAgreementSignedEvent,
  frontendUrl: string | undefined
): CreateNotificationRequest => ({
  userId: event.adopterId,
  type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_APPLICATION_STATUS,
  channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
  priority: NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_NORMAL,
  title: 'Adoption agreement signed',
  message: 'Your adoption agreement is signed. You can download your copy from your application.',
  dataJson: JSON.stringify({
    applicationId: event.applicationId,
    rescueId: event.rescueId,
    ...applicationActionUrl(event.applicationId, frontendUrl),
  }),
  templateVariablesJson: '{}',
  relatedEntityType:
    NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_APPLICATION,
  relatedEntityId: event.applicationId,
});

// applications.agreementSigned — tell one rescue staff member. No actionUrl: FRONTEND_URL is the
// adopter app's origin, and the staff app opens the application from its id.
export const buildApplicationAgreementSignedStaffCreate = (
  event: ApplicationAgreementSignedEvent,
  recipientUserId: string
): CreateNotificationRequest => ({
  userId: recipientUserId,
  type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_APPLICATION_STATUS,
  channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
  priority: NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_NORMAL,
  title: 'Adoption agreement signed',
  message: 'An adopter has signed their adoption agreement.',
  dataJson: JSON.stringify({
    applicationId: event.applicationId,
    rescueId: event.rescueId,
  }),
  templateVariablesJson: '{}',
  relatedEntityType:
    NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_APPLICATION,
  relatedEntityId: event.applicationId,
});

// Whether a user's account exists and is active. An erased account is
// NOT_FOUND; any other lookup failure throws so JetStream redelivers.
const isActiveAccount = async (authClient: AuthUserClient, userId: string): Promise<boolean> => {
  try {
    const { user } = await authClient.adminGetUser({ userId });
    return user?.status === AuthV1.UserStatus.USER_STATUS_ACTIVE;
  } catch (err) {
    // grpc-js rejects with a ServiceError carrying a numeric `code`; the cast
    // only reads that field off the unknown rejection value.
    if ((err as { code?: unknown } | null)?.code === GrpcStatus.NOT_FOUND) {
      return false;
    }
    throw err;
  }
};

// applications.checkInDue — the adopter's "how is it going?" prompt.
// `actionUrl` (the check-in page in the client app) rides in data_json: the
// SPA deep-links from it and the email channel adapter renders it as the
// button in the check-in email.
export const buildApplicationCheckInDueCreate = (
  event: ApplicationCheckInDueEvent,
  petName: string | null,
  frontendUrl: string
): CreateNotificationRequest => {
  const name = petName ?? 'your new pet';
  return {
    userId: event.adopterId,
    type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_FOLLOW_UP,
    channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
    priority: NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_NORMAL,
    title: `How is ${name} settling in?`,
    message: `Let the rescue know how things are going with ${name}. It takes less than a minute.`,
    dataJson: JSON.stringify({
      checkInId: event.checkInId,
      applicationId: event.applicationId,
      petId: event.petId,
      rescueId: event.rescueId,
      offsetDays: event.offsetDays,
      actionUrl: `${frontendUrl.replace(/\/+$/, '')}/check-ins/${encodeURIComponent(event.checkInId)}`,
    }),
    templateVariablesJson: '{}',
    relatedEntityType:
      NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_ADOPTION,
    relatedEntityId: event.applicationId,
  };
};

// "Friday 11 December 2026" and "14:30", in the UK zone the rescue schedules in, so the wording
// never depends on the server's clock. null for an unparseable instant.
const formatVisitWhen = (iso: string): { day: string; time: string } | null => {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) {
    return null;
  }
  const zone = { timeZone: 'Europe/London' } as const;
  return {
    day: at
      .toLocaleDateString('en-GB', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        ...zone,
      })
      // en-GB writes "Friday, 11 December 2026"; the comma is dropped for plain reading.
      .replace(',', ''),
    time: at.toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      ...zone,
    }),
  };
};

const VISIT_TYPE_LABELS: Readonly<Record<string, string>> = {
  home_check: 'home check',
  meet_and_greet: 'meet and greet',
};

// applications.visitReminderDue — one recipient (the adopter or the checker) per call. The title
// is the email subject, so it names neither the link nor any address; the date, time, type and
// video link are in the message. The visit's address is never on the event, so it cannot leak here.
export const buildApplicationVisitReminderDueCreate = (
  event: ApplicationVisitReminderDueEvent,
  recipientUserId: string,
  role: 'adopter' | 'checker'
): CreateNotificationRequest => {
  const when = formatVisitWhen(event.scheduledAt);
  const type = VISIT_TYPE_LABELS[event.visitType] ?? 'visit';
  const where =
    event.mode === 'video'
      ? event.videoLink
        ? `It is by video: ${event.videoLink}`
        : 'It is by video. The rescue will send you the link.'
      : 'It is in person.';
  const lead = role === 'checker' ? `You are due to carry out a ${type}` : `Your ${type} is`;
  return {
    userId: recipientUserId,
    type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_HOME_VISIT_SCHEDULED,
    channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
    priority: NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_HIGH,
    // Neutral on purpose: the job reminds any visit inside the next 24 hours, which may be today.
    title: 'Reminder: your visit is coming up',
    message: `${lead} on ${when?.day ?? ''} at ${when?.time ?? ''} (UK time). ${where}`,
    dataJson: JSON.stringify({
      visitId: event.visitId,
      applicationId: event.applicationId,
      rescueId: event.rescueId,
      scheduledAt: event.scheduledAt,
      visitType: event.visitType,
      mode: event.mode,
    }),
    templateVariablesJson: '{}',
    relatedEntityType:
      NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_APPLICATION,
    relatedEntityId: event.applicationId,
  };
};

// auth.userLoggedIn — security notification. We surface the IP +
// user agent so the user can spot unrecognised sign-ins; the message
// stays generic when neither is supplied (the gateway may strip these
// in dev / local).
export const buildAuthUserLoggedInCreate = (
  event: AuthUserLoggedInEvent
): CreateNotificationRequest => {
  const where = event.ipAddress ?? 'an unknown location';
  const how = event.userAgent ? ` (${event.userAgent})` : '';
  return {
    userId: event.userId as string,
    type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_ACCOUNT_SECURITY,
    channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
    priority: NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_LOW,
    title: 'New sign-in to your account',
    message: `We detected a new sign-in from ${where}${how}. If this wasn't you, change your password immediately.`,
    dataJson: JSON.stringify({
      ipAddress: event.ipAddress,
      userAgent: event.userAgent,
    }),
    templateVariablesJson: '{}',
    relatedEntityType:
      NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_SECURITY,
  };
};

// auth.roleAssigned — in-app announcement of the new role + a hint
// about the new affordances. The role string is the canonical DB
// value (`adopter`, `rescue_staff`, etc.) — keep it as-is so the
// frontend can render a label/icon from a lookup table.
export const buildAuthRoleAssignedCreate = (
  event: AuthRoleAssignedEvent
): CreateNotificationRequest => ({
  userId: event.targetUserId as string,
  type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_STAFF_ASSIGNMENT,
  channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
  priority: NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_NORMAL,
  title: 'New role assigned',
  message: event.reason
    ? `You have been granted the ${event.role} role. Reason: ${event.reason}`
    : `You have been granted the ${event.role} role.`,
  dataJson: JSON.stringify({
    role: event.role,
    assignedBy: event.assignedBy,
    reason: event.reason,
  }),
  templateVariablesJson: '{}',
  relatedEntityType:
    NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_USER,
});

// auth.accountDeletionRequested — security notification telling the
// user their account is scheduled for deletion + the grace-window
// deadline. ACCOUNT_SECURITY is already in the email channel adapter's
// EMAIL_WORTHY_TYPES, so this in-app row also reaches the user's inbox
// via the existing notifications.created → email-channel-adapter path —
// no new email infra needed, unlike auth.userInvited above.
export const buildAuthAccountDeletionRequestedCreate = (
  event: AuthAccountDeletionRequestedEvent
): CreateNotificationRequest => ({
  userId: event.userId as string,
  type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_ACCOUNT_SECURITY,
  channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
  priority: NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_HIGH,
  title: 'Account deletion scheduled',
  message: event.reason
    ? `Your account is scheduled for deletion. Reason: ${event.reason}. Contact support before the scheduled date if this wasn't requested.`
    : "Your account is scheduled for deletion. Contact support before the scheduled date if this wasn't requested.",
  dataJson: JSON.stringify({
    requestedBy: event.requestedBy,
    reason: event.reason,
    scheduledFor: event.scheduledFor,
  }),
  templateVariablesJson: '{}',
  relatedEntityType:
    NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_SECURITY,
});

// auth.rescueRegistrationAttempted — security notification for the holder of
// an email that someone tried to use for a public rescue sign-up. ACCOUNT_SECURITY
// reaches the inbox through the existing notifications.created → email adapter.
export const buildAuthRescueRegistrationAttemptedCreate = (
  event: AuthRescueRegistrationAttemptedEvent
): CreateNotificationRequest => ({
  userId: event.userId as string,
  type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_ACCOUNT_SECURITY,
  channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
  priority: NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_HIGH,
  title: 'Rescue registration attempt',
  message:
    'Someone tried to register a rescue with your email address. You already have an account: sign in to apply to a rescue. If this was not you, you can ignore this message.',
  dataJson: '{}',
  templateVariablesJson: '{}',
  relatedEntityType:
    NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_SECURITY,
});

// Cap the message preview so we never store the full chat body on the
// notification row — the SPA opens the chat to read more, and a runaway
// 10k-char message shouldn't bloat the notifications.notifications row.
const CHAT_PREVIEW_LIMIT = 140;

export const buildChatMessageReceivedCreate = (
  event: ChatMessageCreatedEvent,
  recipientUserId: string
): CreateNotificationRequest => {
  const preview =
    event.body.length > CHAT_PREVIEW_LIMIT
      ? `${event.body.slice(0, CHAT_PREVIEW_LIMIT - 1)}…`
      : event.body;
  return {
    userId: recipientUserId,
    type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_MESSAGE_RECEIVED,
    channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
    priority: NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_NORMAL,
    title: 'New message',
    message: preview,
    dataJson: JSON.stringify({
      chatId: event.chatId,
      messageId: event.messageId,
      senderUserId: event.senderUserId,
    }),
    templateVariablesJson: '{}',
    relatedEntityType:
      NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_MESSAGE,
    relatedEntityId: event.messageId,
  };
};

// pets.statusChanged — fan an in-app update out to every user who
// favourited the pet. Type PET_UPDATE (the closest existing fit for a
// favourite-pet status change). The from/to status pair rides in
// data_json so the SPA frames "now available" vs "adopted" appropriately
// rather than the raw enum landing in the body.
export const buildPetStatusChangedCreate = (
  event: PetStatusChangedEvent,
  recipientUserId: string
): CreateNotificationRequest => ({
  userId: recipientUserId,
  type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_PET_UPDATE,
  channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
  priority: NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_NORMAL,
  title: 'A pet you favourited was updated',
  message: 'The status of a pet on your favourites list has changed.',
  dataJson: JSON.stringify({
    petId: event.petId,
    rescueId: event.rescueId,
    fromStatus: event.fromStatus,
    toStatus: event.toStatus,
  }),
  templateVariablesJson: '{}',
  relatedEntityType:
    NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_PET,
  relatedEntityId: event.petId,
});

// rescue.verified — tell the rescue's staff their organisation was
// verified. There is no dedicated "rescue updates" NotificationType, so
// we use NOTIFICATION_TYPE_SYSTEM_ANNOUNCEMENT — the generic system /
// platform-news type — which is the closest existing fit for rescue-org
// status news. HIGH priority: verification unblocks the rescue's ability
// to list pets, so staff should see it promptly.
export const buildRescueVerifiedCreate = (
  event: RescueVerifiedEvent,
  rescueName: string | null,
  recipientUserId: string
): CreateNotificationRequest => ({
  userId: recipientUserId,
  type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_SYSTEM_ANNOUNCEMENT,
  channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
  priority: NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_HIGH,
  title: 'Your rescue has been verified',
  message: rescueName
    ? `${rescueName} has been verified. You can now publish pet listings.`
    : 'Your rescue has been verified. You can now publish pet listings.',
  dataJson: JSON.stringify({
    rescueId: event.rescueId,
    fromStatus: event.fromStatus,
    toStatus: event.toStatus,
  }),
  templateVariablesJson: '{}',
  relatedEntityType:
    NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_RESCUE,
  relatedEntityId: event.rescueId,
});

// rescue.rejected — same SYSTEM_ANNOUNCEMENT type + RESCUE related-entity
// as rescue.verified, different translation. The reason rides in the
// message body when present so staff understand the decision.
export const buildRescueRejectedCreate = (
  event: RescueRejectedEvent,
  rescueName: string | null,
  recipientUserId: string
): CreateNotificationRequest => ({
  userId: recipientUserId,
  type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_SYSTEM_ANNOUNCEMENT,
  channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
  priority: NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_NORMAL,
  title: 'Your rescue application was not approved',
  message: event.reason
    ? `Your rescue application was not approved. Reason: ${event.reason}`
    : 'Your rescue application was not approved.',
  dataJson: JSON.stringify({
    rescueId: event.rescueId,
    reason: event.reason ?? null,
  }),
  templateVariablesJson: '{}',
  relatedEntityType:
    NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_RESCUE,
  relatedEntityId: event.rescueId,
});

// rescue.recruitmentApplicationSubmitted — tell a staff member an application
// is waiting. SYSTEM_ANNOUNCEMENT is the closest existing type (there is no
// recruitment type), with the RESCUE related entity so it links to the rescue,
// not to an adoption application. No applicant name or answers in the body.
export const buildRecruitmentApplicationSubmittedCreate = (
  event: RecruitmentApplicationSubmittedEvent,
  rescueName: string | null,
  recipientUserId: string
): CreateNotificationRequest => ({
  userId: recipientUserId,
  type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_SYSTEM_ANNOUNCEMENT,
  channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
  priority: NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_NORMAL,
  title: `New ${event.kind} application`,
  message: rescueName
    ? `Someone has applied to ${event.kind} for ${rescueName}. Review it in your rescue portal.`
    : `Someone has applied to ${event.kind} for your rescue. Review it in your rescue portal.`,
  dataJson: JSON.stringify({
    recruitmentApplicationId: event.applicationId,
    rescueId: event.rescueId,
    kind: event.kind,
  }),
  templateVariablesJson: '{}',
  relatedEntityType:
    NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_RESCUE,
  relatedEntityId: event.rescueId,
});

// rescue.recruitmentApplicationDecided — tell the applicant the outcome.
export const buildRecruitmentApplicationDecidedCreate = (
  event: RecruitmentApplicationDecidedEvent,
  rescueName: string | null
): CreateNotificationRequest => {
  const approved = event.status === 'approved';
  const who = rescueName ?? 'The rescue';
  return {
    userId: event.userId,
    type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_SYSTEM_ANNOUNCEMENT,
    channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
    priority: approved
      ? NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_HIGH
      : NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_NORMAL,
    title: approved
      ? `Your ${event.kind} application was approved`
      : `Your ${event.kind} application was not approved`,
    message: approved
      ? `${who} has approved your ${event.kind} application.`
      : `${who} was unable to approve your ${event.kind} application this time.`,
    dataJson: JSON.stringify({
      recruitmentApplicationId: event.applicationId,
      rescueId: event.rescueId,
      kind: event.kind,
      status: event.status,
    }),
    templateVariablesJson: '{}',
    relatedEntityType:
      NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_RESCUE,
    relatedEntityId: event.rescueId,
  };
};

// rescue.fosterRequestSent — ask a foster whether they can take an animal. FOSTER_REQUEST is its
// own type so fosters can mute it with the rescue updates preference, and so the email channel
// adapter mails it. No pet name, staff message or foster name in the body: the foster opens the
// request in the portal to read the message.
export const buildFosterRequestSentCreate = (
  event: RescueFosterRequestSentEvent,
  rescueName: string | null,
  recipientUserId: string,
  frontendUrl?: string
): CreateNotificationRequest => ({
  userId: recipientUserId,
  type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_FOSTER_REQUEST,
  channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
  priority: NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_NORMAL,
  title: 'Can you foster?',
  message: `${rescueName ?? 'A rescue'} is looking for a foster for a ${event.size.replace(/_/g, ' ')} ${event.species.replace(/_/g, ' ')} from ${formatDay(event.neededBy)}. Open the request to say whether you can help.`,
  dataJson: JSON.stringify({
    fosterRequestId: event.requestId,
    rescueId: event.rescueId,
    neededBy: event.neededBy,
    // The reply page in the client app (frontend: #1927). Without FRONTEND_URL there is no link.
    ...(frontendUrl && {
      actionUrl: `${frontendUrl.replace(/\/+$/, '')}/foster/requests/${encodeURIComponent(event.requestId)}`,
    }),
  }),
  templateVariablesJson: '{}',
  relatedEntityType:
    NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_RESCUE,
  relatedEntityId: event.rescueId,
});

// rescue.fosterRequestFilled — the request a foster offered on went to someone else. Same type as
// the request itself so the foster's mute applies to both. Names no one.
export const buildFosterRequestFilledCreate = (
  event: RescueFosterRequestFilledEvent,
  rescueName: string | null,
  recipientUserId: string,
  frontendUrl?: string
): CreateNotificationRequest => ({
  userId: recipientUserId,
  type: NotificationsV1.NotificationType.NOTIFICATION_TYPE_FOSTER_REQUEST,
  channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
  priority: NotificationsV1.NotificationPriority.NOTIFICATION_PRIORITY_NORMAL,
  title: 'Foster no longer needed',
  message: `${rescueName ?? 'A rescue'} has found a foster, so your offer is no longer needed. Thank you for offering.`,
  dataJson: JSON.stringify({
    fosterRequestId: event.requestId,
    rescueId: event.rescueId,
    ...(frontendUrl && {
      actionUrl: `${frontendUrl.replace(/\/+$/, '')}/foster/requests/${encodeURIComponent(event.requestId)}`,
    }),
  }),
  templateVariablesJson: '{}',
  relatedEntityType:
    NotificationsV1.NotificationRelatedEntityType.NOTIFICATION_RELATED_ENTITY_TYPE_RESCUE,
  relatedEntityId: event.rescueId,
});

// "10 July 2026" from YYYY-MM-DD, in a fixed zone so the wording never depends on the server.
const formatDay = (day: string): string =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

// --- Declarative routing table for simple single-recipient events ----
//
// Each row pairs a subject with its (unchanged) build* translator;
// registerSubscribers iterates this table to register the boilerplate
// subscribers in order. Declared here, AFTER the build* functions, so
// the const references aren't in the temporal dead zone at module load.
//
// The single-recipient events whose registration is pure boilerplate:
// subscribe to the subject, translate, create with subject-scoped dedup.
// Adding a new simple event is "write a build* + add one row here". The
// table ORDER is the registration order — it stays aligned with the
// fan-out handlers in registerSubscribers to preserve the overall subject
// ordering.
const SIMPLE_EVENT_ROUTES: readonly SimpleEventRoute[] = [
  defineRoute<ApplicationSubmittedEvent>('applications.submitted', buildApplicationSubmittedCreate),
  defineRoute<ApplicationApprovedEvent>('applications.approved', buildApplicationApprovedCreate),
  defineRoute<ApplicationRejectedEvent>('applications.rejected', buildApplicationRejectedCreate),
  defineRoute<ApplicationHomeVisitScheduledEvent>(
    'applications.homeVisitScheduled',
    buildApplicationHomeVisitScheduledCreate
  ),
  defineRoute<ApplicationHomeVisitCompletedEvent>(
    'applications.homeVisitCompleted',
    buildApplicationHomeVisitCompletedCreate
  ),
  defineRoute<ApplicationAdoptedEvent>('applications.adopted', buildApplicationAdoptedCreate),
  defineRoute<AuthUserLoggedInEvent>('auth.userLoggedIn', buildAuthUserLoggedInCreate),
  defineRoute<AuthRoleAssignedEvent>('auth.roleAssigned', buildAuthRoleAssignedCreate),
  defineRoute<AuthAccountDeletionRequestedEvent>(
    'auth.accountDeletionRequested',
    buildAuthAccountDeletionRequestedCreate
  ),
  defineRoute<AuthRescueRegistrationAttemptedEvent>(
    'auth.rescueRegistrationAttempted',
    buildAuthRescueRegistrationAttemptedCreate
  ),
];
