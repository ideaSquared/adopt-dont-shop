// Type shapes for the cross-service domain events service.notifications
// translates into user-facing notifications.
//
// Each shape mirrors what the publishing service emits. The shapes
// live HERE (consumer-side) because the publisher's contract isn't a
// formal proto — it's a NATS subject + a JSON payload. Documenting the
// expected fields gives the subscriber a single place to mismatch
// against when a publisher drifts, plus a stable name for tests.
//
// Once the producing service ships its own @adopt-dont-shop/proto
// namespace (e.g. ApplicationsV1.ApplicationSubmittedEvent), these
// shapes will be replaced by the shared types. For now they're inline.

import type { UserId } from '@adopt-dont-shop/lib.types';

// applications.submitted — service.applications (Phase 5) emits when an
// adopter completes the application form. service.notifications
// announces it to the adopter ("Your application was received") and to
// rescue staff ("New application from <name>").
export type ApplicationSubmittedEvent = {
  applicationId: string;
  adopterId: UserId;
  petId: string;
  rescueId: string;
  submittedAt: string; // RFC 3339
};

// applications.approved — outcome on the adopter's application. Two
// downstream notifications: in-app + email (the email channel is
// handled by the workers Phase 1.4b will spawn off the same event).
export type ApplicationApprovedEvent = {
  applicationId: string;
  adopterId: UserId;
  petId: string;
  rescueId: string;
  approvedAt: string;
};

// applications.rejected — same shape, different translation.
export type ApplicationRejectedEvent = {
  applicationId: string;
  adopterId: UserId;
  petId: string;
  rescueId: string;
  rejectedAt: string;
  reason?: string;
};

// applications.homeVisitScheduled — service.applications emits when
// rescue staff schedule the home visit. The adopter needs the date, so
// this is a HIGH-priority in-app ping; the timestamp rides in data_json
// for the SPA to format.
export type ApplicationHomeVisitScheduledEvent = {
  applicationId: string;
  adopterId: UserId;
  rescueId: string;
  scheduledAt: string; // RFC 3339
};

// applications.homeVisitCompleted — emitted when staff record the visit
// outcome. The adopter is told the visit is done (not the pass/fail
// outcome, which stays in data_json for the dashboard to render with the
// right framing).
export type ApplicationHomeVisitCompletedEvent = {
  applicationId: string;
  adopterId: UserId;
  rescueId: string;
  outcome: string;
};

// applications.adopted — the final lifecycle event (pet collected /
// adoption finalised). A celebratory HIGH-priority notification to the
// adopter.
export type ApplicationAdoptedEvent = {
  applicationId: string;
  adopterId: UserId;
  petId: string;
  rescueId: string;
};

// applications.staffNudgeDue — service.applications' stale-application job
// (ADS-1463, AC #2) emits this when an open application has had no action
// for its configured inactivity window. Fanned out to the rescue's staff
// the same way as rescue.verified (RescueService.ListStaffMembers).
export type ApplicationStaffNudgeDueEvent = {
  applicationId: string;
  rescueId: string;
  petId: string;
  adopterId: UserId;
  lastActivityAt: string; // RFC 3339
  inactivityDays: number;
};

// applications.referenceRequestExpired — service.applications' reference request job (#1938)
// emits this once when an unanswered reference request passes its expiry, on an application
// that is still open. Fanned out to the rescue's staff. Ids only: the referee is not named.
export type ApplicationReferenceRequestExpiredEvent = {
  requestId: string;
  applicationId: string;
  rescueId: string;
  referenceId: string;
};

// applications.waitlistInvited — service.applications emits when a slot opens
// on a capped pet and the oldest waiting adopter is invited (slot held for 48
// hours). Ids only: the adopter's email and the pet's name are resolved here.
export type ApplicationWaitlistInvitedEvent = {
  entryId: string;
  petId: string;
  rescueId: string;
  userId: UserId;
  inviteExpiresAt: string; // RFC 3339
};

// applications.agreementReady — service.applications emits it in the same transaction as an
// approval when the rescue has adoption agreements switched on and a published template (#1957).
// Ids only: no agreement text. Absent for rescues without agreements, so consumers of
// applications.approved are unaffected.
export type ApplicationAgreementReadyEvent = {
  applicationId: string;
  adopterId: UserId;
  petId: string;
  rescueId: string;
};

// applications.agreementSigned — service.applications emits it when the adopter signs (#1952).
// Ids and the PDF hash only; this service uses the ids and ignores the rest. The typed name and
// the agreement text are never on the event.
export type ApplicationAgreementSignedEvent = {
  applicationId: string;
  agreementId: string;
  adopterId: UserId;
  rescueId: string;
};

// applications.checkInDue — service.applications' check-in dispatch job (#1907)
// emits this once per post-adoption check-in when it falls due. Ids only: the
// adopter's account state and email, and the pet's name, are resolved here.
export type ApplicationCheckInDueEvent = {
  checkInId: string;
  applicationId: string;
  adopterId: UserId;
  rescueId: string;
  petId: string;
  offsetDays: number;
  dueAt: string; // RFC 3339
};

// applications.visitReminderDue — service.applications' visit reminder job (#1933) emits this
// once per visit, 24 hours before it starts (and again if the visit is moved). The adopter and
// the assigned checker are both told. The video link rides here because the email must show it;
// the visit's address never does, and the recipients' accounts are resolved here.
export type ApplicationVisitReminderDueEvent = {
  visitId: string;
  applicationId: string;
  adopterId: UserId;
  rescueId: string;
  checkerUserId: UserId | null;
  visitType: string;
  mode: string;
  videoLink: string | null;
  scheduledAt: string; // RFC 3339
};

// applications.checkInStruggling — service.applications emits this when an
// adopter answers a check-in "struggling" (#1908). Fanned out to the rescue's
// staff (#1909). Ids only: the adopter's note never rides on the event.
export type ApplicationCheckInStrugglingEvent = {
  checkInId: string;
  applicationId: string;
  adopterId: UserId;
  rescueId: string;
  petId: string;
  offsetDays: number;
  mood: string;
  hasNote: boolean;
  respondedAt: string; // RFC 3339
};

// auth.userLoggedIn — service.auth publishes after every successful
// login (Phase 2.3b). service.notifications surfaces a security
// notification so the user can spot unrecognised sign-ins. Mirrors
// what GitHub / Google account-security emails do — the in-app
// channel is the cheapest first cut; an email worker can subscribe to
// the same subject later for an additional channel.
export type AuthUserLoggedInEvent = {
  userId: UserId;
  ipAddress: string | null;
  userAgent: string | null;
};

// auth.roleAssigned — service.auth publishes when an admin grants a
// user a role (e.g. promotes an adopter to rescue_staff). The user
// gets an in-app notification announcing the new role + a hint about
// the new affordances.
export type AuthRoleAssignedEvent = {
  targetUserId: UserId;
  role: string;
  assignedBy: UserId;
  reason: string | null;
};

// pets.statusChanged — service.pets publishes after every successful
// status transition (Phase 3.3b). Payload carries the pet + rescue +
// from/to status pair + optional reason; transitionedBy lives on the
// pet_status_transitions row but is not yet in the NATS payload.
//
// Phase 3.4: this service subscribes to the subject but does NOT yet
// create user-facing notifications — recipient discovery (rescue staff,
// users who favourited the pet) requires gRPC lookups into the rescue
// + pets verticals that don't exist yet (Phases 4 + 9). The subscriber
// logs receipt so we can confirm the wire path end-to-end + the contract
// stays anchored here.
export type PetStatusChangedEvent = {
  petId: string;
  rescueId: string | null;
  fromStatus: string;
  toStatus: string;
  reason: string | null;
};

// pets.deleted — service.pets publishes after soft-delete. Same
// log-only treatment as pets.statusChanged for the same reason
// (no recipient yet derivable in this service).
export type PetDeletedEvent = {
  petId: string;
  rescueId: string | null;
};

// rescue.verified — service.rescue publishes after an admin verifies
// a rescue (Phase 4.3b). Payload carries the from/to status pair so
// downstream subscribers can pick out the verified-from-pending case
// vs the reinstate-from-suspended case.
//
// Phase 4.4: log-only on the consumer side. Surfacing a user-facing
// notification needs recipient discovery (the rescue's contact_person /
// created_by) — same recipient-discovery deferral as pets.statusChanged.
export type RescueVerifiedEvent = {
  rescueId: string;
  fromStatus: string;
  toStatus: string;
  reason: string | null;
};

// rescue.rejected — service.rescue publishes when an admin rejects a
// pending application. Payload mirrors RescueVerifiedEvent (same
// emit shape on the rescue side).
export type RescueRejectedEvent = {
  rescueId: string;
  fromStatus: string;
  toStatus: string;
  reason: string | null;
};

// rescue.recruitmentApplicationSubmitted — service.rescue publishes when a
// signed-in user applies to foster or volunteer. Fanned out to the rescue's
// staff the same way as rescue.verified (RescueService.ListStaffMembers). The
// applicant's answers are not carried: staff read them in the portal.
export type RecruitmentApplicationSubmittedEvent = {
  applicationId: string;
  rescueId: string;
  userId: UserId;
  kind: 'foster' | 'volunteer';
  submittedAt: string; // RFC 3339
};

// rescue.recruitmentApplicationDecided — service.rescue publishes when staff
// approve or decline. Goes to the applicant (userId). The staff decision note
// is free text and is deliberately not carried.
export type RecruitmentApplicationDecidedEvent = {
  applicationId: string;
  rescueId: string;
  userId: UserId;
  kind: 'foster' | 'volunteer';
  status: 'approved' | 'declined';
  decidedAt: string; // RFC 3339
};

// rescue.fosterRequestSent — service.rescue publishes when staff send a placement
// request. recipientUserIds are the fosters it went to (already matched, available
// and contactable; the notifications service does no matching of its own). Ids
// only: the staff message, and anyone's name or email, are deliberately not carried.
export type RescueFosterRequestSentEvent = {
  requestId: string;
  rescueId: string;
  petId: string;
  species: string;
  size: string;
  neededBy: string; // YYYY-MM-DD
  recipientUserIds: string[];
  sentAt: string; // RFC 3339
};

// rescue.fosterRequestFilled — service.rescue publishes when staff close a placement request as
// filled. notifyUserIds are the fosters who offered to take the animal but were not chosen. Ids
// only, like rescue.fosterRequestSent.
export type RescueFosterRequestFilledEvent = {
  requestId: string;
  rescueId: string;
  petId: string;
  notifyUserIds: string[];
  filledAt: string; // RFC 3339
};

// rescue.staffInvited — service.rescue publishes when InviteStaff
// mints + persists an invitation row (Phase 4.3b). Carries the invitee
// email and the raw one-time token so auth-emails.ts can email the accept
// link (same precedent as auth.passwordResetRequested). Never logged.
export type RescueStaffInvitedEvent = {
  invitationId: string;
  rescueId: string;
  email: string;
  invitedBy: string;
  expiration: string;
  // Optional only for events published before the token was added.
  token?: string;
};

// auth.userInvited — service.auth publishes when an admin creates a
// pending user via CreateUser with send_invitation (Phase 2.4). Carries
// the raw set-password token so a downstream worker could email the
// redeem-invitation link. Still log-only on the consumer side: no SPA
// (admin or client) has a page that redeems this token, so there is no
// link to email. The auth redeem RPC exists; the page does not.
export type AuthUserInvitedEvent = {
  userId: UserId;
  email: string;
  firstName: string;
  role: string;
  invitedBy: UserId;
  token?: string;
  sendInvitation: boolean;
};

// auth.accountDeletionRequested — service.auth publishes when an admin
// schedules a GDPR Art. 17 deletion (Phase "Privacy Tools"). Unlike
// auth.userInvited, the recipient is an existing user with a real email
// on file, so this gets the full in-app + email treatment via the
// existing ACCOUNT_SECURITY notification type (the email channel
// adapter already routes that type to an inbox).
export type AuthAccountDeletionRequestedEvent = {
  userId: UserId;
  requestedBy: UserId;
  reason: string | null;
  scheduledFor: string; // RFC 3339
};

// auth.rescueRegistrationAttempted — service.auth publishes when a public
// rescue sign-up uses an email that already has an account. The sign-up
// response stays neutral (no account enumeration); the existing account
// holder is told instead, via the same ACCOUNT_SECURITY in-app + email path
// as auth.accountDeletionRequested.
export type AuthRescueRegistrationAttemptedEvent = {
  userId: UserId;
};

// auth.emailChangeRequested — service.auth publishes when a user asks to move
// their account to a new address. Carries both addresses and the raw one-time
// confirmation token so auth-emails.ts can mail the link to the new address
// and a security notice (no link, no token) to the old one. Never logged.
export type AuthEmailChangeRequestedEvent = {
  userId: UserId;
  firstName: string | null;
  oldEmail: string;
  newEmail: string;
  token: string;
  expiresAt: string; // RFC 3339
};

// auth.emailChangeConflict — service.auth publishes instead of
// auth.emailChangeRequested when the requested address already belongs to
// another account. The request answer stays neutral (no enumeration); the
// address is emailed instead. userId is the requester, not the recipient.
export type AuthEmailChangeConflictEvent = {
  userId: UserId;
  newEmail: string;
};

// rescue.staffInvitationCancelled — service.rescue publishes when an
// admin/rescue-lead cancels a pending staff invitation. Log-only: the
// invitee never had an
// account, so there's no in-app recipient, and an "invite cancelled"
// email isn't critical enough to send.
export type RescueStaffInvitationCancelledEvent = {
  invitationId: string;
  rescueId: string;
  email: string;
  cancelledBy: string;
};

// chat.messageCreated — service.chat publishes after every committed
// message insert. Payload mirrors what the gateway WS subscriber
// already consumes; the notifications subscriber uses
// `participantUserIds` to fan out an in-app NOTIFICATION_TYPE_MESSAGE_RECEIVED
// row per recipient (sender excluded — they don't need to be told
// about their own message).
export type ChatMessageCreatedEvent = {
  messageId: string;
  chatId: string;
  senderUserId: string;
  body: string;
  participantUserIds: string[];
};
