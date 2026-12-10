// Email channel adapter — the missing sibling of the push worker.
//
// Subscribes to `notifications.created` and, for the transactional
// notification types that warrant an email, enqueues one into email_queue
// (the existing email worker then sends it). This is what makes domain
// events (applications.approved, rescue.staffInvited, …) actually reach a
// user's inbox; before this, the subscriber translators only ever wrote an
// in-app row and the "email fires from a sibling worker" comment was a
// promise with no implementation.
//
// Dedup is via the email_queue idempotency key (deterministic per
// notification): a redelivered event hits the unique constraint instead of
// enqueuing a second email — no processed_events row needed, the insert IS
// the claim and it's atomic with the enqueue.

import { randomUUID } from 'node:crypto';

import type { NatsConnection } from 'nats';
import type { Pool } from 'pg';

import { subscribe, type SubscriptionHandle } from '@adopt-dont-shop/events';

import { loadNotificationPrefs, shouldDeliver } from '../preferences-gate.js';

import { renderCheckInEmail } from './check-in-email.js';
import { renderEmailLayout } from './layout.js';
import { insertEmail } from './queue.js';
import { type ServiceLogger } from '../logger.js';

const DURABLE = 'notifications-email-channel';

// Types that warrant a transactional email alongside the in-app record.
// High-frequency / low-importance types (chat messages, the pet feed,
// marketing) are intentionally excluded — emailing each would be spam, and
// the in-app channel + digest already cover them. Category + channel
// preferences still gate everything below via shouldDeliver.
const EMAIL_WORTHY_TYPES = new Set<string>([
  'application_status',
  'adoption_approved',
  'adoption_rejected',
  'home_visit_scheduled',
  'interview_scheduled',
  'reference_request',
  'account_security',
  'rescue_invitation',
  // ADS-1270: the weekly-digest job creates its notification with type
  // 'reminder' (uncategorised — see preferences-gate.ts's categoryEnabled
  // default — so only the channel-level emailEnabled toggle gates it, on
  // top of the job's own email_preferences.digest_frequency consent check).
  'reminder',
  // #1907: post-adoption check-in prompts, gated by applicationUpdates.
  'follow_up',
  // #1925: a rescue asking its fosters who can take an animal, gated by rescueUpdates.
  'foster_request',
]);

export type Recipient = { email: string; name?: string };
export type ResolveRecipient = (userId: string) => Promise<Recipient | null>;

type NotificationCreatedEvent = {
  notificationId: string;
  userId: string;
  type: string;
  channel: string;
};

type NotificationRowLite = {
  title: string;
  message: string;
  // jsonb; an `actionUrl` string is rendered as a link in the email.
  data?: Record<string, unknown> | null;
};

export type EmailChannelWorkerOptions = {
  pool: Pool;
  nats: NatsConnection;
  logger: ServiceLogger;
  resolveRecipient: ResolveRecipient;
  fromEmail: string;
  fromName: string;
  // Client app origin, for the footer's privacy policy and terms links.
  frontendUrl: string;
};

export type RunningEmailChannelWorker = { stop: () => Promise<void> };

const actionUrlOf = (data: NotificationRowLite['data']): string | undefined => {
  const url = data?.actionUrl;
  return typeof url === 'string' && /^https?:\/\//.test(url) ? url : undefined;
};

const renderHtml = (siteUrl: string, title: string, message: string, actionUrl?: string): string =>
  renderEmailLayout({
    siteUrl,
    heading: title,
    paragraphs: [message],
    action: actionUrl ? { label: 'View details', url: actionUrl } : undefined,
  });

type RenderedEmail = { subject: string; html: string; text: string };

// A type with its own template renders through it; every other type gets the
// generic title + message body.
const renderEmail = (
  type: string,
  row: NotificationRowLite,
  recipient: Recipient,
  siteUrl: string
): RenderedEmail => {
  const actionUrl = actionUrlOf(row.data);
  if (type === 'follow_up') {
    return renderCheckInEmail({
      siteUrl,
      title: row.title,
      message: row.message,
      actionUrl,
      recipientName: recipient.name,
    });
  }
  return {
    subject: row.title,
    html: renderHtml(siteUrl, row.title, row.message, actionUrl),
    text: actionUrl ? `${row.message}\n\n${actionUrl}` : row.message,
  };
};

export const startEmailChannelWorker = (
  opts: EmailChannelWorkerOptions
): RunningEmailChannelWorker => {
  const subscription: SubscriptionHandle = subscribe<NotificationCreatedEvent>(
    opts.nats,
    {
      subject: 'notifications.created',
      durable: DURABLE,
      onError: err => opts.logger.error('email.channel.subscriber_error', {}, err),
    },
    async ev => {
      if (!ev.userId || !EMAIL_WORTHY_TYPES.has(ev.type)) {
        return;
      }

      const prefs = await loadNotificationPrefs(opts.pool, ev.userId);
      if (!shouldDeliver(prefs, { type: ev.type, channel: 'email', now: new Date() })) {
        return;
      }

      const rows = await opts.pool.query<NotificationRowLite>(
        `SELECT title, message, data FROM notifications.notifications WHERE notification_id = $1`,
        [ev.notificationId]
      );
      const row = rows.rows[0];
      if (!row) {
        return;
      }

      const recipient = await opts.resolveRecipient(ev.userId);
      if (!recipient) {
        opts.logger.warn('email.channel.no_recipient', {
          userId: ev.userId,
          notificationId: ev.notificationId,
        });
        return;
      }

      const email = renderEmail(ev.type, row, recipient, opts.frontendUrl);
      try {
        await insertEmail(opts.pool, {
          emailId: randomUUID(),
          fromEmail: opts.fromEmail,
          fromName: opts.fromName,
          toEmail: recipient.email,
          toName: recipient.name ?? null,
          subject: email.subject,
          htmlContent: email.html,
          textContent: email.text,
          type: 'notification',
          priority: 'normal',
          userId: ev.userId,
          // Deterministic key → a redelivered notifications.created hits the
          // unique constraint instead of enqueuing a duplicate email.
          idempotencyKey: `notif-email:${ev.notificationId}`,
        });
      } catch (err) {
        const pgErr = err as { code?: string; constraint?: string };
        if (pgErr.code === '23505' && pgErr.constraint === 'email_queue_idempotency_key_unique') {
          // Already enqueued for this notification — a redelivery no-op.
          return;
        }
        throw err;
      }
    }
  );

  opts.logger.info('email channel worker started', { subject: 'notifications.created' });
  return {
    stop: async () => {
      await subscription.drain().catch(() => undefined);
    },
  };
};
