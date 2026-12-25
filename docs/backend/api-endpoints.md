# API Endpoints Reference

Orientation for the gateway's REST surface. For the exhaustive, per-route contract
(request/response schemas, every path and status) the authoritative source is the OpenAPI
document, not this page.

## Where the full contract lives

The gateway generates its OpenAPI spec at runtime from each route's `schema` block
(`@fastify/swagger`, wired in `services/gateway/src/server.ts`).

- Human-browsable UI: `GET /docs`
- Machine-readable JSON: `GET /openapi.json`
- Checked-in snapshot: [`generated-openapi.json`](./generated-openapi.json) and
  [`generated-openapi.yaml`](./generated-openapi.yaml)

The live `/openapi.json` served by a running gateway is the source of truth. The two
`generated-openapi.*` files are a committed snapshot of it; regenerate them by capturing the
live spec from a running gateway, e.g. `curl -s http://localhost:4000/openapi.json > docs/backend/generated-openapi.json`.

The frontend's typed client is generated from a second committed copy,
`packages/lib.api/openapi/gateway.json`. That one needs no running gateway: `pnpm openapi:generate`
builds the server with stub gRPC clients and writes it, and `pnpm check:openapi-fresh` fails CI
when it no longer matches the routes. Route schemas are Zod first (see
`services/gateway/src/routes/pets.schemas.ts` and `route-schema.ts`); after changing one, run
`pnpm openapi:generate` and commit the result.

## Base URLs

| Environment | Base URL                                                             |
| ----------- | -------------------------------------------------------------------- |
| Development | `http://localhost:4000` (the Fastify gateway; the only HTTP surface) |
| Staging     | `https://api-staging.adoptdontshop.com`                              |
| Production  | `https://api.adoptdontshop.com`                                      |

All routes are versioned under `/api/v1/`.

## Authentication

Browser apps authenticate with cookies, not a hand-managed bearer token. `apiService` in
`@adopt-dont-shop/lib.api` sends `credentials: 'include'` and attaches a CSRF token
automatically:

1. `POST /api/v1/auth/login` — establishes the session. With a passkey, use
   `POST /api/v1/auth/passkeys/login/options` then `/login/verify` instead (no email, password
   or TOTP code).
2. `GET /api/v1/csrf-token` — issues the double-submit `csrfToken` cookie (ADS-919).
3. State-changing requests (POST/PUT/PATCH/DELETE) must echo that value in the `x-csrf-token`
   header; the gateway rejects a mutating request that carries the cookie but not the header.
4. `GET /api/v1/auth/me` — current user profile. `POST /api/v1/auth/refresh-token` renews.

GDPR self-service (ADS-1320): `GET /api/v1/users/me/export` returns a JSON export of the
signed-in user's own data (Art. 15/20 access + portability), reusing the auth service's
`ExportUserData` RPC scoped to the caller's own userId (`services/gateway/src/routes/
users-export.ts`); rate-limited to 5 requests/hour like `POST /api/v1/users/me/erasure-request`
(§4 of the [privacy policy](../legal/privacy.md)).

The OpenAPI document also declares a `bearerAuth` (JWT) scheme for non-browser integrators;
public routes (login, register, health) opt out with `security: []`.

## Caller location (`x-client-location`)

A caller's coordinates are precise PII, so they travel in a request **header**, never in the URL
(URLs end up in nginx access/error logs, Sentry events and trace attributes):

```http
x-client-location: <lat>,<lng>      e.g.  x-client-location: 51.5074,-0.1278
```

- Read by `GET /api/v1/pets`, `GET /api/v1/pets/:id` (adds `distance`, miles to the pet's rescue,
  1dp) and `GET /api/v1/rescues/nearby`. The parser is `parseClientLocationHeader` in
  `@adopt-dont-shop/service-bootstrap`: exactly two plain decimals, at most 40 characters,
  `lat` in [-90, 90], `lng` in [-180, 180]. Anything else (absent, malformed, repeated, out of
  range) is **ignored**, never an error, and simply yields no distance.
- Used in memory for the request only: never logged or stored, and the name is on the Sentry and
  `redactSecretFields` redaction lists. The gateway does not forward it to downstream services.
- Browser clients set it through `apiService.get(url, params, { headers })` (see
  `clientLocationOptions` in `@adopt-dont-shop/lib.pets`). The deprecated `lat` / `lng` query
  params are still read for already-deployed clients; nginx strips them from its logs.
- The discovery queue (`POST /api/v1/discovery/queue`) takes `latitude` / `longitude` in the JSON
  body, which no log format records, so it is unchanged.

## Pagination

List routes parse `page` and `limit` through a shared parser
(`services/gateway/src/middleware/pagination.ts`). Defaults are page 1, limit 20 (a route may
override). `limit` is hard-capped at `MAX_PAGE_LIMIT = 100`; a non-integer `page`/`limit` or a
`limit` above 100 returns HTTP 400 (no silent clamp). `sort`/`order` are per-route, not
universal.

## Errors

Every error response is `{ "error": string }`. The gateway maps the upstream gRPC status to an
HTTP status (`services/gateway/src/middleware/grpc-error.ts`). Only `INVALID_ARGUMENT`,
`NOT_FOUND` and `ALREADY_EXISTS` forward the upstream message; every other status — all 5xx and
the remaining 4xx (`PERMISSION_DENIED`, `FAILED_PRECONDITION`, `UNAUTHENTICATED`, `ABORTED`,
`RESOURCE_EXHAUSTED`) — gets a generic per-status message, so an upstream service cannot leak
untrusted text into a 4xx body (ADS-1364).

| gRPC status                                    | HTTP |
| ---------------------------------------------- | ---- |
| OK                                             | 200  |
| INVALID_ARGUMENT                               | 400  |
| UNAUTHENTICATED                                | 401  |
| PERMISSION_DENIED                              | 403  |
| NOT_FOUND                                      | 404  |
| ALREADY_EXISTS / ABORTED / FAILED_PRECONDITION | 409  |
| RESOURCE_EXHAUSTED                             | 429  |
| INTERNAL                                       | 500  |
| UNIMPLEMENTED                                  | 501  |
| UNAVAILABLE                                    | 503  |
| DEADLINE_EXCEEDED                              | 504  |

## Known channel limitations

`PATCH` on the notification-preferences route (`UpdateNotificationPreferences`,
`services/notifications/src/grpc/notification-prefs-handlers.ts`) rejects
`smsEnabled: true` with `400 INVALID_ARGUMENT` ("SMS is not available"). SMS
is modelled end-to-end — the DB enum/column, the preference gate, and a UI
toggle — but no SMS provider or worker exists behind it (ADS-1325); the field
stays in the schema so a future provider only needs to remove this check.
Setting `smsEnabled: false` is always accepted.

## Rate limiting

One global per-IP limiter (`@fastify/rate-limit`, `global: true`), default 100 requests per
1 minute, tunable via `GATEWAY_RATE_LIMIT_MAX` / `GATEWAY_RATE_LIMIT_WINDOW`
(`services/gateway/src/config.ts`). It is Redis-backed when `REDIS_URL` is set (N-replica-safe),
in-memory otherwise. Some domains set stricter per-route caps — e.g. `CHAT_RATE_LIMITS` in
`routes/chat.ts` (open-chat 10/min, send-message 60/min, react 30/min) — and the auth surface
adds a per-email limiter (~5/min/email, login 5/5min) on top of the per-IP cap. There are no
`X-RateLimit-*` headers; an exceeded limit returns HTTP 429.

## WebSocket events

Socket.IO is mounted at `/socket.io`. The gateway fans NATS domain events out to connected
sockets (`services/gateway/src/ws/`). Server-emitted events:

| Event                    | Payload                                     |
| ------------------------ | ------------------------------------------- |
| `chat:message:created`   | `{ messageId, chatId, senderUserId, body }` |
| `chat:message:read`      | `{ chatId, userId, upToMessageId }`         |
| `chat:reaction:added`    | `{ messageId, chatId, userId, emoji }`      |
| `chat:reaction:removed`  | `{ messageId, chatId, userId, emoji }`      |
| `notification:created`   | `{ notificationId, type, channel }`         |
| `notification:dismissed` | `{ notificationId }`                        |

There is no server-side typing indicator.

## Health

`GET /health` is the liveness probe (VPS-28): `200 { status: 'ok' }`, no dependency calls, no auth. The
external uptime check (`.github/workflows/uptime.yml`) may switch to it once it is deployed. `GET /health/simple` is the same
liveness probe with `{ status, service, environment }`, kept for the compose and CI callers that use it.
`GET /health/ready` is the dependency-aware readiness probe (ADS-1327): it actively probes the
gateway's backing dependencies and returns `200 { status: 'ok', service, environment, checks }`
when every hard dependency is reachable, or `503 { status: 'degraded', … }` with a per-dependency
breakdown when a hard dependency is down. NATS is a hard dependency; the rate-limit Redis is
degraded-tolerant (wired as `redisOptional`) and never gates `ok` — a failed `PING` shows as
`checks.redis: 'error'` but the route still returns 200. Each probe has a 2 second timeout. The gateway's
gRPC upstreams are not probed: a single down service must not pull the whole edge out of rotation, and
the per-route 503/504 mapping already reports it. The routes are registered in
`services/gateway/src/server.ts`; every backing service exposes `/health/simple` and `/health/ready` on its
own container port. There is no `/api/v1/health` route.
