import { parsePort, readSecret, requireSecret } from '@adopt-dont-shop/config-secrets';

export type EmailProviderConfig =
  | { kind: 'console' }
  | { kind: 'ethereal' }
  // Self-hosted capture inbox: emails are handed to Mailpit over SMTP and
  // shown in its web UI, never delivered. Staging uses it.
  | { kind: 'mailpit'; host: string; port: number }
  | { kind: 'resend'; apiKey: string; fromEmail: string; fromName: string; replyTo?: string };

// Providers that reach no real mailbox: console drops the email, mailpit
// captures it. Reading a queued email's links back is only allowed with these.
export const deliversNoEmail = (provider: EmailProviderConfig): boolean =>
  provider.kind === 'console' || provider.kind === 'mailpit';

export type PushProviderConfig =
  | { kind: 'console' }
  | { kind: 'fcm'; serviceAccountJson: string; projectId: string }
  // Push switched off: no worker runs and nothing is sent. Allowed in
  // production for deployments with no app that registers device tokens.
  | { kind: 'none' };

export type NotificationsConfig = {
  // Port the HTTP surface listens on. Distinct from service.backend's
  // 5000 and service.gateway's 4000. The gRPC server listens on a
  // sibling port — convention: HTTP + 1000.
  port: number;
  host: string;
  // gRPC server port. Phase 1.3c brings it online alongside the
  // Fastify HTTP server; the gateway dials this address when proxying
  // /api/notifications/* to the extracted service (Phase 1.6).
  grpcPort: number;
  // service.auth gRPC URL — needed by the Broadcast RPC which calls
  // AuthService.ListUserIdsByCohort to expand the cohort filter into
  // concrete user_ids. Optional in tests / migrations smokes; Broadcast
  // returns INTERNAL when unset.
  authGrpcUrl?: string;
  // service.pets gRPC URL — needed by the pets.statusChanged fan-out
  // (PetService.ListFavoriters discovers who favourited the pet). Optional;
  // when unset the fan-out no-ops gracefully, like Broadcast without auth.
  petsGrpcUrl?: string;
  // service.rescue gRPC URL — needed by the rescue.verified / rescue.rejected
  // fan-out (RescueService.ListStaffMembers + Get discover the rescue's
  // staff). Optional; when unset the fan-out no-ops gracefully.
  rescueGrpcUrl?: string;
  // service.applications gRPC URL — needed by the weekly-digest job's
  // "still waiting on your shortlist" section (ADS-1270:
  // ApplicationService.List via adopter_id_filter). Optional; the digest
  // job is only registered on the scheduler when this AND weeklyDigestEnabled
  // are both set.
  applicationsGrpcUrl?: string;
  // Environment label, surfaced in health responses and on log lines.
  environment: string;
  // Postgres connection string. Required for migrations + the runtime
  // database client. Same physical Postgres as service.backend; this
  // service owns the `notifications` schema (CAD-style schema-per-service).
  databaseUrl: string;
  // Schema name. Defaults to `notifications` — every table in this
  // service lives here and other services don't read it directly.
  schema: string;
  // NATS bus. Used by both the publish-after-commit pipeline (Create /
  // Dismiss handlers) and the fan-out subscriber (Phase 1.4).
  natsUrl: string;
  // Client app origin used to build links in verification and password-reset
  // emails (FRONTEND_URL, as documented in docs/env-reference.md).
  frontendUrl: string;
  // Rescue app origin used to build the staff invitation accept link
  // (RESCUE_FRONTEND_URL, as documented in docs/env-reference.md).
  rescueAppUrl: string;
  // Admin app origin used to build password-reset links for admin-side users
  // (ADMIN_FRONTEND_URL, as documented in docs/env-reference.md). Falls back
  // to frontendUrl in production when unset; see loadAdminAppUrl.
  adminAppUrl: string;
  // Email provider selection — Phase 7 round-out. ADS-549 rule: in
  // production an unknown / unconfigured provider crashes boot rather
  // than silently downgrading to console.
  emailProvider: EmailProviderConfig;
  // Toggle the email queue worker. Defaults to true. Tests + the
  // migrations-only smoke set this to false to keep the loop quiet.
  emailWorkerEnabled: boolean;
  // Toggle the email CHANNEL adapter — the notifications.created subscriber
  // that enqueues transactional emails. Distinct from emailWorkerEnabled
  // (which drains the queue). Defaults to true, but only starts when an
  // auth client is configured (it needs AdminGetUser to resolve addresses).
  emailChannelEnabled: boolean;
  // From-address for adapter-generated transactional emails.
  defaultFromEmail: string;
  defaultFromName: string;
  // Push provider selection — Phase 7.2. Same ADS-549 rule: production
  // refuses 'console' so an unconfigured push channel surfaces at boot.
  pushProvider: PushProviderConfig;
  // Toggle the push worker (the NATS subscriber). Defaults to true.
  pushWorkerEnabled: boolean;
  // ADS-1270: gates the weekly-digest scheduled job. Unlike the other
  // *_ENABLED toggles above (true by default — they stop something already
  // running), this one is OPT-IN and defaults to false: a scheduled email
  // send must be deliberately turned on, not merely not turned off.
  weeklyDigestEnabled: boolean;
};

// Defaults match the wider stack:
//   - service.backend  http :5000
//   - service.gateway  http :4000
//   - service.notifications http :5001, gRPC :6001 (HTTP + 1000)
const DEFAULT_PORT = 5001;
const DEFAULT_GRPC_PORT = 6001;
const DEFAULT_HOST = '0.0.0.0';
const DEFAULT_SCHEMA = 'notifications';
const DEFAULT_NATS_URL = 'nats://nats:4222';
const DEFAULT_FRONTEND_URL = 'http://localhost:3000';
const DEFAULT_RESCUE_FRONTEND_URL = 'http://localhost:3002';
const DEFAULT_ADMIN_FRONTEND_URL = 'http://localhost:3001';
const DEFAULT_MAILPIT_SMTP_PORT = 1025;

export const loadConfig = (env: NodeJS.ProcessEnv = process.env): NotificationsConfig => {
  const port = parsePort(env.NOTIFICATIONS_PORT, DEFAULT_PORT, 'NOTIFICATIONS_PORT');
  const grpcPort = parsePort(
    env.NOTIFICATIONS_GRPC_PORT,
    DEFAULT_GRPC_PORT,
    'NOTIFICATIONS_GRPC_PORT'
  );

  const databaseUrl = requireSecret('DATABASE_URL', env, 'Postgres connection string');
  const pushProvider = loadPushProviderConfig(env);

  return {
    port,
    grpcPort,
    authGrpcUrl: env.AUTH_GRPC_URL?.trim() || undefined,
    petsGrpcUrl: env.PETS_GRPC_URL?.trim() || undefined,
    rescueGrpcUrl: env.RESCUE_GRPC_URL?.trim() || undefined,
    applicationsGrpcUrl: env.APPLICATIONS_GRPC_URL?.trim() || undefined,
    host: env.NOTIFICATIONS_HOST?.trim() || DEFAULT_HOST,
    environment: env.NODE_ENV?.trim() || 'development',
    databaseUrl,
    schema: env.NOTIFICATIONS_SCHEMA?.trim() || DEFAULT_SCHEMA,
    natsUrl: env.NATS_URL?.trim() || DEFAULT_NATS_URL,
    frontendUrl: loadFrontendUrl(env),
    rescueAppUrl: loadRescueAppUrl(env),
    adminAppUrl: loadAdminAppUrl(env),
    emailProvider: loadEmailProviderConfig(env),
    emailWorkerEnabled: env.EMAIL_WORKER_ENABLED?.trim() !== 'false',
    emailChannelEnabled: env.EMAIL_CHANNEL_ENABLED?.trim() !== 'false',
    defaultFromEmail: env.DEFAULT_FROM_EMAIL?.trim() || 'noreply@adoptdontshop.app',
    defaultFromName: env.DEFAULT_FROM_NAME?.trim() || "Adopt Don't Shop",
    pushProvider,
    pushWorkerEnabled: pushProvider.kind !== 'none' && env.PUSH_WORKER_ENABLED?.trim() !== 'false',
    weeklyDigestEnabled: env.WEEKLY_DIGEST_ENABLED?.trim() === 'true',
  };
};

const loadFrontendUrl = (env: NodeJS.ProcessEnv): string => {
  const configured = env.FRONTEND_URL?.trim();
  if (configured) {
    return configured;
  }
  if ((env.NODE_ENV?.trim() ?? '').toLowerCase() === 'production') {
    throw new Error(
      'FRONTEND_URL is required in production: verification and reset email links are built from it'
    );
  }
  return DEFAULT_FRONTEND_URL;
};

const loadRescueAppUrl = (env: NodeJS.ProcessEnv): string => {
  const configured = env.RESCUE_FRONTEND_URL?.trim();
  if (configured) {
    return configured;
  }
  if ((env.NODE_ENV?.trim() ?? '').toLowerCase() === 'production') {
    throw new Error(
      'RESCUE_FRONTEND_URL is required in production: staff invitation email links are built from it'
    );
  }
  return DEFAULT_RESCUE_FRONTEND_URL;
};

// Unlike FRONTEND_URL and RESCUE_FRONTEND_URL this is not required in
// production: deployments that predate it have no ADMIN_FRONTEND_URL set, and
// refusing to boot would take their notifications service down on the next
// deploy. Falling back to FRONTEND_URL keeps their admin reset links exactly
// as they were (on the client app) until the variable is set.
const loadAdminAppUrl = (env: NodeJS.ProcessEnv): string => {
  const configured = env.ADMIN_FRONTEND_URL?.trim();
  if (configured) {
    return configured;
  }
  if ((env.NODE_ENV?.trim() ?? '').toLowerCase() === 'production') {
    return loadFrontendUrl(env);
  }
  return DEFAULT_ADMIN_FRONTEND_URL;
};

const loadPushProviderConfig = (env: NodeJS.ProcessEnv): PushProviderConfig => {
  const requested = env.PUSH_PROVIDER?.trim().toLowerCase() ?? 'console';
  const isProd = (env.NODE_ENV?.trim() ?? '').toLowerCase() === 'production';

  switch (requested) {
    case 'console':
      if (isProd) {
        throw new Error(
          "PUSH_PROVIDER='console' is not permitted in production — every push notification would land in stdout"
        );
      }
      return { kind: 'console' };
    case 'fcm': {
      const serviceAccountJson = readSecret('FCM_SERVICE_ACCOUNT_JSON', env)?.trim();
      const projectId = env.FCM_PROJECT_ID?.trim();
      if (!serviceAccountJson) {
        throw new Error("PUSH_PROVIDER='fcm' requires FCM_SERVICE_ACCOUNT_JSON");
      }
      if (!projectId) {
        throw new Error("PUSH_PROVIDER='fcm' requires FCM_PROJECT_ID");
      }
      return { kind: 'fcm', serviceAccountJson, projectId };
    }
    case 'none':
      return { kind: 'none' };
    default:
      throw new Error(
        `PUSH_PROVIDER='${requested}' is not recognised (expected 'console' | 'fcm' | 'none')`
      );
  }
};

const loadEmailProviderConfig = (env: NodeJS.ProcessEnv): EmailProviderConfig => {
  const requested = env.EMAIL_PROVIDER?.trim().toLowerCase() ?? 'console';
  const isProd = (env.NODE_ENV?.trim() ?? '').toLowerCase() === 'production';

  switch (requested) {
    case 'console':
      // ADS-549: console in prod is a misconfig (every transactional
      // email would land in stdout). Surface the misconfig — the boot
      // path treats this as a fatal validation error. Staging is the one
      // exception: it runs NODE_ENV=production but must send no real email,
      // and testers read links back with `pnpm ops demo latest-email`.
      if (isProd && env.DEPLOY_ENV?.trim().toLowerCase() !== 'staging') {
        throw new Error(
          "EMAIL_PROVIDER='console' is not permitted in production — every transactional email would land in stdout"
        );
      }
      return { kind: 'console' };
    case 'ethereal':
      return { kind: 'ethereal' };
    case 'mailpit': {
      // Mailpit captures every email and delivers none, so in production it
      // would swallow real mail just as console does (ADS-549). Staging is
      // the one production-mode deployment that may use it.
      if (isProd && env.DEPLOY_ENV?.trim().toLowerCase() !== 'staging') {
        throw new Error(
          "EMAIL_PROVIDER='mailpit' is not permitted in production — every transactional email would be captured, not delivered"
        );
      }
      const host = env.MAILPIT_SMTP_HOST?.trim();
      if (!host) {
        throw new Error("EMAIL_PROVIDER='mailpit' requires MAILPIT_SMTP_HOST");
      }
      return {
        kind: 'mailpit',
        host,
        port: parsePort(env.MAILPIT_SMTP_PORT, DEFAULT_MAILPIT_SMTP_PORT, 'MAILPIT_SMTP_PORT'),
      };
    }
    case 'resend': {
      const apiKey = readSecret('RESEND_API_KEY', env)?.trim();
      const fromEmail = env.DEFAULT_FROM_EMAIL?.trim();
      if (!apiKey) {
        throw new Error("EMAIL_PROVIDER='resend' requires RESEND_API_KEY");
      }
      if (!fromEmail) {
        throw new Error("EMAIL_PROVIDER='resend' requires DEFAULT_FROM_EMAIL");
      }
      return {
        kind: 'resend',
        apiKey,
        fromEmail,
        fromName: env.DEFAULT_FROM_NAME?.trim() || "Adopt Don't Shop",
        replyTo: env.DEFAULT_REPLY_TO_EMAIL?.trim() || undefined,
      };
    }
    default:
      throw new Error(
        `EMAIL_PROVIDER='${requested}' is not recognised (expected 'console' | 'ethereal' | 'mailpit' | 'resend')`
      );
  }
};
