import type { NatsConnection } from 'nats';

import { createDbClient } from '@adopt-dont-shop/db';
import { BASE_LOG_FIELDS, createLogger, deployEnvironment } from '@adopt-dont-shop/observability';
import {
  connectNats,
  installProcessErrorHandlers,
  runServiceShutdown,
} from '@adopt-dont-shop/service-bootstrap';

import { startScheduler, type RunningScheduler } from '@adopt-dont-shop/scheduler';

import { loadConfig } from './config.js';
import { startGrpcServer, type RunningGrpcServer } from './grpc/server.js';
import { purgeDeclinedRecruitmentApplications } from './jobs/recruitment-retention.js';
import { createServer } from './server.js';

const RECRUITMENT_PURGE_INTERVAL_MS = 24 * 60 * 60 * 1000;
const RECRUITMENT_PURGE_BATCH_SIZE = 500;

const main = async (): Promise<void> => {
  const logger = createLogger({ serviceName: 'service.rescue', fields: BASE_LOG_FIELDS });

  let nats: NatsConnection | undefined;
  let pool: ReturnType<typeof createDbClient> | undefined;
  let grpc: RunningGrpcServer | undefined;
  let grpcReady = false;
  let scheduler: RunningScheduler | undefined;

  try {
    const config = loadConfig();

    // Connect deps FIRST so we crash here rather than after starting
    // to accept traffic. Same boot order as services/pets.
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

    grpc = await startGrpcServer({ config, pool, nats, logger });
    grpcReady = true;
    // GDPR erasure subscriber — drops the user's data in this schema.
    // Reports back via gdpr.erasureCompleted with service='rescue'.
    const { registerGdprSubscriber } = await import('@adopt-dont-shop/events');
    const { eraseRescue } = await import('./gdpr/erase.js');
    registerGdprSubscriber({
      nats,
      pool,
      service: 'rescue',
      erase: eraseRescue,
      onError: (err, subject) => logger.error('gdpr erasure subscriber error', { subject }, err),
    });

    // Staging demo purge: drop a purged demo user's rows in any rescue.
    const { registerDemoPurgeSubscribers } = await import('@adopt-dont-shop/events');
    const { purgeDemoUsers, purgeExpiredDemoRescues, DEMO_PURGE_INTERVAL_MS } =
      await import('./jobs/demo-purge.js');
    registerDemoPurgeSubscribers({
      nats,
      pool,
      service: 'rescue',
      purgeUsers: purgeDemoUsers,
      onError: (err, subject) => logger.error('demo purge subscriber error', { subject }, err),
    });

    // Declined foster / volunteer applications are deleted 12 months after the
    // decision (see jobs/recruitment-retention.ts). No claimRun: the delete is
    // idempotent, so replicas running it together are harmless, and it needs no
    // scheduled_job_runs table.
    const purgeDeps = { pool, nats };
    scheduler = startScheduler(
      [
        {
          name: 'recruitment-declined-retention-purge',
          intervalMs: RECRUITMENT_PURGE_INTERVAL_MS,
          runOnStart: true,
          run: async () => {
            const { deletedCount } = await purgeDeclinedRecruitmentApplications(purgeDeps, {
              batchSize: RECRUITMENT_PURGE_BATCH_SIZE,
            });
            logger.info('recruitment-declined-retention-purge complete', { deletedCount });
          },
        },
        // Staging only: hard-delete demo rescues older than 30 days. Idempotent,
        // so no claimRun is needed here either.
        ...(deployEnvironment() === 'staging'
          ? [
              {
                name: 'demo-rescue-purge',
                intervalMs: DEMO_PURGE_INTERVAL_MS,
                runOnStart: true,
                run: async () => {
                  const deletedCount = await purgeExpiredDemoRescues(purgeDeps);
                  logger.info('demo rescue purge complete', { deletedCount });
                },
              },
            ]
          : []),
      ],
      { logger }
    );

    const httpServer = createServer({
      config,
      logger,
      isReady: () => grpcReady,
      readiness: { pool, nats },
    });
    await httpServer.listen({ port: config.port, host: config.host });

    logger.info('service.rescue running', {
      httpPort: config.port,
      grpcPort: grpc.port,
      host: config.host,
      schema: config.schema,
      environment: config.environment,
    });

    const teardown = async (): Promise<void> => {
      outboxRelay.stop();
      await scheduler?.stop();
      return runServiceShutdown({ httpServer, grpc, nats, pool, logger });
    };

    const shutdown = async (signal: string): Promise<void> => {
      logger.info('service.rescue shutting down', { signal });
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
    logger.error('service.rescue failed to start', {}, err);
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
