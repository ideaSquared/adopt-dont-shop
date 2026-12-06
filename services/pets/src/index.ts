import type { NatsConnection } from 'nats';

import { createDbClient } from '@adopt-dont-shop/db';
import { BASE_LOG_FIELDS, createLogger } from '@adopt-dont-shop/observability';
import { startScheduler, type RunningScheduler } from '@adopt-dont-shop/scheduler';
import {
  connectNats,
  installProcessErrorHandlers,
  runServiceShutdown,
} from '@adopt-dont-shop/service-bootstrap';

import { loadConfig } from './config.js';
import { startGrpcServer, type RunningGrpcServer } from './grpc/server.js';
import { prunePetViews } from './jobs/prune-pet-views.js';
import { createServer } from './server.js';

const PRUNE_PET_VIEWS_INTERVAL_MS = 24 * 60 * 60 * 1000;

const main = async (): Promise<void> => {
  const logger = createLogger({ serviceName: 'service.pets', fields: BASE_LOG_FIELDS });

  let nats: NatsConnection | undefined;
  let pool: ReturnType<typeof createDbClient> | undefined;
  let grpc: RunningGrpcServer | undefined;
  let grpcReady = false;
  let scheduler: RunningScheduler | undefined;

  try {
    const config = loadConfig();

    // Connect deps FIRST so we crash here rather than after starting
    // to accept traffic. Same boot order as services/auth.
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
    // Reports back via gdpr.erasureCompleted with service='pets'.
    const { registerGdprSubscriber } = await import('@adopt-dont-shop/events');
    const { erasePets } = await import('./gdpr/erase.js');
    registerGdprSubscriber({
      nats,
      pool,
      service: 'pets',
      erase: erasePets,
      onError: (err, subject) => logger.error('gdpr erasure subscriber error', { subject }, err),
    });

    // Staging demo purge: delete what purged demo users and rescues own here.
    const { registerDemoPurgeSubscribers } = await import('@adopt-dont-shop/events');
    const { purgeDemoUsers, purgeDemoRescues } = await import('./gdpr/demo-purge.js');
    registerDemoPurgeSubscribers({
      nats,
      pool,
      service: 'pets',
      purgeUsers: purgeDemoUsers,
      purgeRescues: purgeDemoRescues,
      onError: (err, subject) => logger.error('demo purge subscriber error', { subject }, err),
    });

    // Retention for pet_views: it is user-linked activity that is only
    // needed for 24 hours. The DELETE is idempotent, so no replica claim.
    const dbPool = pool;
    scheduler = startScheduler(
      [
        {
          name: 'prune-pet-views',
          intervalMs: PRUNE_PET_VIEWS_INTERVAL_MS,
          run: async () => {
            const deleted = await prunePetViews(dbPool);
            logger.info('pruned old pet views', { deletedCount: deleted });
          },
        },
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

    logger.info('service.pets running', {
      httpPort: config.port,
      grpcPort: grpc.port,
      host: config.host,
      schema: config.schema,
      environment: config.environment,
    });

    const teardown = async (): Promise<void> => {
      outboxRelay.stop();
      await scheduler?.stop();
      await runServiceShutdown({ httpServer, grpc, nats, pool, logger });
    };

    const shutdown = async (signal: string): Promise<void> => {
      logger.info('service.pets shutting down', { signal });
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
    logger.error('service.pets failed to start', {}, err);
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
