import { z } from 'zod';

import {
  ADMIN_USERS_DEACTIVATE,
  ADMIN_USERS_READ,
  NOTIFICATIONS_CREATE,
  NOTIFICATIONS_DELETE,
  NOTIFICATIONS_UPDATE,
  NOTIFICATIONS_VIEW,
} from '@adopt-dont-shop/lib.types';

import { createDemoAdopter, isDemoEmail } from './demo-accounts.js';
import { arrayAt, objectAt, str } from './demo-rescue.js';
import { OpsError } from './errors.js';
import type { CallDownstream, DownstreamStep, JsonObject } from './registry.js';

// `pnpm ops demo create-notifications` / `delete-notifications`: a demo adopter
// with a few in-app notifications, for testing the bell and the notifications
// list in the client app in dev and staging. Each notification is made with
// notifications.Create, which targets one user id (Broadcast and
// BulkCreateNotifications are never used, so no real user is reached). Marking
// read and deleting are scoped to the notification's owner by the notifications
// service, so those steps run as the demo adopter. Nothing rolls back across
// calls: a failure names the account that already exists.

const MAX_COUNT = 6;
const DEFAULT_COUNT = 5;
const LIST_LIMIT = 100;

type DemoNotification = {
  readonly type: string;
  readonly priority: string;
  readonly title: string;
  readonly message: string;
  readonly read: boolean;
};

// Varied types and priorities, alternating unread and read so any count of 2
// or more shows both.
const NOTIFICATIONS: readonly DemoNotification[] = [
  {
    type: 'NOTIFICATION_TYPE_APPLICATION_STATUS',
    priority: 'NOTIFICATION_PRIORITY_HIGH',
    title: 'Your application is under review',
    message: 'A demo rescue has started reviewing your adoption application.',
    read: false,
  },
  {
    type: 'NOTIFICATION_TYPE_MESSAGE_RECEIVED',
    priority: 'NOTIFICATION_PRIORITY_NORMAL',
    title: 'New message from a rescue',
    message: 'A demo rescue sent you a message about your application.',
    read: true,
  },
  {
    type: 'NOTIFICATION_TYPE_PET_AVAILABLE',
    priority: 'NOTIFICATION_PRIORITY_NORMAL',
    title: 'A pet you might like is available',
    message: 'A new demo pet matching your preferences is looking for a home.',
    read: false,
  },
  {
    type: 'NOTIFICATION_TYPE_REMINDER',
    priority: 'NOTIFICATION_PRIORITY_LOW',
    title: 'Complete your adopter profile',
    message: 'Add a few details to your profile to help rescues get to know you.',
    read: true,
  },
  {
    type: 'NOTIFICATION_TYPE_INTERVIEW_SCHEDULED',
    priority: 'NOTIFICATION_PRIORITY_URGENT',
    title: 'Interview scheduled',
    message: 'A demo rescue has scheduled a video interview with you.',
    read: false,
  },
  {
    type: 'NOTIFICATION_TYPE_SYSTEM_ANNOUNCEMENT',
    priority: 'NOTIFICATION_PRIORITY_NORMAL',
    title: 'Welcome to Adopt Don’t Shop',
    message: 'This is a demo announcement for testing the notifications list.',
    read: true,
  },
];

const CreateRequestSchema = z.object({
  count: z.number().int().min(1).max(MAX_COUNT).optional(),
});

const DeleteRequestSchema = z.object({ userId: z.uuid() });

const parseRequest = <T>(schema: z.ZodType<T>, request: JsonObject): T => {
  const parsed = schema.safeParse(request);
  if (!parsed.success) {
    throw new OpsError(
      'INVALID_ARGUMENT',
      `Invalid request: ${parsed.error.issues.map(i => `${i.path.join('.')} ${i.message}`).join('; ')}`,
      `count is a whole number from 1 to ${MAX_COUNT}; userId is a UUID.`
    );
  }
  return parsed.data;
};

export const validateCreateNotificationsRequest = (request: JsonObject): void => {
  parseRequest(CreateRequestSchema, request);
};

export const validateDeleteNotificationsRequest = (request: JsonObject): void => {
  parseRequest(DeleteRequestSchema, request);
};

// Re-throw a step failure with the command that removes the account.
const withCleanup = async <T>(userId: string, step: () => Promise<T>): Promise<T> => {
  try {
    return await step();
  } catch (err) {
    const base =
      err instanceof OpsError
        ? err
        : new OpsError('INTERNAL', 'Unexpected failure', 'Check the service.ops logs.');
    throw new OpsError(
      base.code,
      base.message,
      `Already created: adopter user ${userId}. Remove it and its notifications with \`pnpm ops demo delete-notifications ${userId}\`.`
    );
  }
};

export const createDemoNotifications = async (
  request: JsonObject,
  call: CallDownstream
): Promise<JsonObject> => {
  const count = parseRequest(CreateRequestSchema, request).count ?? DEFAULT_COUNT;
  const chosen = NOTIFICATIONS.slice(0, count);

  const adopter = await createDemoAdopter(call);
  const asAdopter: DownstreamStep = {
    permissions: [NOTIFICATIONS_UPDATE],
    actingUserId: adopter.userId,
  };

  // One at a time, so they are created (and listed) in a stable order.
  const notificationIds = await chosen.reduce<Promise<readonly string[]>>(async (prev, n) => {
    const done = await prev;
    const created = await withCleanup(adopter.userId, () =>
      call(
        'notifications.Create',
        {
          userId: adopter.userId,
          type: n.type,
          channel: 'NOTIFICATION_CHANNEL_IN_APP',
          priority: n.priority,
          title: n.title,
          message: n.message,
        },
        { permissions: [NOTIFICATIONS_CREATE] }
      )
    );
    const id = str(objectAt(created, 'notification').notificationId);
    if (id === undefined) {
      throw new OpsError(
        'INTERNAL',
        'notifications.Create returned no notification id',
        `Already created: adopter user ${adopter.userId}. Remove it with \`pnpm ops demo delete-notifications ${adopter.userId}\`.`
      );
    }
    return [...done, id];
  }, Promise.resolve([]));

  const readIds = notificationIds.filter((_, i) => chosen[i].read);
  if (readIds.length > 0) {
    await withCleanup(adopter.userId, () =>
      call('notifications.MarkRead', { notificationIds: readIds }, asAdopter)
    );
  }

  return {
    userId: adopter.userId,
    email: adopter.email,
    password: adopter.password,
    notificationIds,
    readCount: readIds.length,
    nextSteps: `Sign in to the client app (app.client) with this email and password to see the bell and the notifications list. Remove it later with \`pnpm ops demo delete-notifications ${adopter.userId}\`.`,
  };
};

export const deleteDemoNotifications = async (
  request: JsonObject,
  call: CallDownstream
): Promise<JsonObject> => {
  const { userId } = parseRequest(DeleteRequestSchema, request);

  const found = await call('auth.AdminGetUser', { userId }, { permissions: [ADMIN_USERS_READ] });
  if (!isDemoEmail(str(objectAt(found, 'user').email))) {
    throw new OpsError(
      'INVALID_ARGUMENT',
      `User ${userId} is not a demo account`,
      'delete-notifications only removes accounts made by `pnpm ops demo` commands.'
    );
  }

  // The notifications service lists and deletes only the caller's own rows, so
  // both steps run as the demo adopter (service.ops refuses any other account).
  const listed = await call(
    'notifications.List',
    { limit: LIST_LIMIT },
    { permissions: [NOTIFICATIONS_VIEW], actingUserId: userId }
  );
  const deletedNotificationIds = await arrayAt(listed, 'notifications')
    .flatMap(n => str(n.notificationId) ?? [])
    .reduce<Promise<readonly string[]>>(async (prev, notificationId) => {
      const done = await prev;
      await call(
        'notifications.DeleteNotification',
        { notificationId },
        { permissions: [NOTIFICATIONS_DELETE], actingUserId: userId }
      );
      return [...done, notificationId];
    }, Promise.resolve([]));

  await call(
    'auth.DeactivateUser',
    { userId, reason: 'Demo notifications adopter removed' },
    { permissions: [ADMIN_USERS_DEACTIVATE] }
  );
  return { userId, deletedNotificationIds, status: 'deactivated' };
};
