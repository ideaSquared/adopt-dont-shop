// Gateway authentication middleware.
//
// Runs as a Fastify onRequest hook on EVERY request. Three things to do:
//
//   1. **Strip client-supplied identity headers.** The downstream gRPC
//      services trust `x-user-id` / `x-user-roles` /
//      `x-user-permissions` / `x-rescue-id` as ground truth. We must
//      NEVER let a client forge those, so we delete them unconditionally
//      before potentially restamping with the validated principal.
//
//   2. **Best-effort token validation.** The access token is read from
//      an `Authorization: Bearer <token>` header if present, otherwise
//      from the httpOnly `accessToken` cookie the gateway sets on
//      login/refresh (ADS-919) — the header wins so a non-browser API
//      caller can still authenticate explicitly. Either way, call
//      `service.auth.ValidateToken`. On success, stamp the principal
//      onto the request headers so downstream code (routes/notifications,
//      catch-all proxy) forwards them as gRPC/HTTP metadata. On failure
//      (invalid/expired/revoked token), respond 401 — we never forward
//      a request the auth service rejected.
//
//   3. **No token + protected path → pass through.** Public paths
//      (login, refresh, register, public webhooks, /health) need to
//      reach the relevant handler without an Authorization header. The
//      catch-all proxy keeps handling unauthenticated traffic during
//      strangler-fig migration — the monolith continues to apply its
//      own auth gate where it owns the path. The header strip step
//      already prevents privilege escalation via the catch-all.
//
// CAD parallel: this is the BFF gate CAD's gateway has. The discipline
// "strip first, then stamp" is the same lesson — a forgotten strip is
// the same as no auth at all.

import { status as grpcStatus, Metadata } from '@grpc/grpc-js';
import type { FastifyInstance, FastifyRequest } from 'fastify';

import { signPrincipalToken } from '@adopt-dont-shop/service-bootstrap';

import type { AuthClient } from '../grpc-clients/auth-client.js';
import type { RescueClient } from '../grpc-clients/rescue-client.js';
import { withRescueAdminPermissions } from './rescue-admin-permissions.js';
import { constantTimeEquals } from '../utils/constant-time.js';

import { extractAccessTokenFromCookie } from './auth-cookies.js';
import { type ServiceLogger } from '../logger.js';

// ADS-1255: routes that are reachable WITHOUT an authenticated principal opt
// in explicitly via `config: { public: true }`. The authenticate onRequest
// hook 401s a tokenless request to any route that does NOT set this — the
// gateway is protected-by-default, so a handler that forgets its own gate is
// still backstopped. Keyed on the matched route (not a URL prefix) so a public
// read and a protected mutation on the same path — GET /api/v1/pets (public)
// vs POST /api/v1/pets (protected) — are distinguished correctly.
declare module 'fastify' {
  interface FastifyContextConfig {
    public?: boolean;
  }
}

export type AuthMiddlewareOptions = {
  authClient: AuthClient;
  logger: ServiceLogger;
  // ADS-800: when set, a signed x-principal-token is stamped alongside
  // the x-user-* headers after ValidateToken succeeds, signed over the
  // same principal. buildMetadata forwards it so downstream services
  // running with the same PRINCIPAL_SIGNING_KEY verify the principal
  // cryptographically instead of trusting the bare headers.
  principalSigningKey?: string;
  // ADS-863: the auth principal does not carry the rescue tenant key (the
  // rescue↔user membership lives in the rescue service, not auth). When a
  // rescue client is provided, rescue-staff principals get their `rescueId`
  // resolved here and stamped into `x-rescue-id` / the signed principal so
  // rescue-scoped writes (pet create, application review/approve) pass the
  // tenant scope check. Optional + fail-open: without it, behaviour is
  // unchanged.
  rescueClient?: RescueClient;
  // ADS-1327: /metrics is otherwise fully unauthenticated (INFRA_PUBLIC_PREFIXES
  // below) — fine inside a docker network reachable only by a trusted Prometheus
  // scraper, but a defence-in-depth gap wherever that isolation doesn't hold.
  // Optional: unset keeps the current fully-public behaviour; set, a request to
  // /metrics must present this exact value as `Authorization: Bearer <token>`.
  metricsBearerToken?: string;
};

// Cache of userId → resolved membership: the rescue id (null when the user has no
// membership) and whether they are a rescue admin. Staff memberships change rarely,
// so a short TTL keeps the rescue lookup off the per-request hot path while staying
// fresh. A promotion, demotion or removal drops the entry (see
// invalidateRescueIdCache), so those take effect on the next request.
const RESCUE_ID_TTL_MS = 5 * 60_000;
type RescueMembership = { rescueId: string | null; isAdmin: boolean };
const NO_MEMBERSHIP: RescueMembership = { rescueId: null, isAdmin: false };
const rescueIdCache = new Map<string, RescueMembership & { expiresAt: number }>();
// Bumped on every invalidation so a lookup that was already in flight when the
// membership changed can tell its result is stale and must not be cached.
const invalidationGeneration = new Map<string, number>();

// ENG-1508: drop a user's cached membership so their next request re-resolves
// it. Called when the rescue service reports the user was removed from a rescue.
export function invalidateRescueIdCache(userId: string): void {
  rescueIdCache.delete(userId);
  invalidationGeneration.set(userId, (invalidationGeneration.get(userId) ?? 0) + 1);
}

// Resolve a rescue member's home rescue and admin flag via the rescue service,
// memoised. A missing membership (NOT_FOUND) or any upstream error yields no
// membership: the request proceeds without a rescue scope (as it did before this
// enrichment existed) and without admin permissions (privileges fail closed).
async function resolveRescueMembership(
  userId: string,
  roleStrings: string[],
  permissions: string[],
  rescueClient: RescueClient,
  principalSigningKey: string | undefined,
  logger: ServiceLogger
): Promise<RescueMembership> {
  const cached = rescueIdCache.get(userId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached;
  }

  const generation = invalidationGeneration.get(userId) ?? 0;
  let membership: RescueMembership = NO_MEMBERSHIP;
  try {
    const meta = new Metadata();
    meta.set('x-user-id', userId);
    meta.set('x-user-roles', roleStrings.join(','));
    meta.set('x-user-permissions', permissions.join(','));
    if (principalSigningKey) {
      meta.set(
        'x-principal-token',
        signPrincipalToken({ userId, roles: roleStrings, permissions }, principalSigningKey)
      );
    }
    const res = await rescueClient.getMyStaffMembership({}, meta);
    membership = {
      rescueId: res.staffMember?.rescueId ?? null,
      isAdmin: res.staffMember?.isAdmin ?? false,
    };
  } catch (err) {
    const code = (err as { code?: number }).code;
    if (code !== grpcStatus.NOT_FOUND) {
      logger.warn('rescueId enrichment failed', { userId }, err);
    }
    membership = NO_MEMBERSHIP;
  }

  if ((invalidationGeneration.get(userId) ?? 0) === generation) {
    rescueIdCache.set(userId, { ...membership, expiresAt: Date.now() + RESCUE_ID_TTL_MS });
  }
  return membership;
}

// Headers we strip on every request — anything else the client sends
// is forwarded as-is. x-principal-token is in the list because the
// gateway mints it itself (ADS-800); a client-supplied one must never
// survive.
const SPOOFABLE_HEADERS = [
  'x-user-id',
  'x-user-roles',
  'x-user-permissions',
  'x-rescue-id',
  'x-principal-token',
] as const;

// Infrastructure endpoints registered by shared packages — the liveness /
// readiness probes (service-bootstrap) and the Prometheus scrape
// (observability) — plus the OpenAPI spec. We can't tag these with
// `config: { public: true }` at their registration site, so they're matched
// by prefix here. This is safe ONLY because these prefixes have NO protected
// sibling routes (unlike the /api/v1/* surface, where public reads and
// protected mutations share prefixes — hence the per-route flag for those).
const INFRA_PUBLIC_PREFIXES = ['/health', '/metrics', '/openapi.json'] as const;

// A route is public when it opted in via `config: { public: true }` OR it's one
// of the shared-package infra endpoints above. Everything else is protected —
// a tokenless request to it is rejected by the hook below.
const isPublicRoute = (req: FastifyRequest): boolean =>
  req.routeOptions?.config?.public === true ||
  INFRA_PUBLIC_PREFIXES.some(prefix => req.url.startsWith(prefix));

export const registerAuthenticate = async (
  app: FastifyInstance,
  opts: AuthMiddlewareOptions
): Promise<void> => {
  const { authClient, logger, principalSigningKey, rescueClient, metricsBearerToken } = opts;

  app.addHook('onRequest', async (req, reply) => {
    // Step 1: strip spoofable headers. ALWAYS.
    for (const key of SPOOFABLE_HEADERS) {
      delete (req.headers as Record<string, unknown>)[key];
    }

    // ADS-1327: /metrics gate. Checked before the normal principal flow —
    // this is a static shared-secret comparison, not a user session, so it
    // never touches ValidateToken. Only takes effect when the operator has
    // opted in by setting METRICS_BEARER_TOKEN; otherwise /metrics keeps its
    // existing INFRA_PUBLIC_PREFIXES pass-through below.
    if (metricsBearerToken && req.url.startsWith('/metrics')) {
      const presented = extractBearerToken(req);
      if (presented === undefined || !constantTimeEquals(presented, metricsBearerToken)) {
        return reply.code(401).send({ error: 'authentication required' });
      }
      return;
    }

    const token = extractBearerToken(req) ?? extractAccessTokenFromCookie(req);
    const isPublic = isPublicRoute(req);

    // ADS-1255: protected-by-default backstop. A request with no token to a
    // route that has NOT opted into `config: { public: true }` is rejected
    // here rather than trusting the downstream handler to gate it — so a
    // handler that forgets its own check still fails closed. This path used to
    // pass through: a strangler-fig holdover from when the now-deleted monolith
    // served its own unauthenticated responses.
    if (!token) {
      if (isPublic) {
        return;
      }
      // ADS-1295: log only the path, not the full req.url — a query string
      // can carry a secret (e.g. ?email=... or ?token=...), and
      // redactSecretFields only redacts by object key, not by scanning
      // string values for embedded tokens. Routes are logged as patterns.
      logger.warn('rejecting request: authentication required on protected path', {
        route: req.routeOptions?.url ?? null,
      });
      return reply.code(401).send({ error: 'authentication required' });
    }

    // Public paths with a token: validate-but-don't-block. A login
    // request that happens to carry an old expired token shouldn't
    // 401 before the login attempt even starts.

    try {
      const metadata = new Metadata();
      const res = await authClient.validateToken({ accessToken: token }, metadata);
      const principal = res.principal;
      if (!principal) {
        // Shouldn't happen — ValidateToken either throws or returns
        // a principal — but guard so a future contract drift fails
        // closed instead of silently forwarding unauth as auth.
        if (!isPublic) {
          logger.warn('rejecting request: token validated but no principal returned', {
            route: req.routeOptions?.url ?? null,
          });
          return reply.code(401).send({ error: 'invalid token' });
        }
        return;
      }

      // Stamp the validated principal onto the request headers so
      // downstream code (gRPC client buildMetadata, catch-all proxy
      // forwarding) picks it up via the same paths that previously
      // trusted client-supplied versions.
      const headers = req.headers as Record<string, string>;
      const roles = principal.roles.map(stringifyRole);
      headers['x-user-id'] = principal.userId;
      headers['x-user-roles'] = roles.join(',');
      // ADS-863: resolve the rescue tenant key. The auth principal never
      // carries it (rescue membership lives in the rescue service), so for
      // rescue members (staff and volunteers) we look it up (cached,
      // fail-open). Gated on the role so non-rescue users never trigger the
      // lookup. The same lookup says whether the member is a rescue admin (#2451),
      // which adds the admin-only permissions below; it runs even when the
      // principal already carries a rescue id, because the flag is not in auth.
      let rescueId = principal.rescueId || undefined;
      let isRescueAdmin = false;
      if (rescueClient && roles.some(role => RESCUE_MEMBER_ROLES.has(role))) {
        const membership = await resolveRescueMembership(
          principal.userId,
          roles,
          [...principal.permissions],
          rescueClient,
          principalSigningKey,
          logger
        );
        rescueId = rescueId ?? membership.rescueId ?? undefined;
        isRescueAdmin = membership.isAdmin;
      }
      const permissions = withRescueAdminPermissions(principal.permissions, roles, isRescueAdmin);
      headers['x-user-permissions'] = permissions.join(',');
      if (rescueId) {
        headers['x-rescue-id'] = rescueId;
      }
      // ADS-800: sign the same principal so downstream services can
      // verify it instead of trusting the headers. Minted per request —
      // well inside the token TTL for any gRPC call this request makes.
      if (principalSigningKey) {
        headers['x-principal-token'] = signPrincipalToken(
          {
            userId: principal.userId,
            roles,
            permissions,
            ...(rescueId ? { rescueId } : {}),
          },
          principalSigningKey
        );
      }
    } catch (err) {
      // Invalid / expired / revoked token. On public paths, drop the
      // token and let the request continue unauthenticated (login,
      // refresh-token etc. don't need a valid existing token). On
      // protected paths, 401 — we never forward a request the auth
      // service rejected.
      if (isPublic) {
        return;
      }
      const grpcCode = (err as { code?: number }).code;
      const httpStatus = grpcCode === grpcStatus.UNAUTHENTICATED ? 401 : 500;
      if (httpStatus === 401) {
        // Invalid / expired / revoked token on a protected path. Log at
        // warn so a flood of 401s (e.g. a stale SPA session) is visible in
        // the gateway logs instead of failing silently.
        logger.warn('rejecting request: invalid token', { route: req.routeOptions?.url ?? null });
      } else {
        logger.error('ValidateToken upstream error', { route: req.routeOptions?.url ?? null }, err);
      }
      return reply.code(httpStatus).send({
        error: httpStatus === 401 ? 'invalid token' : 'internal_error',
      });
    }
  });
};

// --- Helpers ---------------------------------------------------------

// Avoid a regex with unbounded `\s+` — CodeQL flagged it as ReDoS-able
// on uncontrolled input. A plain prefix check + slice is O(n) and
// can't backtrack.
const BEARER_PREFIX = 'bearer ';

// Exported so middleware/csrf.ts can share this exact check (ADS-1327) —
// same rationale as extractAccessTokenFromCookie in auth-cookies.ts
// (ADS-1334): one definition of "this request is Bearer-authenticated"
// instead of two that can drift apart.
export function extractBearerToken(req: FastifyRequest): string | undefined {
  const raw = req.headers.authorization;
  if (typeof raw !== 'string') {
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed.length <= BEARER_PREFIX.length) {
    return undefined;
  }
  if (trimmed.slice(0, BEARER_PREFIX.length).toLowerCase() !== BEARER_PREFIX) {
    return undefined;
  }
  const token = trimmed.slice(BEARER_PREFIX.length).trim();
  return token.length > 0 ? token : undefined;
}

// The proto enum gives us the integer variant; we need the canonical
// string the downstream services compare against (`adopter`,
// `rescue_staff`, …). Defer the mapping to a tiny inline switch so
// this file doesn't depend on @adopt-dont-shop/lib.types.
// Roles whose holders belong to a rescue and so carry its tenant key.
const RESCUE_MEMBER_ROLES = new Set(['rescue_staff', 'rescue_volunteer']);

function stringifyRole(role: number): string {
  switch (role) {
    case 1:
      return 'adopter';
    case 2:
      return 'rescue_staff';
    case 3:
      return 'admin';
    case 4:
      return 'moderator';
    case 5:
      return 'super_admin';
    case 6:
      return 'support_agent';
    case 7:
      return 'rescue_volunteer';
    default:
      return '';
  }
}

// Exported for tests so the infra-prefix exception stays in sync with the
// middleware behaviour without duplication.
export const __TEST_INFRA_PUBLIC_PREFIXES = INFRA_PUBLIC_PREFIXES;
