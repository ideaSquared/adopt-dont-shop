import { z } from 'zod';

import { EMAILS_QUEUE_MANAGE } from '@adopt-dont-shop/lib.types';

import { OpsError } from './errors.js';
import type { CallDownstream, JsonObject } from './registry.js';

// `pnpm ops demo latest-email <address>`: staging sends no email, so this
// shows the links from the most recent email queued for an address. It is a
// write entry only because in-process commands are; it changes nothing.

const RequestSchema = z.object({ toEmail: z.email() });

const parseRequest = (request: JsonObject): z.infer<typeof RequestSchema> => {
  const parsed = RequestSchema.safeParse(request);
  if (!parsed.success) {
    throw new OpsError(
      'INVALID_ARGUMENT',
      'toEmail is not an email address',
      'Pass the address the email was for: `pnpm ops demo latest-email tester@example.com`.'
    );
  }
  return parsed.data;
};

export const validateLatestEmailRequest = (request: JsonObject): void => {
  parseRequest(request);
};

export const latestDemoEmail = async (
  request: JsonObject,
  call: CallDownstream
): Promise<JsonObject> => {
  const { toEmail } = parseRequest(request);
  const email = await call(
    'notifications.GetLatestQueuedEmail',
    { toEmail },
    { permissions: [EMAILS_QUEUE_MANAGE] }
  );
  return { subject: email.subject, links: email.links, queuedAt: email.queuedAt };
};
