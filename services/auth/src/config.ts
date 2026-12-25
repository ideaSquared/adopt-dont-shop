import {
  parsePort,
  requireDistinctSecrets,
  requireHexSecret,
  requireSecret,
} from '@adopt-dont-shop/config-secrets';

export type AuthConfig = {
  // HTTP port for the boot-readiness surface (/health/simple). Distinct
  // from service.backend's 5000, service.gateway's 4000,
  // service.notifications' 5001.
  port: number;
  host: string;
  // gRPC server port. AuthService.{Login, Logout, RefreshToken,
  // ValidateToken, GetMe, AssignRole} bind here once Phase 2.3c brings
  // the server online. Convention: HTTP + 1000.
  grpcPort: number;
  // Environment label, surfaced in health responses and on log lines.
  environment: string;
  // Postgres connection string. Required for migrations + the runtime
  // database client. Same physical Postgres as service.backend; this
  // service owns the `auth` schema (CAD-style schema-per-service).
  databaseUrl: string;
  // Schema name. Defaults to `auth` — every table in this service
  // lives here and other services don't read it directly.
  schema: string;
  // NATS bus. Phase 2.4+ publishes auth.userCreated, auth.roleAssigned,
  // auth.tokenRevoked etc. for downstream services to consume.
  natsUrl: string;
  // service.applications gRPC address. GetApplicantProfile resolves the
  // application there (under the caller's principal) before revealing who
  // applied.
  applicationsGrpcUrl: string;
  // service.rescue gRPC address. ListColleagueProfiles asks it who the
  // caller's rescue colleagues are (under the caller's principal).
  rescueGrpcUrl: string;
  // JWT signing secret for short-lived access tokens. Required at
  // boot — a misconfigured deploy must fail fast, not at first
  // login attempt.
  jwtSecret: string;
  // JWT signing secret for refresh tokens. Distinct from jwtSecret so
  // a leaked access-token secret doesn't compromise refresh either.
  jwtRefreshSecret: string;
  // AES-256-GCM key (64 hex chars / 32 bytes) used to encrypt TOTP secrets
  // at rest (ADS-914a) — a DB read alone must not yield usable 2FA secrets.
  encryptionKey: string;
  webauthn: WebAuthnConfig;
};

export type WebAuthnConfig = {
  // The domain passkeys are bound to. Must be the apps' shared parent domain,
  // so one passkey works in all three. Changing it orphans every passkey.
  rpId: string;
  // The exact app origins a passkey ceremony may come from.
  origins: string[];
};

// The dev apps (client, admin, rescue).
const DEV_WEBAUTHN: WebAuthnConfig = {
  rpId: 'localhost',
  origins: ['http://localhost:3000', 'http://localhost:3001', 'http://localhost:3002'],
};

// Localhost defaults for development only: in production an unset value must
// stop the boot, not leave passkeys bound to localhost.
const loadWebAuthnConfig = (env: NodeJS.ProcessEnv): WebAuthnConfig => {
  const rpId = env.WEBAUTHN_RP_ID?.trim() ?? '';
  const origins = (env.WEBAUTHN_ORIGINS ?? '')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean);
  if (env.NODE_ENV?.trim() === 'production' && (!rpId || origins.length === 0)) {
    throw new Error('WEBAUTHN_RP_ID and WEBAUTHN_ORIGINS are required in production');
  }
  return {
    rpId: rpId || DEV_WEBAUTHN.rpId,
    origins: origins.length > 0 ? origins : DEV_WEBAUTHN.origins,
  };
};

const DEFAULT_PORT = 5002;
const DEFAULT_GRPC_PORT = 6002;
const DEFAULT_HOST = '0.0.0.0';
const DEFAULT_SCHEMA = 'auth';
const DEFAULT_NATS_URL = 'nats://nats:4222';
const DEFAULT_APPLICATIONS_GRPC_URL = 'service-applications:6005';
const DEFAULT_RESCUE_GRPC_URL = 'service-rescue:6004';

export const loadConfig = (env: NodeJS.ProcessEnv = process.env): AuthConfig => {
  const port = parsePort(env.AUTH_PORT, DEFAULT_PORT, 'AUTH_PORT');
  const grpcPort = parsePort(env.AUTH_GRPC_PORT, DEFAULT_GRPC_PORT, 'AUTH_GRPC_PORT');

  const databaseUrl = requireSecret('DATABASE_URL', env, 'Postgres connection string');
  // HS256 signing secrets — enforce a 32-byte floor so a weak secret can't be
  // brute-forced offline to forge access/refresh tokens.
  const jwtSecret = requireSecret('JWT_SECRET', env, 'access-token signing secret', {
    minBytes: 32,
  });
  const jwtRefreshSecret = requireSecret(
    'JWT_REFRESH_SECRET',
    env,
    'refresh-token signing secret',
    { minBytes: 32 }
  );
  const encryptionKey = requireHexSecret('ENCRYPTION_KEY', env, {
    description: 'AES-256-GCM key for encrypting TOTP secrets at rest',
  });

  // The access/refresh signing secrets are separate keys by design (a leaked
  // access secret must not also forge refresh tokens); enforce they aren't
  // reused for the same value in production (ADS-1047).
  requireDistinctSecrets(
    {
      JWT_SECRET: jwtSecret,
      JWT_REFRESH_SECRET: jwtRefreshSecret,
      ENCRYPTION_KEY: encryptionKey,
    },
    env
  );

  return {
    port,
    grpcPort,
    host: env.AUTH_HOST?.trim() || DEFAULT_HOST,
    environment: env.NODE_ENV?.trim() || 'development',
    databaseUrl,
    schema: env.AUTH_SCHEMA?.trim() || DEFAULT_SCHEMA,
    natsUrl: env.NATS_URL?.trim() || DEFAULT_NATS_URL,
    applicationsGrpcUrl: env.APPLICATIONS_GRPC_URL?.trim() || DEFAULT_APPLICATIONS_GRPC_URL,
    rescueGrpcUrl: env.RESCUE_GRPC_URL?.trim() || DEFAULT_RESCUE_GRPC_URL,
    jwtSecret,
    jwtRefreshSecret,
    encryptionKey,
    webauthn: loadWebAuthnConfig(env),
  };
};
