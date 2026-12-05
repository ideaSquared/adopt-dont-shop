// Verification, password-reset, email-change and rescue staff invitation emails.
//
// service.auth publishes auth.userRegistered (new account, and the resend
// variant), auth.passwordResetRequested, and auth.emailChangeRequested /
// auth.emailChangeConflict; service.rescue publishes rescue.staffInvited (the
// invitee has no account yet, so no first name).
// Each carries the recipient's address and, where there is a link, the raw
// one-time token. This module turns them into
// queued emails for the existing email worker (email_queue), keyed so a
// redelivered event never sends a second email.
//
// Why these do not go through the notification -> notifications.created ->
// email channel adapter path used for in-app notifications: that path stores
// the message in notifications.notifications (visible in the in-app list) and
// renders it as plain escaped text. A one-time token should not be persisted
// in an in-app row, and the link has to be clickable. The email_queue row is
// the only place the link is stored.
//
// The event carries the token, so the notifications service never reads the
// auth schema. The token and the address are never logged.

import { createHash, randomUUID } from 'node:crypto';

import type { NatsConnection } from 'nats';
import type { Pool } from 'pg';

import { subscribe, type SubscriptionHandle } from '@adopt-dont-shop/events';

import { renderEmailLayout } from '../email/layout.js';
import { insertEmail } from '../email/queue.js';

import type {
  AuthEmailChangeConflictEvent,
  AuthEmailChangeRequestedEvent,
  RescueStaffInvitedEvent,
} from './event-types.js';
import { type ServiceLogger } from '../logger.js';

export type AuthEmailConfig = {
  // Client app origin the links point at (FRONTEND_URL).
  frontendUrl: string;
  // Rescue app origin the staff invitation link points at (RESCUE_FRONTEND_URL).
  rescueAppUrl: string;
  // Admin app origin the reset link points at for admin-side users
  // (ADMIN_FRONTEND_URL).
  adminAppUrl: string;
  fromEmail: string;
  fromName: string;
};

export type RegisterAuthEmailSubscribersOptions = {
  nats: NatsConnection;
  pool: Pool;
  logger: ServiceLogger;
  config: AuthEmailConfig;
  onError: (err: unknown, ctx: { subject: string }) => void;
  // Injectable clock for tests.
  now?: () => Date;
};

// auth.userRegistered — also published by the resend-verification and the
// rescue-owner sign-up paths, with a different event id each time.
type UserRegisteredEvent = {
  userId?: string;
  email?: string;
  firstName?: string;
  verificationToken?: string;
  verificationExpiresAt?: string;
};

type PasswordResetRequestedEvent = {
  userId?: string;
  email?: string;
  firstName?: string;
  // auth.users.user_type. Absent on events published before it rode along.
  userType?: string;
  resetToken?: string;
  resetExpiresAt?: string;
};

const DURABLE_PREFIX = 'notifications-workers';
const durableFor = (subject: string): string => `${DURABLE_PREFIX}-${subject.replace(/\./g, '-')}`;

const APP_NAME = "Adopt Don't Shop";

type RenderedEmail = { subject: string; html: string; text: string };

const link = (frontendUrl: string, path: string, token: string): string =>
  `${frontendUrl.replace(/\/+$/, '')}${path}?token=${encodeURIComponent(token)}`;

// "8 November 2026 at 14:30 UTC" — fixed zone so the wording does not depend on
// the server's locale or timezone.
const formatExpiry = (iso: string | undefined): string | undefined => {
  if (!iso) {
    return undefined;
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return undefined;
  }
  const day = date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const time = date.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  });
  return `${day} at ${time} UTC`;
};

const render = (parts: {
  siteUrl: string;
  subject: string;
  heading: string;
  greetingName: string | undefined;
  lines: string[];
  linkText: string;
  url: string;
  expiry: string | undefined;
  closing: string;
}): RenderedEmail => {
  const greeting = parts.greetingName ? `Hello ${parts.greetingName},` : 'Hello,';
  const expiryLine = parts.expiry
    ? `This link can only be used once and expires on ${parts.expiry}.`
    : 'This link can only be used once.';
  const text = [
    greeting,
    '',
    ...parts.lines,
    '',
    parts.url,
    '',
    expiryLine,
    parts.closing,
    '',
    `The ${APP_NAME} team`,
  ].join('\n');
  const html = renderEmailLayout({
    siteUrl: parts.siteUrl,
    heading: parts.heading,
    paragraphs: [greeting, ...parts.lines],
    action: { label: parts.linkText, url: parts.url },
    footnotes: [expiryLine, parts.closing],
  });
  return { subject: parts.subject, html, text };
};

// An email with no action link: security notices that must not carry a token.
// The only links are the footer's privacy policy and terms.
const renderNotice = (parts: {
  siteUrl: string;
  subject: string;
  heading: string;
  greetingName: string | null | undefined;
  lines: string[];
}): RenderedEmail => {
  const greeting = parts.greetingName ? `Hello ${parts.greetingName},` : 'Hello,';
  const text = [greeting, '', ...parts.lines, '', `The ${APP_NAME} team`].join('\n');
  const html = renderEmailLayout({
    siteUrl: parts.siteUrl,
    heading: parts.heading,
    paragraphs: [greeting, ...parts.lines],
  });
  return { subject: parts.subject, html, text };
};

// "n•••@example.com": enough for the account holder to recognise the address,
// not enough to hand it to whoever reads the old inbox.
const maskEmail = (email: string): string => {
  const at = email.lastIndexOf('@');
  return at < 1 ? '•••' : `${email[0]}•••${email.slice(at)}`;
};

export const renderVerificationEmail = (
  event: UserRegisteredEvent,
  frontendUrl: string
): RenderedEmail =>
  render({
    siteUrl: frontendUrl,
    subject: `Verify your email address for ${APP_NAME}`,
    heading: 'Verify your email address',
    greetingName: event.firstName,
    lines: [
      `Thank you for signing up to ${APP_NAME}. Please confirm your email address to finish setting up your account.`,
    ],
    linkText: 'Verify my email address',
    url: link(frontendUrl, '/verify-email', event.verificationToken ?? ''),
    expiry: formatExpiry(event.verificationExpiresAt),
    closing: 'If you did not create an account, you can ignore this email.',
  });

const ADMIN_APP_USER_TYPES: ReadonlySet<string> = new Set([
  'admin',
  'moderator',
  'super_admin',
  'support_agent',
]);

// The reset link opens the app the user signs in to. Anything unrecognised,
// including an event with no userType, goes to the client app as before.
const resetAppUrlFor = (userType: string | undefined, config: AuthEmailConfig): string => {
  if (userType === 'rescue_staff') {
    return config.rescueAppUrl;
  }
  if (userType && ADMIN_APP_USER_TYPES.has(userType)) {
    return config.adminAppUrl;
  }
  return config.frontendUrl;
};

export const renderPasswordResetEmail = (
  event: PasswordResetRequestedEvent,
  config: AuthEmailConfig
): RenderedEmail =>
  render({
    siteUrl: config.frontendUrl,
    subject: `Reset your password for ${APP_NAME}`,
    heading: 'Reset your password',
    greetingName: event.firstName,
    lines: [`We received a request to reset the password for your ${APP_NAME} account.`],
    linkText: 'Choose a new password',
    url: link(resetAppUrlFor(event.userType, config), '/reset-password', event.resetToken ?? ''),
    expiry: formatExpiry(event.resetExpiresAt),
    closing:
      'If you did not ask for this, you can ignore this email and your password will stay the same.',
  });

export const renderStaffInvitationEmail = (
  event: RescueStaffInvitedEvent,
  config: AuthEmailConfig
): RenderedEmail =>
  render({
    siteUrl: config.frontendUrl,
    subject: `You have been invited to join a rescue on ${APP_NAME}`,
    heading: 'You have been invited to join a rescue',
    greetingName: undefined,
    lines: [
      `You have been invited to join a rescue team on ${APP_NAME}. Accept the invitation to set up your account and start helping animals find homes.`,
    ],
    linkText: 'Accept the invitation',
    url: link(config.rescueAppUrl, '/accept-invitation', event.token ?? ''),
    expiry: formatExpiry(event.expiration),
    closing: 'If you were not expecting this invitation, you can ignore this email.',
  });

export const renderEmailChangeConfirmationEmail = (
  event: AuthEmailChangeRequestedEvent,
  frontendUrl: string
): RenderedEmail =>
  render({
    siteUrl: frontendUrl,
    subject: `Confirm your new email address for ${APP_NAME}`,
    heading: 'Confirm your new email address',
    greetingName: event.firstName ?? undefined,
    lines: [
      `We received a request to change the email address on your ${APP_NAME} account to this one. Please confirm it to finish the change.`,
      'Your email address will not change until you confirm, and you will need to sign in again afterwards.',
    ],
    linkText: 'Confirm my new email address',
    url: link(frontendUrl, '/confirm-email-change', event.token),
    expiry: formatExpiry(event.expiresAt),
    closing: 'If you did not ask for this, you can ignore this email.',
  });

export const renderEmailChangeNoticeEmail = (
  event: AuthEmailChangeRequestedEvent,
  frontendUrl: string
): RenderedEmail =>
  renderNotice({
    siteUrl: frontendUrl,
    subject: `Email address change requested for your ${APP_NAME} account`,
    heading: 'Email address change requested',
    greetingName: event.firstName,
    lines: [
      `Someone asked to change the email address on your ${APP_NAME} account to ${maskEmail(event.newEmail)}.`,
      'The change only happens once the new address is confirmed. Until then, this address stays on your account.',
      'If this was not you, please contact support straight away and change your password.',
    ],
  });

export const renderEmailChangeConflictEmail = (frontendUrl: string): RenderedEmail =>
  renderNotice({
    siteUrl: frontendUrl,
    subject: `This email address already has an account on ${APP_NAME}`,
    heading: 'This email address already has an account',
    greetingName: undefined,
    lines: [
      `Someone tried to move a ${APP_NAME} account to this email address, but this address already has an account, so nothing was changed.`,
      'If you want to use this address, sign in with it instead. If you have forgotten the password, you can reset it from the sign-in page.',
      'If this was not you, you can ignore this email.',
    ],
  });

// A replayed event can outlive its token (JetStream keeps events for days;
// verification links last 24 hours and reset links one hour). An email whose
// link is already dead only confuses, so the event is acknowledged unsent.
const isExpired = (expiresAt: string | undefined, now: Date): boolean => {
  if (!expiresAt) {
    return false;
  }
  const expiry = new Date(expiresAt).getTime();
  return !Number.isNaN(expiry) && expiry <= now.getTime();
};

// email_queue.idempotency_key is varchar(64): hash the namespaced event id
// (UUID-based ids make the readable key longer than that).
const idempotencyKeyFor = (subject: string, eventId: string): string =>
  createHash('sha256').update(`auth-email:${subject}:${eventId}`).digest('hex');

const enqueue = async (
  opts: RegisterAuthEmailSubscribersOptions,
  subject: string,
  eventId: string | undefined,
  event: { userId?: string; email?: string; firstName?: string },
  email: RenderedEmail
): Promise<void> => {
  try {
    await insertEmail(opts.pool, {
      emailId: randomUUID(),
      fromEmail: opts.config.fromEmail,
      fromName: opts.config.fromName,
      toEmail: event.email as string,
      toName: event.firstName ?? null,
      subject: email.subject,
      htmlContent: email.html,
      textContent: email.text,
      type: 'transactional',
      priority: 'high',
      userId: event.userId ?? null,
      // Deterministic per event id: a redelivery hits the unique constraint
      // instead of sending the email twice. The resend variant has its own id.
      idempotencyKey: eventId ? idempotencyKeyFor(subject, eventId) : null,
      // Exempt from the optional email preferences (see isEmailChannelOpen).
      metadata: { essential: true },
    });
    // Identifiers only: never the address or the token.
    opts.logger.info('auth email queued', { subject, userId: event.userId });
  } catch (err) {
    const pgErr = err as { code?: string; constraint?: string };
    if (pgErr.code === '23505' && pgErr.constraint === 'email_queue_idempotency_key_unique') {
      return;
    }
    throw err;
  }
};

export const registerAuthEmailSubscribers = (
  opts: RegisterAuthEmailSubscribersOptions
): SubscriptionHandle[] => [
  subscribe<UserRegisteredEvent>(
    opts.nats,
    {
      subject: 'auth.userRegistered',
      durable: durableFor('auth.userRegistered'),
      onError: opts.onError,
    },
    async (event, meta) => {
      if (!event.email || !event.verificationToken) {
        return;
      }
      if (isExpired(event.verificationExpiresAt, (opts.now ?? (() => new Date()))())) {
        return;
      }
      await enqueue(
        opts,
        'auth.userRegistered',
        meta.id,
        event,
        renderVerificationEmail(event, opts.config.frontendUrl)
      );
    }
  ),
  subscribe<PasswordResetRequestedEvent>(
    opts.nats,
    {
      subject: 'auth.passwordResetRequested',
      durable: durableFor('auth.passwordResetRequested'),
      onError: opts.onError,
    },
    async (event, meta) => {
      if (!event.email || !event.resetToken) {
        return;
      }
      if (isExpired(event.resetExpiresAt, (opts.now ?? (() => new Date()))())) {
        return;
      }
      await enqueue(
        opts,
        'auth.passwordResetRequested',
        meta.id,
        event,
        renderPasswordResetEmail(event, opts.config)
      );
    }
  ),
  subscribe<RescueStaffInvitedEvent>(
    opts.nats,
    {
      subject: 'rescue.staffInvited',
      durable: durableFor('rescue.staffInvited'),
      onError: opts.onError,
    },
    async (event, meta) => {
      // No token: an event published before the token rode along has nothing
      // useful to send.
      if (!event.email || !event.token) {
        return;
      }
      if (isExpired(event.expiration, (opts.now ?? (() => new Date()))())) {
        return;
      }
      await enqueue(
        opts,
        'rescue.staffInvited',
        meta.id,
        // The invitee has no user id; the queue row is keyed on the event id.
        { email: event.email },
        renderStaffInvitationEmail(event, opts.config)
      );
    }
  ),
  subscribe<AuthEmailChangeRequestedEvent>(
    opts.nats,
    {
      subject: 'auth.emailChangeRequested',
      durable: durableFor('auth.emailChangeRequested'),
      onError: opts.onError,
    },
    async (event, meta) => {
      if (!event.newEmail || !event.token) {
        return;
      }
      if (isExpired(event.expiresAt, (opts.now ?? (() => new Date()))())) {
        return;
      }
      const recipient = { userId: event.userId, firstName: event.firstName ?? undefined };
      // One event, two emails: each gets its own idempotency key.
      await enqueue(
        opts,
        'auth.emailChangeRequested',
        meta.id && `${meta.id}:new-address`,
        { ...recipient, email: event.newEmail },
        renderEmailChangeConfirmationEmail(event, opts.config.frontendUrl)
      );
      if (!event.oldEmail) {
        return;
      }
      await enqueue(
        opts,
        'auth.emailChangeRequested',
        meta.id && `${meta.id}:old-address`,
        { ...recipient, email: event.oldEmail },
        renderEmailChangeNoticeEmail(event, opts.config.frontendUrl)
      );
    }
  ),
  subscribe<AuthEmailChangeConflictEvent>(
    opts.nats,
    {
      subject: 'auth.emailChangeConflict',
      durable: durableFor('auth.emailChangeConflict'),
      onError: opts.onError,
    },
    async (event, meta) => {
      if (!event.newEmail) {
        return;
      }
      await enqueue(
        opts,
        'auth.emailChangeConflict',
        meta.id,
        // The recipient is another account's address, not the requester, so
        // the queue row carries no user id.
        { email: event.newEmail },
        renderEmailChangeConflictEmail(opts.config.frontendUrl)
      );
    }
  ),
];
