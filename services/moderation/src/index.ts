import type { NatsConnection } from 'nats';

import { createDbClient } from '@adopt-dont-shop/db';
import { BASE_LOG_FIELDS, createLogger } from '@adopt-dont-shop/observability';
import {
  connectNats,
  installProcessErrorHandlers,
  runServiceShutdown,
} from '@adopt-dont-shop/service-bootstrap';

import { loadConfig } from './config.js';
import { createAuthClient, type AuthClient } from './grpc/auth-client.js';
import { startGrpcServer, type RunningGrpcServer } from './grpc/server.js';
import { registerSanctionSubscriber } from './nats/sanction-requested.js';
import { registerSubscribers } from './nats/subscribers.js';
import { createServer } from './server.js';

const main = async (): Promise<void> => {
  const logger = createLogger({ serviceName: 'service.moderation', fields: BASE_LOG_FIELDS });

  let nats: NatsConnection | undefined;
  let pool: ReturnType<typeof createDbClient> | undefined;
  let grpc: RunningGrpcServer | undefined;
  let authClient: AuthClient | undefined;
  let grpcReady = false;

  try {
    const config = loadConfig();

    // Connect deps FIRST so we crash here rather than after starting
    // to accept traffic. Same boot order as services/audit,
    // services/matching, services/rescue.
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
    // Reports back via gdpr.erasureCompleted with service='moderation'.
    const { registerGdprSubscriber } = await import('@adopt-dont-shop/events');
    const { eraseModeration } = await import('./gdpr/erase.js');
    registerGdprSubscriber({
      nats,
      pool,
      service: 'moderation',
      erase: eraseModeration,
      onError: (err, subject) => logger.error('gdpr erasure subscriber error', { subject }, err),
    });

    // Staging demo purge: delete what purged demo users and rescues own here.
    const { registerDemoPurgeSubscribers } = await import('@adopt-dont-shop/events');
    const { purgeDemoUsers, purgeDemoRescues } = await import('./gdpr/demo-purge.js');
    registerDemoPurgeSubscribers({
      nats,
      pool,
      service: 'moderation',
      purgeUsers: purgeDemoUsers,
      purgeRescues: purgeDemoRescues,
      onError: (err, subject) => logger.error('demo purge subscriber error', { subject }, err),
    });

    // Phase 8.4: content-scan + auto-report subscribers on
    // chat.messageCreated, pets.created, applications.submitted. Returned
    // subscriptions are drained transitively when we drain the NATS
    // connection on shutdown.
    registerSubscribers({ nats, deps: { pool, nats }, logger });

    // Applies suspend/ban requests to auth after the moderation transaction
    // commits (moderation.sanctionRequested). The client is closed in teardown.
    authClient = createAuthClient({ address: config.authGrpcUrl });
    registerSanctionSubscriber({ nats, deps: { pool, nats }, authClient, logger });

    const httpServer = createServer({
      config,
      logger,
      isReady: () => grpcReady,
      readiness: { pool, nats },
    });
    await httpServer.listen({ port: config.port, host: config.host });

    logger.info('service.moderation running', {
      httpPort: config.port,
      grpcPort: grpc.port,
      host: config.host,
      schema: config.schema,
      environment: config.environment,
    });

    const teardown = (): Promise<void> => {
      outboxRelay.stop();
      authClient?.close();
      return runServiceShutdown({ httpServer, grpc, nats, pool, logger });
    };

    const shutdown = async (signal: string): Promise<void> => {
      logger.info('service.moderation shutting down', { signal });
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
    logger.error('service.moderation failed to start', {}, err);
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
