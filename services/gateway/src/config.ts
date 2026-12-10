import { loadBillingConfig, readSecret, type BillingConfig } from '@adopt-dont-shop/config-secrets';
import { DISTINCT_SECRET_PAIRS, envCorsOriginField } from '@adopt-dont-shop/lib.validation';

export type GatewayConfig = {
  // Port the gateway listens on. Nginx (already in docker-compose)
  // routes the public api.localhost host here.
  port: number;
  host: string;
  // Environment label, surfaced in health responses and on log lines.
  // Falls back to NODE_ENV.
  environment: string;
  // NATS bus. Phase 1.5 onwards: gateway subscribes to notifications.*
  // (and chat.*, applications.* etc. as services extract) and fans the
  // events to connected Socket.IO clients.
  natsUrl: string;
  // service.notifications gRPC URL — Phase 1.6 cuts /api/notifications/*
  // over to this address. Phase 2+ services add their own URLs here.
  notificationsGrpcUrl: string;
  // service.auth gRPC URL — Phase 2.5 onwards the gateway calls
  // AuthService.ValidateToken for every non-public request so the
  // x-user-* metadata is server-derived from a JWT instead of being
  // client-trusted (the Phase 1.5 dev mode).
  authGrpcUrl: string;
  // service.pets gRPC URL — Phase 3.5 cuts /api/pets/* over to this
  // address.
  petsGrpcUrl: string;
  // service.rescue gRPC URL — Phase 4.5 cuts /api/rescue/* over to
  // this address.
  rescueGrpcUrl: string;
  // service.applications gRPC URL — Phase 5.3d cuts /api/applications/*
  // over to this address.
  applicationsGrpcUrl: string;
  // service.moderation gRPC URL — Phase 8.5 cuts /api/moderation/* over
  // to this address.
  moderationGrpcUrl: string;
  // service.matching gRPC URL — Phase 9.5 cuts /api/matching/* over to
  // this address.
  matchingGrpcUrl: string;
  // service.audit gRPC URL — Phase 10.5 cuts /api/audit/* over to this
  // address.
  auditGrpcUrl: string;
  // service.chat gRPC URL — Phase 6.x cuts /api/v1/chats/* + the
  // message-level reaction endpoint over to this address.
  chatGrpcUrl: string;
  // service.cms gRPC URL. CMS extracted as its own service (the original
  // plan folded it into the gateway, but the SPA shape is large enough
  // — content, menus, versions — that it earns its own schema/service).
  cmsGrpcUrl: string;
  // Storage for uploaded files (e.g. application documents). The gateway
  // stores bytes via @adopt-dont-shop/storage, then records metadata via
  // the owning service's RPC. Defaults to local under ./uploads — set
  // STORAGE_PROVIDER=s3 + the S3 vars below to switch. Shape mirrors
  // StorageConfig from @adopt-dont-shop/storage (provider + local + s3),
  // plus a gateway-only maxFileSize for multipart's body limit.
  storage: {
    provider: 'local' | 's3';
    local: { directory: string; publicPath: string };
    s3: {
      bucket?: string;
      region?: string;
      accessKeyId?: string;
      secretAccessKey?: string;
      cloudFrontDomain?: string;
    };
    maxFileSize: number;
    // HMAC secret used to sign + verify /uploads-signed URLs. Optional
    // because dev environments may run without it (the route then returns
    // 503). Production sets UPLOAD_SIGNING_SECRET — shared with anything
    // else that wants to mint a signed URL.
    signingSecret?: string;
  };
  // clamd (ClamAV daemon) AV-scan chokepoint (ADS-1241 / ADS-848 step 3).
  // Every upload's bytes are scanned via @adopt-dont-shop/lib.av-scan
  // before they reach storage. host/port default to the docker-compose
  // service name + clamd's standard port, mirroring the *GrpcUrl defaults
  // above.
  avScan: {
    host: string;
    port: number;
    // What to do when the scanner can't be reached: reject the upload
    // (fail CLOSED, true) or let it through (fail OPEN, false).
    // HARD-enforced true in production regardless of CLAMAV_FAIL_OPEN —
    // see buildAvScanConfig.
    failClosed: boolean;
  };
  // Gateway-folded routes — per the plan's "small static reads fold
  // into service.gateway" guidance. Each block is independently
  // toggle-able so a deploy can roll out legal vs config separately.
  legal: {
    enabled: boolean;
    // Absolute path to the directory holding terms.md / privacy.md /
    // cookies.md. Defaults to the monorepo's docs/legal dir; docker
    // sets this to the mounted path inside the gateway container.
    docsDir: string;
  };
  config: {
    publicEnabled: boolean;
  };
  // HMAC key for signed principal tokens (ADS-800). When set, the
  // authenticate middleware stamps a signed x-principal-token alongside
  // the x-user-* headers so downstream gRPC services running with the
  // same key can verify the principal instead of trusting bare headers.
  // Optional: unset → legacy header-only propagation (phased rollout).
  // Read via config-secrets so PRINCIPAL_SIGNING_KEY_FILE works.
  principalSigningKey: string | undefined;
  // ADS-1327: optional shared secret gating /metrics. Unset (the default)
  // keeps /metrics fully public inside the docker network, matching the
  // accepted-risk posture documented for internal gRPC trust; set it to
  // require `Authorization: Bearer <token>` from the Prometheus scraper.
  metricsBearerToken: string | undefined;
  // Test-only one-time-token peek seam (ADS-871). Lets the Playwright e2e
  // suite read password-reset / email-verification / staff-invitation tokens
  // that are normally only delivered by email, so it can drive the full
  // auth round-trips. SECURITY: this exposes one-time secrets, so it is
  // OFF unless E2E_TOKEN_PEEK === "true", and loadConfig HARD-REFUSES to
  // enable it when NODE_ENV === 'production' (boot fails). It also needs a
  // databaseUrl, which production never wires to the gateway. See
  // routes/test-token-peek.ts.
  testTokenPeek: {
    enabled: boolean;
    // Postgres connection string for the shared (schema-per-service) DB the
    // seam queries directly. Undefined unless DATABASE_URL is set.
    databaseUrl: string | undefined;
  };
  // Placeholder billing (#2354). `enabled` (BILLING_ENABLED, default false) is the
  // backend half of the double gate: off, the Stripe webhook route is not
  // registered and 404s like any unknown /api/* path. `devWebhookEnabled` also
  // turns on the dev-only route that fires a signed fake webhook. It needs
  // BILLING_DEV_WEBHOOK=true and NODE_ENV of exactly development or test; set
  // anywhere else, loadConfig throws.
  billing: BillingConfig & { devWebhookEnabled: boolean };
  // CORS — explicit allowed-origin list for the @fastify/cors plugin.
  // Loaded from CORS_ORIGIN (comma-separated). The list must include the
  // origins of every SPA that calls the gateway directly. nginx also
  // applies CORS at the edge; the gateway layer is defence-in-depth for
  // scenarios where the gateway is hit without nginx in front.
  cors: {
    origins: string[];
  };
  // Public origins the widget feed builds absolute URLs from: the client app (card links) and the
  // host serving /uploads (pet images). Both optional; unset, the feed returns bare paths.
  publicUrls?: {
    clientBaseUrl?: string;
    apiBaseUrl?: string;
  };
  // Whether an X-Forwarded-For header on an inbound connection may be trusted
  // to carry the real client IP (ADS-1021). True only when a trusted proxy
  // (nginx) sits in front and overwrites XFF with the peer address — then the
  // WebSocket handshake rate limiter keys per real client. False on a bare
  // gateway reachable directly, where a client controls XFF and could rotate
  // buckets (or pin a victim's) to defeat the limiter, so the raw socket
  // address is used instead. Sourced from TRUST_PROXY; defaults true in
  // production/staging (deployed behind nginx, matching the HTTP path's
  // trustProxy:1) and false otherwise so debug/direct runs are safe by default.
  trustProxy: boolean;
  // Rate limiting — applied at the gateway edge for every route.
  // Backed by a shared Redis store in production/staging so per-replica
  // limits don't multiply by N replicas. Falls back to an in-memory
  // store (with a logged warning) if Redis is unreachable.
  // Daily caps for POST /api/v1/chats/enquiries: per source IP (backstop) and
  // per authenticated user (the real control, ADS-1421). Env-overridable for
  // dev/e2e only — loadConfig throws if production/staging overrides either.
  enquiryRateLimit: {
    ipMax: number;
    userMax: number;
  };
  // Per source IP backstop on POST /api/v1/users/me/erasure-request (per
  // hour). Env-overridable for e2e only (every spec shares one docker-side
  // IP) — loadConfig throws if production/staging overrides it.
  erasureRateLimit: {
    ipMax: number;
  };
  rateLimit: {
    // Redis URL for the shared rate-limit store. When unset the gateway
    // runs with an in-memory store only (single-replica / dev use).
    redisUrl: string | undefined;
    // Maximum requests per IP per window (global blanket limit).
    // Override with GATEWAY_RATE_LIMIT_MAX env var.
    max: number;
    // Time window in ms or @lukeed/ms string, e.g. "1 minute".
    // Override with GATEWAY_RATE_LIMIT_WINDOW env var.
    timeWindow: string;
  };
  // In-stack maintenance-mode switch (ADS-1325), the only one there is.
  // A hard, server-side switch: when the file at `filePath`
  // exists, the onRequest hook in middleware/maintenance.ts rejects every
  // /api/* request with 503, except /health/* and the allowlisted IPs /
  // bypass token below. See docs/runbooks/maintenance-mode.md.
  // Sentry tunnel for the SPAs (routes/monitoring-tunnel.ts). The DSN of the
  // GlitchTip project that frontend errors go to, as the gateway reaches it on
  // the Docker network (http://<key>@glitchtip-web:8080/<id>). Unset (the
  // default) leaves POST /api/v1/monitoring/errors unregistered.
  sentryTunnelDsn: string | undefined;
  maintenance: {
    filePath: string;
    // Client IPs (matched against the trust-proxy-resolved req.ip) that
    // bypass the 503 — e.g. an on-call operator's IP. Comma-separated
    // MAINTENANCE_ALLOWLIST_IPS.
    allowlistIps: string[];
    // Shared-secret bypass via the x-maintenance-bypass request header.
    // Optional — unset disables the token bypass entirely.
    bypassToken: string | undefined;
  };
};

const DEFAULT_PORT = 4000;
const DEFAULT_HOST = '0.0.0.0';
const DEFAULT_NATS_URL = 'nats://nats:4222';
const DEFAULT_NOTIFICATIONS_GRPC_URL = 'service-notifications:6001';
const DEFAULT_AUTH_GRPC_URL = 'service-auth:6002';
const DEFAULT_PETS_GRPC_URL = 'service-pets:6003';
const DEFAULT_RESCUE_GRPC_URL = 'service-rescue:6004';
const DEFAULT_APPLICATIONS_GRPC_URL = 'service-applications:6005';
const DEFAULT_MODERATION_GRPC_URL = 'service-moderation:6007';
const DEFAULT_MATCHING_GRPC_URL = 'service-matching:6008';
const DEFAULT_AUDIT_GRPC_URL = 'service-audit:6009';
const DEFAULT_CHAT_GRPC_URL = 'service-chat:6006';
const DEFAULT_CMS_GRPC_URL = 'service-cms:6010';

export const loadConfig = (env: NodeJS.ProcessEnv = process.env): GatewayConfig => {
  const portRaw = env.GATEWAY_PORT?.trim();
  const port = portRaw ? Number.parseInt(portRaw, 10) : DEFAULT_PORT;
  if (Number.isNaN(port) || port <= 0) {
    throw new Error(`GATEWAY_PORT must be a positive integer, got "${portRaw}"`);
  }
  const environment = env.NODE_ENV?.trim() || 'development';
  assertDistinctSecrets(env, environment);

  return {
    port,
    host: env.GATEWAY_HOST?.trim() || DEFAULT_HOST,
    environment,
    natsUrl: env.NATS_URL?.trim() || DEFAULT_NATS_URL,
    notificationsGrpcUrl: env.NOTIFICATIONS_GRPC_URL?.trim() || DEFAULT_NOTIFICATIONS_GRPC_URL,
    authGrpcUrl: env.AUTH_GRPC_URL?.trim() || DEFAULT_AUTH_GRPC_URL,
    petsGrpcUrl: env.PETS_GRPC_URL?.trim() || DEFAULT_PETS_GRPC_URL,
    rescueGrpcUrl: env.RESCUE_GRPC_URL?.trim() || DEFAULT_RESCUE_GRPC_URL,
    applicationsGrpcUrl: env.APPLICATIONS_GRPC_URL?.trim() || DEFAULT_APPLICATIONS_GRPC_URL,
    moderationGrpcUrl: env.MODERATION_GRPC_URL?.trim() || DEFAULT_MODERATION_GRPC_URL,
    matchingGrpcUrl: env.MATCHING_GRPC_URL?.trim() || DEFAULT_MATCHING_GRPC_URL,
    auditGrpcUrl: env.AUDIT_GRPC_URL?.trim() || DEFAULT_AUDIT_GRPC_URL,
    chatGrpcUrl: env.CHAT_GRPC_URL?.trim() || DEFAULT_CHAT_GRPC_URL,
    cmsGrpcUrl: env.CMS_GRPC_URL?.trim() || DEFAULT_CMS_GRPC_URL,
    storage: buildStorageConfig(env),
    avScan: buildAvScanConfig(env, environment),
    legal: {
      enabled: env.GATEWAY_LEGAL_ENABLED?.trim().toLowerCase() !== 'false',
      docsDir: env.LEGAL_DOCS_DIR?.trim() || 'docs/legal',
    },
    config: {
      publicEnabled: env.GATEWAY_CONFIG_ENABLED?.trim().toLowerCase() !== 'false',
    },
    principalSigningKey: readOptionalSecret('PRINCIPAL_SIGNING_KEY', env, 32),
    metricsBearerToken: readOptionalSecret('METRICS_BEARER_TOKEN', env, 16),
    testTokenPeek: buildTestTokenPeekConfig(env),
    billing: buildBillingConfig(env),
    cors: buildCorsConfig(env, environment),
    publicUrls: {
      clientBaseUrl: env.FRONTEND_URL?.trim() || undefined,
      apiBaseUrl: env.API_URL?.trim() || undefined,
    },
    trustProxy: buildTrustProxy(env, environment),
    rateLimit: buildRateLimitConfig(env),
    enquiryRateLimit: buildEnquiryRateLimitConfig(env, environment),
    erasureRateLimit: buildErasureRateLimitConfig(env, environment),
    sentryTunnelDsn: env.SENTRY_TUNNEL_DSN?.trim() || undefined,
    maintenance: buildMaintenanceConfig(env),
  };
};

const DEFAULT_MAINTENANCE_MODE_FILE = '/run/maintenance';

// Build the maintenance-mode config block (ADS-1325). See the type comment
// above for what each field gates.
function buildMaintenanceConfig(env: NodeJS.ProcessEnv): GatewayConfig['maintenance'] {
  const allowlistIps = (env.MAINTENANCE_ALLOWLIST_IPS?.trim() || '')
    .split(',')
    .map(ip => ip.trim())
    .filter(Boolean);
  return {
    filePath: env.MAINTENANCE_MODE_FILE?.trim() || DEFAULT_MAINTENANCE_MODE_FILE,
    allowlistIps,
    bypassToken: readOptionalSecret('MAINTENANCE_BYPASS_TOKEN', env, 16),
  };
}

// TRUST_PROXY gates whether X-Forwarded-For is believed (ADS-1021). Explicit
// 'true'/'false' (or '1'/'0') wins; absent, it follows the deployment posture:
// production/staging run behind nginx (which overwrites XFF) so trust is on and
// the WS handshake limiter buckets per real client, while every other
// environment defaults off so a directly-reachable gateway can't be spoofed.
function buildTrustProxy(env: NodeJS.ProcessEnv, environment: string): boolean {
  const raw = env.TRUST_PROXY?.trim().toLowerCase();
  if (raw === 'true' || raw === '1') {
    return true;
  }
  if (raw === 'false' || raw === '0') {
    return false;
  }
  return environment === 'production' || environment === 'staging';
}

// Build the CORS config block. CORS_ORIGIN is a comma-separated list
// of allowed origins (e.g. "http://localhost:3000,http://localhost:3001").
// Defaults to localhost dev origins when unset so local dev works without
// extra config. production/staging FAIL CLOSED instead: booting with the
// localhost allowlist + credentials:true (see server.ts) would let any
// page on *.localhost issue credentialed cross-origin requests against a
// real prod/staging deploy (ADS-967).
function buildCorsConfig(env: NodeJS.ProcessEnv, environment: string): GatewayConfig['cors'] {
  const raw = env.CORS_ORIGIN?.trim() || '';
  if (!raw) {
    if (environment === 'production' || environment === 'staging') {
      throw new Error(
        `CORS_ORIGIN must be set when NODE_ENV=${environment} — refusing to fall back to the localhost dev allowlist`
      );
    }
    return {
      origins: [
        'http://localhost:3000',
        'http://localhost:3001',
        'http://localhost:3002',
        'http://localhost',
        'http://admin.localhost',
        'http://rescue.localhost',
        'http://api.localhost',
      ],
    };
  }
  // ADS-1323: packages/lib.validation's envCorsOriginField rejects a
  // wildcard ('*') anywhere in the comma-separated list — reused here
  // (rather than reimplemented) so a bad prod/staging config fails gateway
  // boot instead of silently allowing credentialed cross-origin requests
  // from any page.
  if (environment === 'production' || environment === 'staging') {
    const result = envCorsOriginField.safeParse(raw);
    if (!result.success) {
      throw new Error(
        `CORS_ORIGIN is invalid for NODE_ENV=${environment}: ${result.error.issues.map(i => i.message).join('; ')}`
      );
    }
  }
  const origins = raw
    .split(',')
    .map(o => o.trim())
    .filter(Boolean);
  return { origins };
}

// Build the rate-limit config block.
function buildRateLimitConfig(env: NodeJS.ProcessEnv): GatewayConfig['rateLimit'] {
  const maxRaw = env.GATEWAY_RATE_LIMIT_MAX?.trim();
  const max = maxRaw ? Number.parseInt(maxRaw, 10) : 100;
  return {
    redisUrl: readSecret('REDIS_URL', env)?.trim() || undefined,
    max: Number.isNaN(max) || max <= 0 ? 100 : max,
    timeWindow: env.GATEWAY_RATE_LIMIT_WINDOW?.trim() || '1 minute',
  };
}

const DEFAULT_ENQUIRY_IP_MAX = 200;
const DEFAULT_ENQUIRY_USER_MAX = 20;

// Positive integer from env, or the default when unset / non-numeric / <= 0
// (same lenient parsing as GATEWAY_RATE_LIMIT_MAX).
function readPositiveInt(raw: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(raw?.trim() ?? '', 10);
  return Number.isNaN(parsed) || parsed <= 0 ? fallback : parsed;
}

// Daily caps on POST /api/v1/chats/enquiries. They exist as env vars only so
// dev and e2e can lift them; a deployed environment (production/staging)
// must run the defaults, so any other value THROWS at boot — same pattern
// as the E2E_TOKEN_PEEK guard below.
function buildEnquiryRateLimitConfig(
  env: NodeJS.ProcessEnv,
  environment: string
): GatewayConfig['enquiryRateLimit'] {
  const ipMax = readPositiveInt(env.GATEWAY_ENQUIRY_IP_RATE_LIMIT_MAX, DEFAULT_ENQUIRY_IP_MAX);
  const userMax = readPositiveInt(
    env.GATEWAY_ENQUIRY_USER_RATE_LIMIT_MAX,
    DEFAULT_ENQUIRY_USER_MAX
  );
  if (environment === 'production' || environment === 'staging') {
    assertDefault('GATEWAY_ENQUIRY_IP_RATE_LIMIT_MAX', ipMax, DEFAULT_ENQUIRY_IP_MAX, environment);
    assertDefault(
      'GATEWAY_ENQUIRY_USER_RATE_LIMIT_MAX',
      userMax,
      DEFAULT_ENQUIRY_USER_MAX,
      environment
    );
  }
  return { ipMax, userMax };
}

const DEFAULT_ERASURE_IP_MAX = 5;

// Same dev/e2e-only override rule as the enquiry caps above.
function buildErasureRateLimitConfig(
  env: NodeJS.ProcessEnv,
  environment: string
): GatewayConfig['erasureRateLimit'] {
  const ipMax = readPositiveInt(env.GATEWAY_ERASURE_IP_RATE_LIMIT_MAX, DEFAULT_ERASURE_IP_MAX);
  if (environment === 'production' || environment === 'staging') {
    assertDefault('GATEWAY_ERASURE_IP_RATE_LIMIT_MAX', ipMax, DEFAULT_ERASURE_IP_MAX, environment);
  }
  return { ipMax };
}

function assertDefault(name: string, value: number, fallback: number, environment: string): void {
  if (value !== fallback) {
    throw new Error(
      `${name} must not be overridden in ${environment} — it is for dev/e2e only (default ${fallback})`
    );
  }
}

// Build the test-token-peek config block (ADS-871). The seam is OFF by
// default and can only be turned on outside a deployed environment: even if a
// misconfig sets E2E_TOKEN_PEEK=true in a production or staging deploy, this
// THROWS at boot so the gateway never comes up exposing one-time secrets.
// Staging is included alongside production (ADS-1271) — it's treated as a
// deployed environment everywhere else in this file (see buildTrustProxy /
// buildCorsConfig), and the unauthenticated token-mint routes this seam
// exposes are just as exploitable there. The seam additionally needs
// DATABASE_URL (which prod never wires to the gateway) — defence in depth.
// Enabled requires the exact string "true" (case-insensitive), per the
// isEnabled() convention.
function buildTestTokenPeekConfig(env: NodeJS.ProcessEnv): GatewayConfig['testTokenPeek'] {
  const enabled = isEnabled(env.E2E_TOKEN_PEEK);
  const environment = env.NODE_ENV?.trim() || 'development';
  if (enabled && (environment === 'production' || environment === 'staging')) {
    throw new Error(
      `E2E_TOKEN_PEEK must never be enabled in ${environment} — it exposes one-time auth tokens`
    );
  }
  return {
    enabled,
    databaseUrl: readSecret('DATABASE_URL', env)?.trim() || undefined,
  };
}

// The dev fake-webhook route signs fake billing events with the REAL webhook secret, on a public
// route, so anyone who can reach it can set any rescue's plan. It therefore needs an explicit
// BILLING_DEV_WEBHOOK=true AND a NODE_ENV that is exactly "development" or "test" (an allow-list:
// "prod", "Production", "preprod" or an unset NODE_ENV do not qualify). Switched on anywhere else,
// boot fails, as for E2E_TOKEN_PEEK below.
const DEV_WEBHOOK_ENVIRONMENTS: ReadonlySet<string> = new Set(['development', 'test']);

function buildBillingConfig(env: NodeJS.ProcessEnv): GatewayConfig['billing'] {
  const billing = loadBillingConfig(env);
  const devRequested = isEnabled(env.BILLING_DEV_WEBHOOK);
  if (devRequested && !DEV_WEBHOOK_ENVIRONMENTS.has(env.NODE_ENV?.trim() ?? '')) {
    throw new Error(
      'BILLING_DEV_WEBHOOK may only be enabled when NODE_ENV is "development" or "test" — it signs fake billing events with the real webhook secret'
    );
  }
  return { ...billing, devWebhookEnabled: billing.enabled && devRequested };
}

// A boolean env flag is on only for the exact string "true" (case-insensitive).
// Anything else — unset, "false", "0", "" — is treated as off.
function isEnabled(raw: string | undefined): boolean {
  return raw?.trim().toLowerCase() === 'true';
}

// Build the storage config block. Mirrors @adopt-dont-shop/storage's
// StorageConfig shape: both `local` and `s3` are always present (s3
// fields are optional); `provider` selects which one drives uploads.
function buildStorageConfig(env: NodeJS.ProcessEnv): GatewayConfig['storage'] {
  const provider: 'local' | 's3' = env.STORAGE_PROVIDER?.trim() === 's3' ? 's3' : 'local';
  const maxFileSizeRaw = env.MAX_FILE_SIZE?.trim();
  const maxFileSize = maxFileSizeRaw ? Number.parseInt(maxFileSizeRaw, 10) : 10485760;
  return {
    provider,
    local: {
      directory: env.UPLOAD_DIR?.trim() || 'uploads',
      publicPath: env.PUBLIC_UPLOAD_PATH?.trim() || '/uploads',
    },
    s3: {
      bucket: env.S3_BUCKET_NAME?.trim(),
      region: env.S3_REGION?.trim() || 'us-east-1',
      accessKeyId: env.AWS_ACCESS_KEY_ID?.trim(),
      secretAccessKey: env.AWS_SECRET_ACCESS_KEY?.trim(),
      cloudFrontDomain: env.CLOUDFRONT_DOMAIN?.trim(),
    },
    // Multipart body limit — 10 MiB default. Override with MAX_FILE_SIZE
    // if larger PDFs are expected. A non-numeric / non-positive value falls
    // back to the default rather than plumbing NaN into the body limit
    // (mirrors buildRateLimitConfig).
    maxFileSize: Number.isNaN(maxFileSize) || maxFileSize <= 0 ? 10485760 : maxFileSize,
    signingSecret: readOptionalSecret('UPLOAD_SIGNING_SECRET', env, 32),
  };
}

const DEFAULT_CLAMAV_HOST = 'clamav';
const DEFAULT_CLAMAV_PORT = 3310;

// Build the AV-scan config block (ADS-1241 / ADS-848 step 3). host/port
// default to the docker-compose service name + clamd's standard TCP port,
// so no env override is needed in the dev/prod/staging compose files
// (mirrors the *_GRPC_URL defaults above). failClosed governs what
// scanBytes() does when clamd can't be reached: production and staging
// HARD-enforce true regardless of CLAMAV_FAIL_OPEN — staging is a deployed,
// tester-reachable environment (treated the same way by buildTrustProxy /
// buildCorsConfig / buildTestTokenPeekConfig / assertDistinctSecrets in this
// file), so an unreachable scanner must never silently let a file through
// there either (ADS-1339). Other environments read CLAMAV_FAIL_OPEN so a
// local/dev box without clamd running doesn't have every upload rejected.
function buildAvScanConfig(env: NodeJS.ProcessEnv, environment: string): GatewayConfig['avScan'] {
  const failOpen =
    isEnabled(env.CLAMAV_FAIL_OPEN) && environment !== 'production' && environment !== 'staging';
  const portRaw = env.CLAMAV_PORT?.trim();
  const port = portRaw ? Number.parseInt(portRaw, 10) : DEFAULT_CLAMAV_PORT;
  return {
    host: env.CLAMAV_HOST?.trim() || DEFAULT_CLAMAV_HOST,
    port: Number.isNaN(port) || port <= 0 ? DEFAULT_CLAMAV_PORT : port,
    failClosed: !failOpen,
  };
}

// Read an OPTIONAL secret that, when present, must clear a byte-length floor.
// Absence is fine (returns undefined — the consuming route degrades safely);
// a present-but-too-short value fails boot, because a weak HMAC secret is
// offline-brute-forceable and would let an attacker forge signatures (ADS-845).
function readOptionalSecret(
  name: string,
  env: NodeJS.ProcessEnv,
  minBytes: number
): string | undefined {
  const value = readSecret(name, env)?.trim();
  if (!value) {
    return undefined;
  }
  if (Buffer.byteLength(value, 'utf8') < minBytes) {
    throw new Error(`${name} must be at least ${minBytes} bytes`);
  }
  return value;
}

// ADS-1323: packages/lib.validation's DISTINCT_SECRET_PAIRS list (a reused
// secret raises the blast radius of a single disclosure) was dead code —
// nothing invoked it at runtime. The gateway only ever sets one of the
// paired secrets itself (UPLOAD_SIGNING_SECRET); every other pair compares
// against a var the gateway doesn't set, which `readSecret` reads as
// undefined and the guard below skips — so reusing the full shared list
// here is safe and future-proof (a secret this service starts reading
// later picks up the check for free) without requiring the rest of
// envBaseSchema (DB_HOST et al, which the gateway never sets — it owns no
// schema).
function assertDistinctSecrets(env: NodeJS.ProcessEnv, environment: string): void {
  if (environment !== 'production' && environment !== 'staging') {
    return;
  }
  for (const [a, b] of DISTINCT_SECRET_PAIRS) {
    const va = readSecret(a, env)?.trim();
    const vb = readSecret(b, env)?.trim();
    if (va && vb && va === vb) {
      throw new Error(
        `${a} and ${b} must be distinct. Reusing secrets increases compromise blast radius.`
      );
    }
  }
}
