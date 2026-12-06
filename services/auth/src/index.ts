import type { NatsConnection } from 'nats';

import { createDbClient } from '@adopt-dont-shop/db';
import { BASE_LOG_FIELDS, createLogger, deployEnvironment } from '@adopt-dont-shop/observability';
import {
  connectNats,
  installProcessErrorHandlers,
  runServiceShutdown,
} from '@adopt-dont-shop/service-bootstrap';

import { loadConfig } from './config.js';
import { createBcryptPasswordHasher } from './grpc/password-hasher.js';
import { startGrpcServer, type RunningGrpcServer } from './grpc/server.js';
import { createJwtTokenIssuer } from './grpc/token-issuer.js';
import { createServer } from './server.js';
import { startDemoPurgeScheduler } from './demo-purge-job.js';
import { startSuspensionExpiryScheduler, stopSchedulerWithin } from './suspension-expiry-job.js';

// Longest an in-flight suspension sweep may delay the rest of shutdown.
const SCHEDULER_STOP_TIMEOUT_MS = 5_000;

const main = async (): Promise<void> => {
  const logger = createLogger({ serviceName: 'service.auth', fields: BASE_LOG_FIELDS });

  let nats: NatsConnection | undefined;
  let pool: ReturnType<typeof createDbClient> | undefined;
  let grpc: RunningGrpcServer | undefined;
  let grpcReady = false;

  try {
    const config = loadConfig();

    // Connect deps FIRST so we crash here rather than after starting
    // to accept traffic. Same boot order as services/notifications.
    pool = createDbClient({
      connectionString: config.databaseUrl,
      schema: config.schema,
    });
    nats = await connectNats(config.natsUrl);
    // Create-or-update the JetStream DOMAIN_EVENTS stream before anything
    // publishes or subscribes. Idempotent across every service's boot.
    const { ensureStream } = await import('@adopt-dont-shop/events');
    await ensureStream(nats);

    // Drain the transactional outbox (ADS-1048): the relay publishes any
    // events the inline fast-path in withTransaction did not (a crash or NATS
    // outage in the commit→publish window) so no committed event is lost.
    const { startOutboxRelay } = await import('@adopt-dont-shop/events');
    const outboxRelay = startOutboxRelay({ pool, nats, logger });

    const passwordHasher = createBcryptPasswordHasher();
    const tokenIssuer = createJwtTokenIssuer({
      accessSecret: config.jwtSecret,
      refreshSecret: config.jwtRefreshSecret,
    });

    grpc = await startGrpcServer({
      config,
      pool,
      nats,
      passwordHasher,
      tokenIssuer,
      logger,
    });
    grpcReady = true;

    // GDPR erasure subscriber. Listens on `gdpr.erasureRequested`,
    // scrubs the user's row + drops sessions/prefs/roles, then publishes
    // `gdpr.erasureCompleted` with service='auth'. The subscriber lives
    // for the whole process — drained on shutdown via nats.drain().
    const { registerGdprSubscriber } = await import('@adopt-dont-shop/events');
    const { eraseAuth } = await import('./gdpr/erase.js');
    registerGdprSubscriber({
      nats,
      pool,
      service: 'auth',
      erase: eraseAuth,
      onError: (err, subject) => logger.error('gdpr erasure subscriber error', { subject }, err),
    });

    // Lift ended timed suspensions (the login path also lifts lazily).
    const suspensionExpiryScheduler = startSuspensionExpiryScheduler({
      deps: { pool, nats, passwordHasher, tokenIssuer, encryptionKey: config.encryptionKey },
      logger,
    });

    // Staging only: hard-delete demo accounts older than 30 days.
    const demoPurgeScheduler =
      deployEnvironment() === 'staging'
        ? startDemoPurgeScheduler({ deps: { pool, nats }, logger })
        : null;

    const httpServer = createServer({
      config,
      logger,
      isReady: () => grpcReady,
      readiness: { pool, nats },
    });
    await httpServer.listen({ port: config.port, host: config.host });

    logger.info('service.auth running', {
      httpPort: config.port,
      grpcPort: grpc.port,
      host: config.host,
      schema: config.schema,
      environment: config.environment,
    });

    const teardown = async (): Promise<void> => {
      outboxRelay.stop();
      await stopSchedulerWithin(suspensionExpiryScheduler, {
        timeoutMs: SCHEDULER_STOP_TIMEOUT_MS,
        logger,
      });
      await demoPurgeScheduler?.stop();
      return runServiceShutdown({ httpServer, grpc, nats, pool, logger });
    };

    const shutdown = async (signal: string): Promise<void> => {
      logger.info('service.auth shutting down', { signal });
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
    logger.error('service.auth failed to start', {}, err);
    try {
      await grpc?.shutdown();
    } catch {
      // Swallow — we're already on the failure path.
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
