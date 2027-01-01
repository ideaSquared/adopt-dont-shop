import type { NatsConnection } from 'nats';

import { createDbClient } from '@adopt-dont-shop/db';
import { createLogger } from '@adopt-dont-shop/observability';
import {
  claimScheduledRun,
  startScheduler,
  type RunningScheduler,
} from '@adopt-dont-shop/scheduler';
import {
  connectNats,
  installProcessErrorHandlers,
  runServiceShutdown,
} from '@adopt-dont-shop/service-bootstrap';

import { loadConfig } from './config.js';
import { createAuthClient } from './grpc/auth-client.js';
import { createNotificationsClient } from './grpc/notifications-client.js';
import { createPetsClient } from './grpc/pets-client.js';
import { createRescueClient } from './grpc/rescue-client.js';
import { startGrpcServer, type RunningGrpcServer } from './grpc/server.js';
import { purgeExpiredApplicationDrafts } from './jobs/application-draft-retention.js';
import { backfillApplicationPetSearchFields } from './jobs/application-pet-search-fields.js';
import { dispatchDueAdoptionCheckIns } from './jobs/adoption-check-in-dispatch.js';
import { sendApplicationStaffNudges } from './jobs/application-staff-nudge.js';
import { sendVisitReminders } from './jobs/visit-reminders.js';
import { processWaitlistInvites } from './jobs/application-waitlist-invites.js';
import {
  expireReferenceRequests,
  sendReferenceRequestReminders,
} from './jobs/reference-request-reminders.js';
import { purgeExpiredAgreements } from './jobs/agreement-retention.js';
import { purgeReferenceRequests } from './jobs/reference-request-retention.js';
import { registerApplicantUpdatesSubscriber } from './nats/applicant-updates.js';
import { registerPetUpdatesSubscriber } from './nats/pet-updates.js';

// Backfill of the denormalised pet type / breed (migration 016) for rows the stamp and the
// pets.updated subscriber missed: hourly, in small batches.
const PET_SEARCH_FIELDS_BACKFILL_INTERVAL_MS = 60 * 60 * 1000;
const PET_SEARCH_FIELDS_BACKFILL_BATCH_SIZE = 100;
// Visit reminders (#1933): a 15 minute tick, so a reminder lands close to 24 hours ahead.
const VISIT_REMINDERS_INTERVAL_MS = 15 * 60 * 1000;
const VISIT_REMINDERS_BATCH_SIZE = 200;
// Reference request retention purge (#1936): daily, in small batches. The grace periods live
// with the job.
const REFERENCE_REQUEST_PURGE_INTERVAL_MS = 24 * 60 * 60 * 1000;
const REFERENCE_REQUEST_PURGE_BATCH_SIZE = 100;
// Reference request reminder and expiry (#1938): hourly, so a reminder lands within an hour of
// its due time. The thresholds live with the jobs.
const REFERENCE_REQUEST_REMINDER_INTERVAL_MS = 60 * 60 * 1000;
const REFERENCE_REQUEST_REMINDER_BATCH_SIZE = 50;
// Signed agreement retention purge (#1954): daily, in small batches. The period lives with the job.
const AGREEMENT_PURGE_INTERVAL_MS = 24 * 60 * 60 * 1000;
const AGREEMENT_PURGE_BATCH_SIZE = 100;
import { createServer } from './server.js';
import { LOG_FIELDS } from './logger.js';

const main = async (): Promise<void> => {
  const logger = createLogger({ serviceName: 'service.applications', fields: LOG_FIELDS });

  let nats: NatsConnection | undefined;
  let pool: ReturnType<typeof createDbClient> | undefined;
  let grpc: RunningGrpcServer | undefined;
  let scheduler: RunningScheduler | undefined;
  let reminderClients: ReadonlyArray<{ close(): void }> | undefined;
  let grpcReady = false;

  try {
    const config = loadConfig();

    // Connect deps FIRST so we crash here rather than after starting to
    // accept traffic. Same boot order as services/moderation,
    // services/audit, services/matching, services/rescue.
    pool = createDbClient({
      connectionString: config.databaseUrl,
      schema: config.schema,
    });
    nats = await connectNats(config.natsUrl);
    // Create-or-update the JetStream DOMAIN_EVENTS stream before anything
    // publishes or subscribes. Idempotent across every service's boot.
    {
      const { ensureStream } = await import('@adopt-dont-shop/events');
      await ensureStream(nats);
    }

    // Drain the transactional outbox (ADS-1048): the relay publishes any
    // events the inline fast-path in withTransaction did not (a crash or NATS
    // outage in the commit→publish window) so no committed event is lost.
    const { startOutboxRelay } = await import('@adopt-dont-shop/events');
    const outboxRelay = startOutboxRelay({ pool, nats, logger });

    // Shared by the gRPC handlers and the pet search fields backfill; the gRPC server closes it.
    const petsClient = createPetsClient({ address: config.petsGrpcUrl });
    grpc = await startGrpcServer({ config, pool, nats, logger, petsClient });
    grpcReady = true;
    // GDPR erasure subscriber — drops the user's data in this schema.
    // Reports back via gdpr.erasureCompleted with service='applications'.
    const { registerGdprSubscriber } = await import('@adopt-dont-shop/events');
    const { eraseApplications } = await import('./gdpr/erase.js');
    registerGdprSubscriber({
      nats,
      pool,
      service: 'applications',
      erase: eraseApplications,
      onError: (err, subject) => logger.error('gdpr erasure subscriber error', { subject }, err),
    });

    // Staging demo purge: delete what purged demo users and rescues own here.
    const { registerDemoPurgeSubscribers } = await import('@adopt-dont-shop/events');
    const { purgeDemoUsers, purgeDemoRescues } = await import('./gdpr/demo-purge.js');
    registerDemoPurgeSubscribers({
      nats,
      pool,
      service: 'applications',
      purgeUsers: purgeDemoUsers,
      purgeRescues: purgeDemoRescues,
      onError: (err, subject) => logger.error('demo purge subscriber error', { subject }, err),
    });
    // Keeps the denormalised pet type / breed on applications current (migration 016).
    const petUpdates = registerPetUpdatesSubscriber({
      nats,
      pool,
      onError: (err, subject) => logger.error('pets.updated subscriber error', { subject }, err),
    });
    // Keeps the denormalised applicant name / email current with the account (migration 016).
    const applicantUpdates = registerApplicantUpdatesSubscriber({
      nats,
      pool,
      onError: (err, subject) =>
        logger.error('auth.userProfileChanged subscriber error', { subject }, err),
    });

    // Application-drafts retention purge (ADS-1320) — see
    // src/jobs/application-draft-retention.ts. Cross-instance claimed via
    // scheduled_job_runs so N replicas don't each purge the same batch.
    // Bound to a local const (not the outer `let pool`) so the claimRun
    // closure below type-narrows past `| undefined`.
    const dbPool = pool;
    const purgeDeps = { pool: dbPool, nats };
    // The reminder job queues the same email the send handler does, so it needs the same three
    // service clients. Owned here and closed in teardown.
    const reminderRescueClient = createRescueClient({ address: config.rescueGrpcUrl });
    const reminderAuthClient = createAuthClient({ address: config.authGrpcUrl });
    const reminderNotificationsClient = createNotificationsClient({
      address: config.notificationsGrpcUrl,
    });
    reminderClients = [reminderRescueClient, reminderAuthClient, reminderNotificationsClient];
    scheduler = startScheduler(
      [
        {
          name: 'application-draft-retention-purge',
          intervalMs: config.applicationDraftPurge.intervalMs,
          runOnStart: true,
          run: async () => {
            const { deletedCount } = await purgeExpiredApplicationDrafts(purgeDeps, {
              batchSize: config.applicationDraftPurge.batchSize,
            });
            logger.info('application-draft-retention-purge complete', { deletedCount });
          },
        },
        {
          name: 'reference-request-retention-purge',
          intervalMs: REFERENCE_REQUEST_PURGE_INTERVAL_MS,
          runOnStart: true,
          run: async () => {
            const { deletedCount, clearedCount } = await purgeReferenceRequests(purgeDeps, {
              batchSize: REFERENCE_REQUEST_PURGE_BATCH_SIZE,
            });
            logger.info('reference-request-retention-purge complete', {
              deletedCount,
              clearedCount,
            });
          },
        },
        {
          name: 'reference-request-reminders',
          intervalMs: REFERENCE_REQUEST_REMINDER_INTERVAL_MS,
          runOnStart: true,
          run: async () => {
            const { remindedCount, failedCount } = await sendReferenceRequestReminders(
              purgeDeps,
              {
                rescueClient: reminderRescueClient,
                authClient: reminderAuthClient,
                notificationsClient: reminderNotificationsClient,
                frontendUrl: config.frontendUrl,
                logger,
              },
              { batchSize: REFERENCE_REQUEST_REMINDER_BATCH_SIZE }
            );
            logger.info('reference-request-reminders complete', { remindedCount, failedCount });
            // Rows that succeeded are committed; failing the run is what puts the failure in the
            // scheduler's failure path and metric. The failed ones are retried next tick.
            if (failedCount > 0) {
              throw new Error('reference-request-reminders: some reminders failed');
            }
          },
        },
        {
          name: 'reference-request-expiry',
          intervalMs: REFERENCE_REQUEST_REMINDER_INTERVAL_MS,
          runOnStart: true,
          run: async () => {
            const { expiredCount, notifiedCount } = await expireReferenceRequests(purgeDeps, {
              batchSize: REFERENCE_REQUEST_REMINDER_BATCH_SIZE,
            });
            logger.info('reference-request-expiry complete', { expiredCount, notifiedCount });
          },
        },
        {
          name: 'agreement-retention-purge',
          intervalMs: AGREEMENT_PURGE_INTERVAL_MS,
          runOnStart: true,
          run: async () => {
            const { deletedCount } = await purgeExpiredAgreements(purgeDeps, {
              batchSize: AGREEMENT_PURGE_BATCH_SIZE,
            });
            logger.info('agreement-retention-purge complete', { deletedCount });
          },
        },
        {
          name: 'application-pet-search-fields-backfill',
          intervalMs: PET_SEARCH_FIELDS_BACKFILL_INTERVAL_MS,
          runOnStart: true,
          run: async () => {
            const { updatedCount } = await backfillApplicationPetSearchFields(
              { pool: dbPool },
              petsClient,
              { batchSize: PET_SEARCH_FIELDS_BACKFILL_BATCH_SIZE }
            );
            logger.info('application-pet-search-fields-backfill complete', { updatedCount });
          },
        },
        {
          name: 'application-staff-nudge',
          intervalMs: config.applicationStaffNudge.intervalMs,
          runOnStart: true,
          run: async () => {
            const { nudgedCount } = await sendApplicationStaffNudges(purgeDeps, {
              inactivityDays: config.applicationStaffNudge.inactivityDays,
              batchSize: config.applicationStaffNudge.batchSize,
            });
            logger.info('application-staff-nudge complete', { nudgedCount });
          },
        },
        {
          name: 'visit-reminders',
          intervalMs: VISIT_REMINDERS_INTERVAL_MS,
          runOnStart: true,
          run: async () => {
            const { remindedCount } = await sendVisitReminders(purgeDeps, {
              batchSize: VISIT_REMINDERS_BATCH_SIZE,
            });
            logger.info('visit-reminders complete', { remindedCount });
          },
        },
        {
          name: 'application-waitlist-invites',
          intervalMs: config.applicationWaitlistInvites.intervalMs,
          runOnStart: true,
          run: async () => {
            const { expiredCount, invitedCount } = await processWaitlistInvites(
              purgeDeps,
              petsClient,
              logger
            );
            logger.info('application-waitlist-invites complete', { expiredCount, invitedCount });
          },
        },
        {
          name: 'adoption-check-in-dispatch',
          intervalMs: config.adoptionCheckInDispatch.intervalMs,
          runOnStart: true,
          run: async () => {
            const { sentCount } = await dispatchDueAdoptionCheckIns(purgeDeps, {
              batchSize: config.adoptionCheckInDispatch.batchSize,
            });
            logger.info('adoption-check-in-dispatch complete', { sentCount });
          },
        },
      ],
      {
        logger,
        claimRun: (job, scheduledFor) => claimScheduledRun(dbPool, job, scheduledFor),
      }
    );

    const httpServer = createServer({
      config,
      logger,
      isReady: () => grpcReady,
      readiness: { pool, nats },
    });
    await httpServer.listen({ port: config.port, host: config.host });

    logger.info('service.applications running', {
      httpPort: config.port,
      grpcPort: grpc.port,
      host: config.host,
      schema: config.schema,
      environment: config.environment,
    });

    const teardown = async (): Promise<void> => {
      outboxRelay.stop();
      await petUpdates.drain();
      await applicantUpdates.drain();
      await scheduler?.stop();
      reminderClients?.forEach(client => client.close());
      return runServiceShutdown({ httpServer, grpc, nats, pool, logger });
    };

    const shutdown = async (signal: string): Promise<void> => {
      logger.info('service.applications shutting down', { signal });
      await teardown();
      process.exit(0);
    };

    process.once('SIGTERM', () => void shutdown('SIGTERM'));
    process.once('SIGINT', () => void shutdown('SIGINT'));

    // ADS-1040: last-resort handlers so an idle DB-pool 'error' event (or
    // any stray rejection) drains via the same teardown and exits non-zero,
    // instead of crashing the process undrained under `restart: always`.
    installProcessErrorHandlers({ logger, onFatal: teardown });
  } catch (err) {
    logger.error('service.applications failed to start', {}, err);
    try {
      await grpc?.shutdown();
    } catch {
      // Swallow — already on the failure path.
    }
    try {
      await nats?.drain();
    } catch {
      // Same.
    }
    try {
      await pool?.end();
    } catch {
      // Same.
    }
    process.exit(1);
  }
};

void main();
