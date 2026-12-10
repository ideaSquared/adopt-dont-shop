// gRPC handlers for the email-channel surface: SendEmail,
// GetEmailPreferences, UpdateEmailPreferences.
//
// SendEmail composes template lookup → render → insert into email_queue
// → publish `notifications.email.queued` via withTransaction (publish-
// after-commit). The worker (see ../email/worker.ts) drains the queue.

import { randomUUID } from 'node:crypto';

import { hasPermission, type Principal } from '@adopt-dont-shop/authz';
import { withTransaction, type WithTransactionDeps } from '@adopt-dont-shop/events';
import type { Permission, UserId } from '@adopt-dont-shop/lib.types';
import {
  NotificationsV1,
  type EmailPreferences as EmailPreferencesProto,
  type GetEmailPreferencesRequest,
  type GetEmailPreferencesResponse,
  type SendEmailRequest,
  type SendEmailResponse,
  type UpdateEmailPreferencesRequest,
  type UpdateEmailPreferencesResponse,
} from '@adopt-dont-shop/proto';

import {
  findOrCreatePreferences,
  updatePreferences,
  type EmailPreferencesRow,
  type PreferencesPatch,
} from '../email/preferences.js';
import { findByIdempotencyKey, insertEmail } from '../email/queue.js';
import { wrapAuthoredEmailHtml } from '../email/layout.js';
import { renderEmailTemplate } from '../email/renderer.js';
import { findActiveTemplate, incrementTemplateUsage } from '../email/templates.js';
import type { EmailPriority, EmailType } from '../email/types.js';

import type { AuthUserClient } from './auth-client.js';
import { HandlerError, type HandlerDeps } from './handlers.js';

// --- Defaults --------------------------------------------------------

const DEFAULT_FROM_EMAIL = process.env.DEFAULT_FROM_EMAIL ?? 'noreply@adoptdontshop.app';
const DEFAULT_FROM_NAME = "Adopt Don't Shop";

// --- Permissions -----------------------------------------------------

const EMAIL_SEND: Permission = 'notifications.email.send';
const EMAIL_PREFS_READ_SELF: Permission = 'notifications.email-prefs.read';
const EMAIL_PREFS_READ_ANY: Permission = 'notifications.email-prefs.read:any';
const EMAIL_PREFS_WRITE_SELF: Permission = 'notifications.email-prefs.update';
const EMAIL_PREFS_WRITE_ANY: Permission = 'notifications.email-prefs.update:any';

// --- Enum maps --------------------------------------------------------

const protoTypeToDb: Record<NotificationsV1.EmailType, EmailType> = {
  [NotificationsV1.EmailType.EMAIL_TYPE_UNSPECIFIED]: 'system',
  [NotificationsV1.EmailType.EMAIL_TYPE_TRANSACTIONAL]: 'transactional',
  [NotificationsV1.EmailType.EMAIL_TYPE_NOTIFICATION]: 'notification',
  [NotificationsV1.EmailType.EMAIL_TYPE_MARKETING]: 'marketing',
  [NotificationsV1.EmailType.EMAIL_TYPE_SYSTEM]: 'system',
  [NotificationsV1.EmailType.UNRECOGNIZED]: 'system',
};

const protoPriorityToDb: Record<NotificationsV1.EmailPriority, EmailPriority> = {
  [NotificationsV1.EmailPriority.EMAIL_PRIORITY_UNSPECIFIED]: 'normal',
  [NotificationsV1.EmailPriority.EMAIL_PRIORITY_LOW]: 'low',
  [NotificationsV1.EmailPriority.EMAIL_PRIORITY_NORMAL]: 'normal',
  [NotificationsV1.EmailPriority.EMAIL_PRIORITY_HIGH]: 'high',
  [NotificationsV1.EmailPriority.EMAIL_PRIORITY_URGENT]: 'urgent',
  [NotificationsV1.EmailPriority.UNRECOGNIZED]: 'normal',
};

const dbFormatToProto = (v: 'html' | 'text' | 'both'): NotificationsV1.EmailFormat => {
  switch (v) {
    case 'html':
      return NotificationsV1.EmailFormat.EMAIL_FORMAT_HTML;
    case 'text':
      return NotificationsV1.EmailFormat.EMAIL_FORMAT_TEXT;
    case 'both':
      return NotificationsV1.EmailFormat.EMAIL_FORMAT_BOTH;
  }
};

const protoFormatToDb = (v: NotificationsV1.EmailFormat): 'html' | 'text' | 'both' | null => {
  switch (v) {
    case NotificationsV1.EmailFormat.EMAIL_FORMAT_HTML:
      return 'html';
    case NotificationsV1.EmailFormat.EMAIL_FORMAT_TEXT:
      return 'text';
    case NotificationsV1.EmailFormat.EMAIL_FORMAT_BOTH:
      return 'both';
    default:
      return null;
  }
};

const dbFrequencyToProto = (
  v: 'immediate' | 'daily' | 'weekly' | 'monthly' | 'never'
): NotificationsV1.EmailDigestFrequency => {
  switch (v) {
    case 'immediate':
      return NotificationsV1.EmailDigestFrequency.EMAIL_DIGEST_FREQUENCY_IMMEDIATE;
    case 'daily':
      return NotificationsV1.EmailDigestFrequency.EMAIL_DIGEST_FREQUENCY_DAILY;
    case 'weekly':
      return NotificationsV1.EmailDigestFrequency.EMAIL_DIGEST_FREQUENCY_WEEKLY;
    case 'monthly':
      return NotificationsV1.EmailDigestFrequency.EMAIL_DIGEST_FREQUENCY_MONTHLY;
    case 'never':
      return NotificationsV1.EmailDigestFrequency.EMAIL_DIGEST_FREQUENCY_NEVER;
  }
};

const protoFrequencyToDb = (
  v: NotificationsV1.EmailDigestFrequency
): 'immediate' | 'daily' | 'weekly' | 'monthly' | 'never' | null => {
  switch (v) {
    case NotificationsV1.EmailDigestFrequency.EMAIL_DIGEST_FREQUENCY_IMMEDIATE:
      return 'immediate';
    case NotificationsV1.EmailDigestFrequency.EMAIL_DIGEST_FREQUENCY_DAILY:
      return 'daily';
    case NotificationsV1.EmailDigestFrequency.EMAIL_DIGEST_FREQUENCY_WEEKLY:
      return 'weekly';
    case NotificationsV1.EmailDigestFrequency.EMAIL_DIGEST_FREQUENCY_MONTHLY:
      return 'monthly';
    case NotificationsV1.EmailDigestFrequency.EMAIL_DIGEST_FREQUENCY_NEVER:
      return 'never';
    default:
      return null;
  }
};

// --- Header sanitization ---------------------------------------------

// Same defense-in-depth strip the providers do, applied at the boundary
// so the row in `email_queue` never holds CRLF in a header position.
const stripHeader = (s: string): string => s.replace(/[\r\n]/g, '');
const stripHeaderOpt = (s: string | undefined): string | undefined =>
  s === undefined ? undefined : stripHeader(s);

// --- SendEmail -------------------------------------------------------

// Reuses HandlerDeps so the shared adapt() wiring passes the same deps object.
// deps.authClient?.adminGetUser binds the recipient identity to the address
// being mailed (ADS-1008). A send that carries a user_id but reaches a
// deployment with no auth client wired fails closed (INTERNAL) rather than
// skipping the binding.
export type SendEmailDeps = HandlerDeps;

// Normalise an address for comparison — trim + lowercase. Enough to bind a
// caller-supplied user_id to to_email without importing a full RFC-5321
// normaliser; the auth record and the request are both raw addresses.
// email_queue.created_by is a uuid column. A service principal such as 'svc.applications' has no
// user row, so it is stored as NULL rather than failing the insert.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const creatorOf = (principal: Principal): UserId | null =>
  UUID_PATTERN.test(principal.userId) ? (principal.userId as UserId) : null;

const normaliseAddress = (email: string): string => email.trim().toLowerCase();

// Rejects unless `userId`'s email of record equals `toEmail`. Throws
// PERMISSION_DENIED — the caller has named a user that does not own the
// address, which is exactly the suppression-bypass ADS-1008 closes.
const assertUserOwnsAddress = async (
  adminGetUser: AuthUserClient['adminGetUser'],
  userId: string,
  toEmail: string
): Promise<void> => {
  const { user } = await adminGetUser({ userId });
  const ofRecord = user?.email ? normaliseAddress(user.email) : undefined;
  if (ofRecord === undefined || ofRecord !== normaliseAddress(toEmail)) {
    throw new HandlerError(
      'PERMISSION_DENIED',
      'user_id does not match to_email; suppression cannot be bound to the recipient'
    );
  }
};

const parseJson = (input: string | undefined, fallback: object): Record<string, unknown> => {
  if (!input) {
    return fallback as Record<string, unknown>;
  }
  try {
    const parsed = JSON.parse(input) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    throw new HandlerError('INVALID_ARGUMENT', 'json field must encode an object');
  } catch (err) {
    if (err instanceof HandlerError) {
      throw err;
    }
    throw new HandlerError('INVALID_ARGUMENT', 'json field could not be parsed');
  }
};

export async function sendEmail(
  deps: SendEmailDeps,
  principal: Principal,
  req: SendEmailRequest
): Promise<SendEmailResponse> {
  // Permission gate — only system services / admins enqueue email.
  if (!hasPermission(principal, EMAIL_SEND)) {
    throw new HandlerError('PERMISSION_DENIED', `'${EMAIL_SEND}' required to enqueue email`);
  }

  // Input validation.
  if (!req.toEmail) {
    throw new HandlerError('INVALID_ARGUMENT', 'to_email is required');
  }
  const hasInline = Boolean(req.subject) && Boolean(req.htmlContent);
  const hasTemplate = Boolean(req.templateId);
  if (!hasInline && !hasTemplate) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      'either template_id or (subject + html_content) is required'
    );
  }

  const templateData = parseJson(req.templateDataJson, {});
  const metadata = parseJson(req.metadataJson, {});

  const type = protoTypeToDb[req.type] ?? 'system';
  const priority = protoPriorityToDb[req.priority] ?? 'normal';

  // Marketing mail must carry a userId so the worker can honour the
  // recipient's opt-out before sending — email_preferences is user-keyed, so
  // a userId-less marketing send would bypass suppression entirely.
  if (type === 'marketing' && !req.userId) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      "user_id is required for 'marketing' email so recipient opt-outs are honoured"
    );
  }

  // Bind the recipient identity to the address actually being mailed
  // (ADS-1008). The worker's opt-out / blacklist suppression keys off user_id,
  // not to_email, so a user_id that does NOT own to_email would let a caller
  // reach an opted-out or bounce-blacklisted address by naming an unrelated,
  // non-suppressed user. Require the supplied user_id's email of record to
  // equal to_email. This is a security control, so it fails CLOSED: if a
  // user_id is supplied but no auth client is wired to verify it, refuse the
  // send rather than let a misconfigured deploy reopen the bypass.
  if (req.userId) {
    const adminGetUser = deps.authClient?.adminGetUser;
    if (!adminGetUser) {
      throw new HandlerError(
        'INTERNAL',
        'cannot verify recipient identity: auth client unavailable'
      );
    }
    await assertUserOwnsAddress(adminGetUser, req.userId, req.toEmail);
  }

  // Resolve subject / html / text — template wins when present.
  let subject: string;
  let htmlContent: string;
  let textContent: string | null;
  let templateId: string | null = null;

  // Idempotency short-circuit (outside the transaction — read-only).
  if (req.idempotencyKey) {
    const existing = await findByIdempotencyKey(deps.pool, req.idempotencyKey);
    if (existing) {
      return { emailId: existing.email_id, alreadyQueued: true };
    }
  }

  if (hasTemplate) {
    const tpl = await findActiveTemplate(deps.pool, req.templateId!);
    if (!tpl) {
      throw new HandlerError('NOT_FOUND', `template '${req.templateId}' not found or not active`);
    }
    const rendered = renderEmailTemplate(tpl, templateData);
    subject = rendered.subject;
    htmlContent = rendered.htmlContent;
    textContent = rendered.textContent;
    templateId = tpl.templateId;
  } else {
    subject = req.subject ?? '';
    htmlContent = req.htmlContent ?? '';
    textContent = req.textContent ?? null;
  }

  // Authored HTML (template or inline) goes out in the same branded layout as
  // every other email.
  if (!deps.frontendUrl) {
    throw new HandlerError('INTERNAL', 'cannot lay out the email: frontend URL unavailable');
  }
  htmlContent = wrapAuthoredEmailHtml({ siteUrl: deps.frontendUrl, subject, html: htmlContent });

  const emailId = randomUUID();
  let alreadyQueued = false;

  await withTransaction(deps, async ({ client, publish }) => {
    try {
      await insertEmail(client, {
        emailId,
        templateId,
        fromEmail: stripHeader(req.fromEmail ?? DEFAULT_FROM_EMAIL),
        fromName: stripHeaderOpt(req.fromName ?? DEFAULT_FROM_NAME),
        toEmail: stripHeader(req.toEmail),
        toName: stripHeaderOpt(req.toName),
        ccEmails: (req.ccEmails ?? []).map(stripHeader),
        bccEmails: (req.bccEmails ?? []).map(stripHeader),
        replyToEmail: stripHeaderOpt(req.replyToEmail),
        subject: stripHeader(subject),
        htmlContent,
        textContent,
        templateData,
        attachments: [],
        type,
        priority,
        scheduledFor: req.scheduledFor ? new Date(req.scheduledFor) : null,
        metadata,
        campaignId: req.campaignId ?? null,
        userId: req.userId ?? null,
        tags: req.tags ?? [],
        idempotencyKey: req.idempotencyKey ?? null,
        createdBy: creatorOf(principal),
      });
    } catch (err) {
      // Unique-violation on idempotency_key — another caller raced us.
      // Re-query and return the existing row.
      const pgErr = err as { code?: string; constraint?: string };
      if (
        pgErr.code === '23505' &&
        pgErr.constraint === 'email_queue_idempotency_key_unique' &&
        req.idempotencyKey
      ) {
        const existing = await findByIdempotencyKey(client, req.idempotencyKey);
        if (existing) {
          alreadyQueued = true;
          return;
        }
      }
      throw err;
    }

    if (templateId) {
      await incrementTemplateUsage(client, templateId);
    }

    publish({
      type: 'notifications.email.queued',
      id: `notifications.email.queued.${emailId}`,
      payload: { emailId, userId: req.userId ?? null, type, priority },
    });
  });

  if (alreadyQueued) {
    // The race-loser case: a concurrent insert with the same idempotency
    // key won. Re-resolve emailId by looking up the existing row.
    const existing = await findByIdempotencyKey(deps.pool, req.idempotencyKey!);
    return { emailId: existing?.email_id ?? emailId, alreadyQueued: true };
  }

  return { emailId, alreadyQueued: false };
}

// --- GetEmailPreferences ---------------------------------------------

// Same deps shape as the rest of the service — keeps the grpc adapter's
// type signature uniform even though preferences handlers don't publish
// NATS events.
export type EmailPrefsDeps = WithTransactionDeps;

const rowToProto = (row: EmailPreferencesRow): EmailPreferencesProto => ({
  preferenceId: row.preference_id,
  userId: row.user_id,
  isEmailEnabled: row.is_email_enabled,
  globalUnsubscribe: row.global_unsubscribe,
  preferencesJson: JSON.stringify(row.preferences),
  language: row.language,
  timezone: row.timezone,
  emailFormat: dbFormatToProto(row.email_format),
  digestFrequency: dbFrequencyToProto(row.digest_frequency),
  digestTime: row.digest_time,
  unsubscribeToken: row.unsubscribe_token,
  lastDigestSent: row.last_digest_sent?.toISOString(),
  bounceCount: row.bounce_count,
  lastBounceAt: row.last_bounce_at?.toISOString(),
  isBlacklisted: row.is_blacklisted,
  blacklistReason: row.blacklist_reason ?? undefined,
  blacklistedAt: row.blacklisted_at?.toISOString(),
  metadataJson: JSON.stringify(row.metadata),
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

const resolveTargetUserId = (
  principal: Principal,
  requested: string | undefined,
  readAny: Permission,
  writeAny?: Permission
): string => {
  const target = requested || (principal.userId as string);
  if (target === principal.userId) {
    return target;
  }
  // Cross-user — must have the :any variant.
  const perm = writeAny ?? readAny;
  if (!hasPermission(principal, perm)) {
    throw new HandlerError(
      'PERMISSION_DENIED',
      `'${perm}' required to access another user's email preferences`
    );
  }
  return target;
};

export async function getEmailPreferences(
  deps: EmailPrefsDeps,
  principal: Principal,
  req: GetEmailPreferencesRequest
): Promise<GetEmailPreferencesResponse> {
  // Self-read: gate on EMAIL_PREFS_READ_SELF (any authenticated user).
  if (!hasPermission(principal, EMAIL_PREFS_READ_SELF)) {
    throw new HandlerError('PERMISSION_DENIED', `'${EMAIL_PREFS_READ_SELF}' required`);
  }
  const userId = resolveTargetUserId(principal, req.userId, EMAIL_PREFS_READ_ANY);
  const row = await findOrCreatePreferences(deps.pool, userId);
  return { preferences: rowToProto(row) };
}

// --- UpdateEmailPreferences ------------------------------------------

export async function updateEmailPreferences(
  deps: EmailPrefsDeps,
  principal: Principal,
  req: UpdateEmailPreferencesRequest
): Promise<UpdateEmailPreferencesResponse> {
  if (!hasPermission(principal, EMAIL_PREFS_WRITE_SELF)) {
    throw new HandlerError('PERMISSION_DENIED', `'${EMAIL_PREFS_WRITE_SELF}' required`);
  }
  const userId = resolveTargetUserId(
    principal,
    req.userId,
    EMAIL_PREFS_READ_ANY,
    EMAIL_PREFS_WRITE_ANY
  );

  const patch: PreferencesPatch = {};
  if (req.isEmailEnabled !== undefined) {
    patch.isEmailEnabled = req.isEmailEnabled;
  }
  if (req.globalUnsubscribe !== undefined) {
    patch.globalUnsubscribe = req.globalUnsubscribe;
  }
  if (req.preferencesJson !== undefined) {
    try {
      const parsed = JSON.parse(req.preferencesJson) as unknown;
      if (!Array.isArray(parsed)) {
        throw new HandlerError('INVALID_ARGUMENT', 'preferences_json must encode an array');
      }
      patch.preferences = parsed as Array<Record<string, unknown>>;
    } catch (err) {
      if (err instanceof HandlerError) {
        throw err;
      }
      throw new HandlerError('INVALID_ARGUMENT', 'preferences_json could not be parsed');
    }
  }
  if (req.language !== undefined) {
    patch.language = req.language;
  }
  if (req.timezone !== undefined) {
    patch.timezone = req.timezone;
  }
  const fmt = protoFormatToDb(req.emailFormat);
  if (fmt) {
    patch.emailFormat = fmt;
  }
  const freq = protoFrequencyToDb(req.digestFrequency);
  if (freq) {
    patch.digestFrequency = freq;
  }
  if (req.digestTime !== undefined) {
    patch.digestTime = req.digestTime;
  }

  const updated = await updatePreferences(deps.pool, userId, patch);
  return { preferences: rowToProto(updated) };
}
