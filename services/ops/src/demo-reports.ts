import { z } from 'zod';

import {
  ADMIN_USERS_DEACTIVATE,
  ADMIN_USERS_READ,
  MODERATION_REPORTS_MANAGE,
  MODERATION_REPORTS_VIEW,
  PETS_VIEW,
} from '@adopt-dont-shop/lib.types';

import { createDemoAdopter, isDemoEmail } from './demo-accounts.js';
import { arrayAt, objectAt, str } from './demo-rescue.js';
import { OpsError } from './errors.js';
import type { CallDownstream, JsonObject } from './registry.js';

// `pnpm ops demo create-reports` / `delete-reports`: a demo adopter who files
// reports against a rescue's pets and the rescue itself, so the admin app's
// moderation queue has items in dev and staging. FileReport takes any signed-in
// caller, so the reports are filed as that adopter and the adopter is the
// reporter of record. Demo reports are recognised by their reporter: it must be
// a generated demo account, which delete-reports checks before it changes
// anything. Nothing rolls back across services: a failure names what exists.

const MAX_COUNT = 10;
const DEFAULT_COUNT = 3;

const CreateRequestSchema = z.object({
  rescueId: z.uuid(),
  count: z.number().int().min(1).max(MAX_COUNT).optional(),
});

const DeleteRequestSchema = z.object({
  reporterUserId: z.uuid(),
  reportIds: z.array(z.uuid()).min(1).max(MAX_COUNT),
});

const parseRequest = <T>(schema: z.ZodType<T>, request: JsonObject): T => {
  const parsed = schema.safeParse(request);
  if (!parsed.success) {
    throw new OpsError(
      'INVALID_ARGUMENT',
      `Invalid request: ${parsed.error.issues.map(i => `${i.path.join('.')} ${i.message}`).join('; ')}`,
      `count is 1 to ${MAX_COUNT}; rescueId and reporterUserId are UUIDs; reportIds is 1 to ${MAX_COUNT} report UUIDs.`
    );
  }
  return parsed.data;
};

export const validateCreateReportsRequest = (request: JsonObject): void => {
  parseRequest(CreateRequestSchema, request);
};

export const validateDeleteReportsRequest = (request: JsonObject): void => {
  parseRequest(DeleteRequestSchema, request);
};

const deleteCommand = (reporterUserId: string, reportIds: readonly string[]): string =>
  `pnpm ops demo delete-reports ${reporterUserId} --report-ids ${reportIds.join(',')}`;

const withCleanup = async <T>(cleanup: string, step: () => Promise<T>): Promise<T> => {
  try {
    return await step();
  } catch (err) {
    const base =
      err instanceof OpsError
        ? err
        : new OpsError('INTERNAL', 'Unexpected failure', 'Check the service.ops logs.');
    throw new OpsError(base.code, base.message, cleanup);
  }
};

const cleanupHint = (reporterUserId: string, reportIds: readonly string[]): string =>
  reportIds.length === 0
    ? `Already created: reporter ${reporterUserId}. Remove it with \`pnpm ops demo delete-adopter ${reporterUserId}\`.`
    : `Already created: reporter ${reporterUserId} and report(s) ${reportIds.join(', ')}. Remove them with \`${deleteCommand(reporterUserId, reportIds)}\`.`;

type Target = { readonly entityType: string; readonly entityId: string; readonly label: string };

// Varied so the queue shows a spread of categories and severities.
const CATEGORIES = [
  'REPORT_CATEGORY_INAPPROPRIATE_CONTENT',
  'REPORT_CATEGORY_FALSE_INFORMATION',
  'REPORT_CATEGORY_SPAM',
  'REPORT_CATEGORY_ANIMAL_WELFARE',
  'REPORT_CATEGORY_SCAM',
] as const;
const SEVERITIES = ['SEVERITY_LOW', 'SEVERITY_MEDIUM', 'SEVERITY_HIGH'] as const;

const reportFor = (target: Target, index: number): JsonObject => ({
  reportedEntityType: target.entityType,
  reportedEntityId: target.entityId,
  category: CATEGORIES[index % CATEGORIES.length],
  severity: SEVERITIES[index % SEVERITIES.length],
  title: `Demo report: ${target.label}`,
  description: `A demo report on ${target.label}, made by \`pnpm ops demo create-reports\` for testing the moderation queue.`,
});

export const createDemoReports = async (
  request: JsonObject,
  call: CallDownstream
): Promise<JsonObject> => {
  const { rescueId, count = DEFAULT_COUNT } = parseRequest(CreateRequestSchema, request);

  // No permissions on purpose, as in create-pets: rescue.Get answers NOT_FOUND
  // for a rescue a role-less caller may not see (an unverified one).
  await call('rescue.Get', { rescueId }, { permissions: [] }).catch((err: unknown) => {
    if (err instanceof OpsError && err.code === 'NOT_FOUND') {
      throw new OpsError(
        'NOT_FOUND',
        `Rescue ${rescueId} does not exist or is not verified`,
        'Check the id and environment. Reports are filed against a verified rescue.'
      );
    }
    throw err;
  });

  // One open report per reporter and target, so the rescue takes one slot and
  // each remaining slot needs a different pet.
  const petLimit = count - 1;
  const pets =
    petLimit === 0
      ? []
      : arrayAt(
          await call(
            'pets.List',
            { rescueIdFilter: rescueId, statusFilter: 'PET_STATUS_AVAILABLE', limit: petLimit },
            { permissions: [PETS_VIEW] }
          ),
          'pets'
        );
  const targets: readonly Target[] = [
    ...pets.flatMap(pet => {
      const petId = str(pet.petId);
      return petId === undefined
        ? []
        : [{ entityType: 'REPORT_ENTITY_TYPE_PET', entityId: petId, label: 'a pet' }];
    }),
    { entityType: 'REPORT_ENTITY_TYPE_RESCUE', entityId: rescueId, label: 'a rescue' },
  ];

  const reporter = await createDemoAdopter(call, { firstName: 'Demo', lastName: 'Reporter' });
  const asReporter = { permissions: [], actingUserId: reporter.userId };

  // Sequential: the reporter is verified once, then each report is filed in turn.
  const filed = await targets.reduce<Promise<readonly string[]>>(async (prev, target, index) => {
    const reportIds = await prev;
    const response = await withCleanup(cleanupHint(reporter.userId, reportIds), () =>
      call('moderation.FileReport', reportFor(target, index), asReporter)
    );
    const reportId = str(objectAt(response, 'report').reportId);
    if (reportId === undefined) {
      throw new OpsError(
        'INTERNAL',
        'moderation.FileReport returned no report id',
        cleanupHint(reporter.userId, reportIds)
      );
    }
    return [...reportIds, reportId];
  }, Promise.resolve([]));

  return {
    rescueId,
    reporterUserId: reporter.userId,
    reporterEmail: reporter.email,
    reporterPassword: reporter.password,
    reportIds: filed,
    nextSteps: `Open the moderation queue in the admin app to see ${filed.length} pending report(s). Remove them later with \`${deleteCommand(reporter.userId, filed)}\`.`,
  };
};

// Statuses a report can still be dismissed from; a closed one is left alone.
const OPEN_STATUSES = new Set([
  'REPORT_STATUS_PENDING',
  'REPORT_STATUS_UNDER_REVIEW',
  'REPORT_STATUS_ESCALATED',
]);

export const deleteDemoReports = async (
  request: JsonObject,
  call: CallDownstream
): Promise<JsonObject> => {
  const { reporterUserId, reportIds } = parseRequest(DeleteRequestSchema, request);

  const reporter = objectAt(
    await call(
      'auth.AdminGetUser',
      { userId: reporterUserId },
      { permissions: [ADMIN_USERS_READ] }
    ),
    'user'
  );
  if (!isDemoEmail(str(reporter.email))) {
    throw new OpsError(
      'INVALID_ARGUMENT',
      `User ${reporterUserId} is not a demo account`,
      'delete-reports only removes reports made by `pnpm ops demo create-reports`.'
    );
  }

  // Read every report first, so a foreign report stops the command before
  // anything is dismissed.
  const reports = await Promise.all(
    reportIds.map(async reportId =>
      objectAt(
        await call(
          'moderation.GetReport',
          { reportId },
          { permissions: [MODERATION_REPORTS_VIEW] }
        ),
        'report'
      )
    )
  );
  const foreign = reportIds.filter((_, i) => str(reports[i].reporterId) !== reporterUserId);
  if (foreign.length > 0) {
    throw new OpsError(
      'INVALID_ARGUMENT',
      `Report ${foreign.join(', ')} was not filed by demo reporter ${reporterUserId}`,
      'Pass the reporter and report ids that `pnpm ops demo create-reports` printed.'
    );
  }

  const open = reportIds.filter((_, i) => OPEN_STATUSES.has(str(reports[i].status) ?? ''));
  await open.reduce<Promise<void>>(async (prev, reportId) => {
    await prev;
    await call(
      'moderation.ResolveReport',
      { reportId, resolution: 'dismissed', resolutionNotes: 'Demo report removed' },
      { permissions: [MODERATION_REPORTS_MANAGE] }
    );
  }, Promise.resolve());

  await call(
    'auth.DeactivateUser',
    { userId: reporterUserId, reason: 'Demo reports removed' },
    { permissions: [ADMIN_USERS_DEACTIVATE] }
  );

  return {
    reporterUserId,
    dismissedReportIds: open,
    deactivatedUserIds: [reporterUserId],
  };
};
