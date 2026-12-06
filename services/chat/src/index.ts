import type { NatsConnection } from 'nats';

import { createDbClient } from '@adopt-dont-shop/db';
import { BASE_LOG_FIELDS, createLogger } from '@adopt-dont-shop/observability';
import {
  connectNats,
  installProcessErrorHandlers,
  runServiceShutdown,
} from '@adopt-dont-shop/service-bootstrap';

import { loadConfig } from './config.js';
import { startGrpcServer, type RunningGrpcServer } from './grpc/server.js';
import { createServer } from './server.js';

const main = async (): Promise<void> => {
  const logger = createLogger({ serviceName: 'service.chat', fields: BASE_LOG_FIELDS });

  let nats: NatsConnection | undefined;
  let pool: Awaited<ReturnType<typeof createDbClient>> | undefined;
  let grpc: RunningGrpcServer | undefined;
  let grpcReady = false;

  try {
    const config = loadConfig();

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
    // Reports back via gdpr.erasureCompleted with service='chat'.
    const { registerGdprSubscriber } = await import('@adopt-dont-shop/events');
    const { eraseChat } = await import('./gdpr/erase.js');
    registerGdprSubscriber({
      nats,
      pool,
      service: 'chat',
      erase: eraseChat,
      onError: (err, subject) => logger.error('gdpr erasure subscriber error', { subject }, err),
    });

    // Staging demo purge: delete what purged demo users and rescues own here.
    const { registerDemoPurgeSubscribers } = await import('@adopt-dont-shop/events');
    const { purgeDemoUsers, purgeDemoRescues } = await import('./gdpr/demo-purge.js');
    registerDemoPurgeSubscribers({
      nats,
      pool,
      service: 'chat',
      purgeUsers: purgeDemoUsers,
      purgeRescues: purgeDemoRescues,
      onError: (err, subject) => logger.error('demo purge subscriber error', { subject }, err),
    });

    const httpServer = createServer({
      config,
      logger,
      isReady: () => grpcReady,
      readiness: { pool, nats },
    });
    await httpServer.listen({ port: config.port, host: config.host });

    logger.info('service.chat running', {
      httpPort: config.port,
      grpcPort: grpc.port,
      host: config.host,
      schema: config.schema,
      environment: config.environment,
    });

    const teardown = (): Promise<void> => {
      outboxRelay.stop();
      return runServiceShutdown({ httpServer, grpc, nats, pool, logger });
    };

    const shutdown = async (signal: string): Promise<void> => {
      logger.info('service.chat shutting down', { signal });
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
    logger.error('service.chat failed to start', {}, err);
    try {
      await grpc?.shutdown();
    } catch {
      // swallow
    }
    try {
      await nats?.drain();
    } catch {
      // swallow
    }
    try {
      await pool?.end();
    } catch {
      // swallow
    }
    process.exit(1);
  }
};

void main();
