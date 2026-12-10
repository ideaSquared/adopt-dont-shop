import { BASE_LOG_FIELDS, type Logger } from '@adopt-dont-shop/observability';

// Every field service.applications may log. Identifiers and counts only.
export const LOG_FIELDS = [
  ...BASE_LOG_FIELDS,
  'applicationId',
  'applicationsProcessed',
  'clearedCount',
  'eventsInserted',
  'grpcStatus',
  'expiredCount',
  'failedCount',
  'invitedCount',
  'notifiedCount',
  'remindedCount',
  'petId',
  'remindedCount',
  'sentCount',
  'skipped',
] as const;

export type ServiceLogger = Logger<(typeof LOG_FIELDS)[number]>;
