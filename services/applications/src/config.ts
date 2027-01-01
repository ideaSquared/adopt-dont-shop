import { parsePort, requireSecret } from '@adopt-dont-shop/config-secrets';

export type ApplicationsConfig = {
  // HTTP port for the boot-readiness surface (/health/simple). Distinct
  // from service.backend's 5000, service.gateway's 4000,
  // service.notifications' 5001, service.auth's 5002, service.pets's
  // 5003, service.rescue's 5004.
  port: number;
  host: string;
  // gRPC server port. ApplicationService.{StartDraft, SubmitDraft,
  // Get, List, ScheduleHomeVisit, CompleteHomeVisit, Approve, Reject,
  // Withdraw, ...} bind here once Phase 5.3c brings the server online.
  // Convention: HTTP + 1000.
  grpcPort: number;
  // Environment label, surfaced in health responses and on log lines.
  environment: string;
  // Postgres connection string. Required for migrations + the runtime
  // database client. Same physical Postgres as service.backend; this
  // service owns the `applications` schema (CAD-style schema-per-service).
  databaseUrl: string;
  // Schema name. Defaults to `applications` — every table in this
  // service lives here and other services don't read it directly.
  schema: string;
  // NATS bus. Phase 5.3 onwards publishes applications.created,
  // applications.submitted, applications.approved, applications.rejected,
  // applications.homeVisitScheduled etc. for downstream services
  // (notifications, moderation, audit, matching) to consume. This
  // is the multi-consumer event firehose that justifies the
  // event-sourced design.
  natsUrl: string;
  // service.pets gRPC URL — StartDraft resolves pet → rescue via
  // PetService.Get before commanding the domain (the cross-schema FK
  // the database can't enforce). Defaults to the same service-pets:6003
  // address the gateway uses.
  petsGrpcUrl: string;
  // service.rescue gRPC URL — UpdateHomeVisit confirms an assigned checker is staff of the
  // application's rescue via RescueService.ListStaffMembers (#1929) and SignAgreement reads
  // the rescue's name for the signed PDF (#1952).
  rescueGrpcUrl: string;
  // service.auth gRPC URL — the reference request emails (#1937, #1938) read the adopter's first
  // name via AuthService.GetUserName.
  authGrpcUrl: string;
  // service.notifications gRPC URL — SendReferenceRequest (#1937) queues the referee's email through
  // NotificationService.SendEmail. A direct call, not an event: the one-time link in the email must
  // never ride the outbox or NATS.
  notificationsGrpcUrl: string;
  // Public adopter-app origin the link in a reference request email points at (FRONTEND_URL).
  frontendUrl: string;
  // Application-drafts retention purge (ADS-1320) — see
  // src/jobs/application-draft-retention.ts and migrations/
  // 007_create_application_drafts.ts (the 30-day TTL this job enforces is
  // stamped at write time in application-draft-handlers.ts; these two vars
  // only control how the purge JOB itself runs).
  applicationDraftPurge: {
    // How often the purge job runs. Default: daily.
    intervalMs: number;
    // Max rows deleted per transaction, so a large backlog never holds one
    // long-running transaction/lock.
    batchSize: number;
  };
  // Staff inactivity nudge (ADS-1463, AC #2) — see
  // src/jobs/application-staff-nudge.ts and migration 017. A fixed,
  // server-wide default for now; per-rescue configurability (the
  // ticket's "rescue-configurable number of days") is left for a
  // follow-up, same as the fixed-default first step already taken for
  // the adopter acknowledgement copy.
  applicationStaffNudge: {
    // How often the job checks for newly-stale applications.
    intervalMs: number;
    // Days with no action before an open application is nudged.
    inactivityDays: number;
    // Max rows nudged per transaction.
    batchSize: number;
  };
  // Waitlist invite expiry + safety net (#1918) — see
  // src/jobs/application-waitlist-invites.ts. The 48-hour invite hold is a product decision, not
  // an env knob; only how often the job looks for expired invites and unfilled slots is.
  applicationWaitlistInvites: {
    intervalMs: number;
  };
  // Post-adoption check-in dispatch (#1907) — see
  // src/jobs/adoption-check-in-dispatch.ts and migration 018. When each
  // check-in is due is the rescue's setting; these only control how the job runs.
  adoptionCheckInDispatch: {
    // How often the job looks for due, unsent check-ins.
    intervalMs: number;
    // Max check-ins sent per transaction.
    batchSize: number;
  };
};

const DEFAULT_PORT = 5005;
const DEFAULT_GRPC_PORT = 6005;
const DEFAULT_HOST = '0.0.0.0';
const DEFAULT_SCHEMA = 'applications';
const DEFAULT_NATS_URL = 'nats://nats:4222';
const DEFAULT_PETS_GRPC_URL = 'service-pets:6003';
const DEFAULT_RESCUE_GRPC_URL = 'service-rescue:6004';
const DEFAULT_AUTH_GRPC_URL = 'service-auth:6002';
const DEFAULT_NOTIFICATIONS_GRPC_URL = 'service-notifications:6001';
const DEFAULT_FRONTEND_URL = 'http://localhost:3000';
const DEFAULT_APPLICATION_DRAFT_PURGE_INTERVAL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_APPLICATION_DRAFT_PURGE_BATCH_SIZE = 500;
const DEFAULT_APPLICATION_STAFF_NUDGE_INTERVAL_MS = 60 * 60 * 1000;
const DEFAULT_APPLICATION_STAFF_NUDGE_INACTIVITY_DAYS = 3;
const DEFAULT_APPLICATION_STAFF_NUDGE_BATCH_SIZE = 200;
const DEFAULT_APPLICATION_WAITLIST_INVITE_INTERVAL_MS = 5 * 60 * 1000;
const DEFAULT_ADOPTION_CHECK_IN_DISPATCH_INTERVAL_MS = 60 * 60 * 1000;
const DEFAULT_ADOPTION_CHECK_IN_DISPATCH_BATCH_SIZE = 200;

// Reference request links are built from this, so a production deploy without it would mail
// links to localhost.
const loadFrontendUrl = (env: NodeJS.ProcessEnv): string => {
  const configured = env.FRONTEND_URL?.trim();
  if (configured) {
    return configured;
  }
  if ((env.NODE_ENV?.trim() ?? '').toLowerCase() === 'production') {
    throw new Error('FRONTEND_URL is required in production: reference request links use it');
  }
  return DEFAULT_FRONTEND_URL;
};

export const loadConfig = (env: NodeJS.ProcessEnv = process.env): ApplicationsConfig => {
  const port = parsePort(env.APPLICATIONS_PORT, DEFAULT_PORT, 'APPLICATIONS_PORT');
  const grpcPort = parsePort(
    env.APPLICATIONS_GRPC_PORT,
    DEFAULT_GRPC_PORT,
    'APPLICATIONS_GRPC_PORT'
  );

  const databaseUrl = requireSecret('DATABASE_URL', env, 'Postgres connection string');

  const applicationDraftPurgeIntervalMs = parsePort(
    env.APPLICATION_DRAFT_PURGE_INTERVAL_MS,
    DEFAULT_APPLICATION_DRAFT_PURGE_INTERVAL_MS,
    'APPLICATION_DRAFT_PURGE_INTERVAL_MS'
  );
  const applicationDraftPurgeBatchSize = parsePort(
    env.APPLICATION_DRAFT_PURGE_BATCH_SIZE,
    DEFAULT_APPLICATION_DRAFT_PURGE_BATCH_SIZE,
    'APPLICATION_DRAFT_PURGE_BATCH_SIZE'
  );

  const applicationStaffNudgeIntervalMs = parsePort(
    env.APPLICATION_STAFF_NUDGE_INTERVAL_MS,
    DEFAULT_APPLICATION_STAFF_NUDGE_INTERVAL_MS,
    'APPLICATION_STAFF_NUDGE_INTERVAL_MS'
  );
  const applicationStaffNudgeInactivityDays = parsePort(
    env.APPLICATION_STAFF_NUDGE_INACTIVITY_DAYS,
    DEFAULT_APPLICATION_STAFF_NUDGE_INACTIVITY_DAYS,
    'APPLICATION_STAFF_NUDGE_INACTIVITY_DAYS'
  );
  const applicationStaffNudgeBatchSize = parsePort(
    env.APPLICATION_STAFF_NUDGE_BATCH_SIZE,
    DEFAULT_APPLICATION_STAFF_NUDGE_BATCH_SIZE,
    'APPLICATION_STAFF_NUDGE_BATCH_SIZE'
  );

  const applicationWaitlistInviteIntervalMs = parsePort(
    env.APPLICATION_WAITLIST_INVITE_INTERVAL_MS,
    DEFAULT_APPLICATION_WAITLIST_INVITE_INTERVAL_MS,
    'APPLICATION_WAITLIST_INVITE_INTERVAL_MS'
  );

  const adoptionCheckInDispatchIntervalMs = parsePort(
    env.ADOPTION_CHECK_IN_DISPATCH_INTERVAL_MS,
    DEFAULT_ADOPTION_CHECK_IN_DISPATCH_INTERVAL_MS,
    'ADOPTION_CHECK_IN_DISPATCH_INTERVAL_MS'
  );
  const adoptionCheckInDispatchBatchSize = parsePort(
    env.ADOPTION_CHECK_IN_DISPATCH_BATCH_SIZE,
    DEFAULT_ADOPTION_CHECK_IN_DISPATCH_BATCH_SIZE,
    'ADOPTION_CHECK_IN_DISPATCH_BATCH_SIZE'
  );

  return {
    port,
    grpcPort,
    host: env.APPLICATIONS_HOST?.trim() || DEFAULT_HOST,
    environment: env.NODE_ENV?.trim() || 'development',
    databaseUrl,
    schema: env.APPLICATIONS_SCHEMA?.trim() || DEFAULT_SCHEMA,
    natsUrl: env.NATS_URL?.trim() || DEFAULT_NATS_URL,
    petsGrpcUrl: env.PETS_GRPC_URL?.trim() || DEFAULT_PETS_GRPC_URL,
    rescueGrpcUrl: env.RESCUE_GRPC_URL?.trim() || DEFAULT_RESCUE_GRPC_URL,
    authGrpcUrl: env.AUTH_GRPC_URL?.trim() || DEFAULT_AUTH_GRPC_URL,
    notificationsGrpcUrl: env.NOTIFICATIONS_GRPC_URL?.trim() || DEFAULT_NOTIFICATIONS_GRPC_URL,
    frontendUrl: loadFrontendUrl(env),
    applicationDraftPurge: {
      intervalMs: applicationDraftPurgeIntervalMs,
      batchSize: applicationDraftPurgeBatchSize,
    },
    applicationStaffNudge: {
      intervalMs: applicationStaffNudgeIntervalMs,
      inactivityDays: applicationStaffNudgeInactivityDays,
      batchSize: applicationStaffNudgeBatchSize,
    },
    applicationWaitlistInvites: {
      intervalMs: applicationWaitlistInviteIntervalMs,
    },
    adoptionCheckInDispatch: {
      intervalMs: adoptionCheckInDispatchIntervalMs,
      batchSize: adoptionCheckInDispatchBatchSize,
    },
  };
};
