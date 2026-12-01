// Read back a queued email, for environments that send none.
//
// With EMAIL_PROVIDER=console or mailpit no email reaches a real inbox, so a
// tester has none to open a verification, reset or invitation link from. The rendered
// email is still in email_queue; this returns its links. Logging them is not
// an option: one-time tokens never go to the logs (ADS-1257).

import { requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { EMAILS_QUEUE_MANAGE } from '@adopt-dont-shop/lib.types';
import type { NotificationsV1 } from '@adopt-dont-shop/proto';

import { HandlerError, type HandlerDeps } from './handlers.js';

type QueuedEmailRow = {
  email_id: string;
  subject: string;
  html_content: string;
  created_at: Date;
};

// The renderer HTML-escapes each URL into its href.
const linksIn = (html: string): string[] =>
  [...html.matchAll(/href="([^"]+)"/g)].map(match => match[1].replaceAll('&amp;', '&'));

export async function getLatestQueuedEmail(
  deps: HandlerDeps,
  principal: Principal,
  req: NotificationsV1.GetLatestQueuedEmailRequest
): Promise<NotificationsV1.GetLatestQueuedEmailResponse> {
  if (!requirePermission(principal, EMAILS_QUEUE_MANAGE)) {
    throw new HandlerError('PERMISSION_DENIED', `'${EMAILS_QUEUE_MANAGE}' required`);
  }
  if (!deps.emailDeliveryOff) {
    throw new HandlerError(
      'PERMISSION_DENIED',
      'queued emails can only be read where email delivery is switched off'
    );
  }
  if (!req.toEmail) {
    throw new HandlerError('INVALID_ARGUMENT', 'to_email is required');
  }

  const { rows } = await deps.pool.query<QueuedEmailRow>(
    `SELECT email_id, subject, html_content, created_at
       FROM email_queue
      WHERE lower(to_email) = lower($1)
      ORDER BY created_at DESC
      LIMIT 1`,
    [req.toEmail]
  );
  if (!rows[0]) {
    throw new HandlerError('NOT_FOUND', 'no email has been queued for that address');
  }
  return {
    emailId: rows[0].email_id,
    subject: rows[0].subject,
    links: linksIn(rows[0].html_content),
    queuedAt: rows[0].created_at.toISOString(),
  };
}
