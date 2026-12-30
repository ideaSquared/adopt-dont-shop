# Environment variable reference

Reference for the environment variables the stack reads, grouped by domain, with the file that reads it and its default. It is not the onboarding path — the essentials a new contributor has to look at live in [`.env.example`](../.env.example), and `pnpm bootstrap` generates every secret.

> **Required vs optional.** "Required" below means the process throws or refuses to boot without it — almost always in production only. Dev and test have a working fallback unless stated otherwise.

## How to use this file

- Setting up for the first time? Follow `.env.example`'s `REQUIRED` banner instead of this file.
- Want to override a default? Copy the line from here into your `.env`.
- Added a new env var to the code? Add it here (with the file that reads it and the default) and, if development cannot run without it, to `.env.example`'s `REQUIRED` banner — `scripts/check-env-example.mjs` keeps that banner in sync with `scripts/validate-env.ts`.
- Every variable below was checked against the code (`grep -rIF NAME apps packages services scripts e2e infra observability nginx deploy .github docker-compose*.yml`), and every key of the shared env schema (`packages/lib.validation/src/schemas/env.ts`) is listed. The page is not an exhaustive index of the repo, though: a variable that is not listed may still be read (for example by a test harness or a script), so run that grep before assuming an unlisted name is inert.

## Database (Postgres)

Beyond the essentials in `.env.example` (`POSTGRES_*`, `DB_HOST`, `DB_PORT`, `DB_USERNAME`, `DB_PASSWORD`, `DEV_DB_NAME`, `TEST_DB_NAME`, `PROD_DB_NAME`):

| Variable       | Read in                                                                               | Default         | Notes                                                                                                                                                                                                                                                                           |
| -------------- | ------------------------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL` | every `services/<name>/src/config.ts` via `requireSecret` (`packages/config-secrets`) | none — required | Compose builds it from `POSTGRES_*` (`x-service-env` anchor in `docker-compose.yml`), so only set it yourself for a bare-metal run. `DATABASE_URL_FILE` (path to a mounted secret) is accepted instead; setting both is refused. The gateway only gets it for `E2E_TOKEN_PEEK`. |
| `DB_POOL_MAX`  | `packages/db/src/client.ts`                                                           | `8`             | Per-service pool ceiling. Non-integer or `<= 0` is ignored. Budget maths in `docs/operations/connection-budget.md`.                                                                                                                                                             |
| `DB_LOGGING`   | `packages/lib.validation/src/schemas/env.ts`                                          | unset           | Only `pnpm validate:env` reads it (warns when `true` in production). No service consults it.                                                                                                                                                                                    |

`.env.example` ships `DB_HOST=database` / `REDIS_HOST=redis` — the Compose hostnames. For native `pnpm dev` set `DB_HOST=localhost`, `REDIS_HOST=localhost`, `REDIS_PORT=6379` (the port `pnpm dev:services` publishes Redis on — the `6380` remap in the table below is only for the `pnpm docker:dev` overlay), and `NATS_URL=nats://localhost:4222` (`pnpm dev:services` also publishes NATS on `localhost:4222`; every service otherwise defaults to the Compose hostname `nats://nats:4222` and fails to connect natively).

## Auth & secrets

The auto-generated block (`JWT_SECRET`, `JWT_REFRESH_SECRET`, `SESSION_SECRET`, `ENCRYPTION_KEY`, `UPLOAD_SIGNING_SECRET`, `PRINCIPAL_SIGNING_KEY`, `NATS_AUTH_TOKEN`, `REDIS_PASSWORD`, `GF_SECURITY_ADMIN_PASSWORD`) is in `.env.example` and filled in by `pnpm bootstrap` / `pnpm secrets:generate`.

- `ENCRYPTION_KEY` must be exactly 64 hex characters (32 bytes) for AES-256 — `pnpm secrets:generate` produces a valid one.
- `UPLOAD_SIGNING_SECRET` (ADS-542) is a dedicated HMAC key for short-lived `/uploads-signed/*` URLs — required in production (min 32 chars) by `packages/lib.validation/src/schemas/env.ts`.
- `PRINCIPAL_SIGNING_KEY` (ADS-800) is the shared HMAC key for the signed `x-principal-token` the gateway stamps on every downstream gRPC call. Optional in development/test only; every other environment refuses to boot without it (ADS-1050 / ADS-1237). Must be the same value for the gateway and every gRPC service.
- `NATS_AUTH_TOKEN` (ADS-1273) is the shared token the `nats` service requires via `--auth` and every service's NATS client presents to connect (`packages/service-bootstrap/src/nats-client.ts`; also accepted as `NATS_AUTH_TOKEN_FILE`). Required in every environment (min 32 characters); Compose refuses to start `nats`, or any service that talks to it, without it.
- `BCRYPT_ROUNDS` is read only by `pnpm validate:env` (`packages/lib.validation/src/schemas/env.ts`, warns below 12 in production). `services/auth` hard-codes 12 rounds in `src/grpc/password-hasher.ts`; the variable does not change it.
- `METRICS_BEARER_TOKEN` (ADS-1327) optionally gates `GET /metrics` behind `Authorization: Bearer <token>` — on the gateway (`services/gateway/src/middleware/authenticate.ts`) and, when the same variable is set on a service's own process, on every microservice booted through `@adopt-dont-shop/service-bootstrap`'s `createMicroserviceServer` (`packages/service-bootstrap/src/server.ts`). Not in the auto-generated block and not required — unset, `/metrics` stays fully public inside the docker network (the accepted-risk posture in `docs/security/internal-grpc-trust.md`).

## Redis

Beyond `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD` (in `.env.example`):

| Variable          | Read in                                                          | Default                                             | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------- | ---------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `REDIS_HOST_PORT` | `scripts/docker-dev.mjs`, `docker-compose.dev.yml`               | `6380`                                              | Host-side port the dev stack publishes Redis on. Change it if 6380 is taken; `pnpm docker:dev` detects a collision and suggests a free port.                                                                                                                                                                                                                                                                                                           |
| `REDIS_URL`       | `services/gateway/src/config.ts` (rate-limit store + WS adapter) | dev: `redis://:<pw>@redis:6379`; prod/staging: none | Shared store for cross-replica rate limiting (ADS-805) and the Redis-backed WS adapter. The gateway does NOT merge the domain services' `x-service-env` anchor — dev's `docker-compose.yml` sets `REDIS_URL` directly on the gateway's own block; prod/staging set `REDIS_URL_FILE: /run/secrets/redis_url` directly on the gateway's own block (ADS-1310). When unset the gateway uses an in-memory rate-limit store and the WS adapter never starts. |

## Frontend / gateway URLs & CORS

`.env.example` carries `VITE_API_BASE_URL`, `VITE_WS_BASE_URL`, `FRONTEND_URL`, `RESCUE_FRONTEND_URL`, `ADMIN_FRONTEND_URL`, `API_URL` and `CORS_ORIGIN` with working local defaults.

- `FRONTEND_URL` and `RESCUE_FRONTEND_URL` are required in production by `packages/lib.validation/src/schemas/env.ts` ("used to build email links"). `ADMIN_FRONTEND_URL` is optional (see [Email](#email-servicesnotificationssrcconfigts)).
- The gateway also reads `FRONTEND_URL` and `API_URL` (both optional) for the public widget feed (`GET /api/v1/public/rescues/:rescueId/widget-pets`): `FRONTEND_URL` is the origin of each card's `/pets/:id` link, `API_URL` the origin that serves `/uploads/...` pet images. `FRONTEND_URL` is also the origin of the widget script address in `GET`/`PATCH /api/v1/rescues/:rescueId/embed-settings` (`widgetScriptUrl`, null when unset), which the rescue app's embed snippet needs. Unset, the feed returns bare paths, which only work same-origin, so set both on any deploy that serves the widget.
- `CORS_ORIGIN` is read by `services/gateway/src/config.ts` (comma-separated list for `@fastify/cors`). It must include every SPA origin that calls the gateway directly.
- `WEBAUTHN_RP_ID` and `WEBAUTHN_ORIGINS` (`services/auth/src/config.ts`) configure passkeys: the domain they are bound to, and the comma-separated app origins that may use them. Required in production, where the prod and staging compose files supply them (`adoptdontshop.app`, and the `CORS_ORIGIN` list); unset in development they default to `localhost` and ports 3000-3002. Changing `WEBAUTHN_RP_ID` stops every existing passkey working.
- `TRUST_PROXY` (`services/gateway/src/config.ts`, ADS-1021, ADS-1365): `true`/`1` or `false`/`0`. Gates whether `X-Forwarded-For` is believed, for both the HTTP server (`req.ip`, which feeds the per-IP rate limiters) and the WebSocket handshake. When on, exactly one proxy hop is trusted; when off, the raw socket address is used. Unset defaults to on in `production`/`staging` (behind nginx) and off everywhere else. `docker-compose.prod.yml` and `docker-compose.staging.yml` set it to `true` explicitly.

`DEV_PROXY_TARGET` and `DEV_PROXY_ACCESS_TOKEN` (`vite.shared.config.ts`) point the Vite dev proxy at a deployed environment instead of the local gateway. `pnpm dev:web:staging` (`scripts/dev-web-staging.mjs`) sets both, along with empty `VITE_API_BASE_URL` / `VITE_WS_BASE_URL`; do not put them in `.env`. The token is a Cloudflare Access session token and must never get a `VITE_` prefix, which would ship it to the browser. `DEV_OPS_TARGET` and `DEV_OPS_TOKEN` (`getOpsProxy`, same file) do the same for `/ops/v1` in `apps/dev`: `pnpm dev:web:staging dev` sets them to staging-api and your `gh auth token`; unset, they default to the local ops service on `127.0.0.1:4100`.

Alternative nginx-proxied dev URLs (only when the stack runs with `--profile full`):

```env
# VITE_API_BASE_URL=http://api.localhost
# VITE_WS_BASE_URL=ws://api.localhost
```

### Frontend build-time variables (`VITE_*`)

Read at build time by all three apps unless noted.

| Variable                  | Read in                                    | Default | Notes                                                                                                                             |
| ------------------------- | ------------------------------------------ | ------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `VITE_STATSIG_CLIENT_KEY` | `apps/*/src/contexts/StatsigContext.tsx`   | unset   | Statsig client SDK key. Unset logs a warning and every feature gate returns false (ADS-453).                                      |
| `VITE_SENTRY_DSN`         | `apps/*/src/main.tsx`                      | unset   | Frontend error tracking. No-op when unset.                                                                                        |
| `VITE_ROUTER_BASENAME`    | `apps/*/src/main.tsx`                      | `/`     | `BrowserRouter` basename when an app is served under a sub-path.                                                                  |
| `VITE_ANON_SWIPE_LIMIT`   | `apps/client/src/utils/anonSwipeBudget.ts` | `7`     | Anonymous swipe budget before the client prompts to sign up (ADS-625).                                                            |
| `VITE_SUPPORT_EMAIL`      | `apps/rescue/src/utils/support-contact.ts` | unset   | Optional. The one mailbox the rescue app's Plan page links as "Contact us"; anything else is ignored. Unset: no address is shown. |

`ANON_SWIPE_LIMIT` (no `VITE_` prefix) is only checked to be numeric by `pnpm validate:env` (`packages/lib.validation/src/schemas/env.ts`); the client reads `VITE_ANON_SWIPE_LIMIT` above.

## Microservices (ports, schemas, gRPC URLs)

Compose supplies all of these; set them only for a bare-metal run. Each service reads its own family from `services/<name>/src/config.ts` (`parsePort` from `packages/config-secrets`): `<SVC>_PORT` (HTTP), `<SVC>_GRPC_PORT`, `<SVC>_HOST` (default `0.0.0.0`) and `<SVC>_SCHEMA` (the Postgres schema it owns).

| Service       | `<SVC>_PORT` | `<SVC>_GRPC_PORT` | `<SVC>_SCHEMA`  |
| ------------- | ------------ | ----------------- | --------------- |
| notifications | `5001`       | `6001`            | `notifications` |
| auth          | `5002`       | `6002`            | `auth`          |
| pets          | `5003`       | `6003`            | `pets`          |
| rescue        | `5004`       | `6004`            | `rescue`        |
| applications  | `5005`       | `6005`            | `applications`  |
| chat          | `5006`       | `6006`            | `chat`          |
| moderation    | `5007`       | `6007`            | `moderation`    |
| matching      | `5008`       | `6008`            | `matching`      |
| audit         | `5009`       | `6009`            | `audit`         |
| cms           | `5010`       | `6010`            | `cms`           |

The gateway reads `GATEWAY_PORT` (default `4000`) and `GATEWAY_HOST` (default `0.0.0.0`). `PORT` in `.env.example` is only validated by `pnpm validate:env`; no service listens on it.

| Variable         | Read in                                             | Default                                                | Notes                                                            |
| ---------------- | --------------------------------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------- |
| `NATS_URL`       | every `services/<name>/src/config.ts`               | `nats://nats:4222`                                     | JetStream bus for `withTransaction` publish-after-commit events. |
| `<SVC>_GRPC_URL` | `services/gateway/src/config.ts` (all ten services) | `service-<name>:<grpcPort>` (e.g. `service-pets:6003`) | Override only when a service runs on a different host/port.      |

Services that call other services read a subset of `*_GRPC_URL` too: `services/auth` (`APPLICATIONS_GRPC_URL`), `services/rescue` (`PETS_GRPC_URL`), `services/applications` (`PETS_GRPC_URL`, `RESCUE_GRPC_URL`, default `service-rescue:6004`; SignAgreement reads the rescue name for the signed PDF; `AUTH_GRPC_URL`, default `service-auth:6002`: reference request emails read the adopter's first name; `NOTIFICATIONS_GRPC_URL`, default `service-notifications:6001`, and `FRONTEND_URL`, required in production: SendReferenceRequest queues the referee's email through `SendEmail` and builds its link from the adopter app origin), `services/chat` (`APPLICATIONS_GRPC_URL`, `RESCUE_GRPC_URL`, `PETS_GRPC_URL`), `services/matching` (`PETS_GRPC_URL`, `RESCUE_GRPC_URL`), `services/moderation` (`AUTH_GRPC_URL`, defaults to `service-auth:6002`; `user_suspended` and `user_banned` actions call `AuthService.ApplyUserSanction` there as a service principal holding only `moderation.users.sanction`), `services/pets` (`RESCUE_GRPC_URL`, default `service-rescue:6004`; pet writes verify the rescue is verified and the caller is still staff). `services/notifications` reads `AUTH_GRPC_URL` / `PETS_GRPC_URL` / `RESCUE_GRPC_URL` / `APPLICATIONS_GRPC_URL` as optional — unset, the fan-outs that need them no-op (the weekly-digest job specifically needs the first three; see below).

## Gateway (`services/gateway/src/config.ts` unless noted)

| Variable                              | Default      | Notes                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GATEWAY_RATE_LIMIT_MAX`              | `100`        | Global per-IP requests per window. Base compose passes it through (`${GATEWAY_RATE_LIMIT_MAX:-100}`); `docker-compose.dev.yml` defaults it to `1000` for the persona seed, and the e2e CI stack raises it.                                                                                                                                                                                                                      |
| `GATEWAY_RATE_LIMIT_WINDOW`           | `1 minute`   | Window as ms or an `@lukeed/ms` string.                                                                                                                                                                                                                                                                                                                                                                                         |
| `GATEWAY_AUTH_RATE_LIMIT_MAX`         | unset        | `src/routes/auth.ts`. Raises the per-route login/register caps; `docker-compose.dev.yml` defaults it to `100` (the persona seed logs in many times) and the e2e stack sets it.                                                                                                                                                                                                                                                  |
| `GATEWAY_ENQUIRY_IP_RATE_LIMIT_MAX`   | `200`        | `src/routes/chat.ts`. Daily per-IP backstop on `POST /api/v1/chats/enquiries`. Invalid or non-positive values fall back to the default. `docker-compose.dev.yml` and the main gateway in `docker-compose.e2e.yml` set it to `10000`; the production-limits gateway (`service-gateway-limits`) leaves it at the default. The gateway refuses to boot if it differs from `200` under `NODE_ENV=production` or `staging`.          |
| `GATEWAY_ERASURE_IP_RATE_LIMIT_MAX`   | `5`          | `src/routes/gdpr.ts`. Hourly per-IP backstop on `POST /api/v1/users/me/erasure-request` (the per-user cap stays 5/hour). Invalid or non-positive values fall back to the default. Only the main gateway in `docker-compose.e2e.yml` sets it (`1000`), because the account-settings e2e specs erase throwaway accounts from one IP. The gateway refuses to boot if it differs from `5` under `NODE_ENV=production` or `staging`. |
| `GATEWAY_ENQUIRY_USER_RATE_LIMIT_MAX` | `20`         | `src/server.ts`. Daily per-user cap on the same endpoint (the real control). Same fallback, dev/e2e override (as above) and production/staging boot guard as the IP cap (default `20`).                                                                                                                                                                                                                                         |
| `GRPC_RETRY_COUNT`                    | `2`          | `src/grpc-clients/resilience.ts`. Max attempts = 1 + this.                                                                                                                                                                                                                                                                                                                                                                      |
| `GRPC_CIRCUIT_FAILURES`               | `5`          | `src/grpc-clients/resilience.ts`. Failures within the window that open the breaker.                                                                                                                                                                                                                                                                                                                                             |
| `GRPC_CIRCUIT_WINDOW_MS`              | `30000`      | `src/grpc-clients/resilience.ts`.                                                                                                                                                                                                                                                                                                                                                                                               |
| `GRPC_CIRCUIT_COOLDOWN_MS`            | `10000`      | `src/grpc-clients/resilience.ts`. Time before the breaker half-opens.                                                                                                                                                                                                                                                                                                                                                           |
| `E2E_TOKEN_PEEK`                      | unset        | ADS-871 test seam that exposes one-time reset/verify/invitation tokens to Playwright and to the persona seed (`scripts/seed.mjs`). Only the exact string `true` enables it; `docker-compose.dev.yml` defaults it to `true`; the gateway refuses to boot with it set in production.                                                                                                                                              |
| `GATEWAY_LEGAL_ENABLED`               | `true`       | Set `false` to disable the legal-docs routes.                                                                                                                                                                                                                                                                                                                                                                                   |
| `LEGAL_DOCS_DIR`                      | `docs/legal` | Directory the legal routes serve from. The relative default only resolves against the repo root, which none of the compose-driven processes run from — dev, prod and staging all set this explicitly to `/app/docs/legal` (ADS-1303; `Dockerfile.service` bakes `docs/legal` into the image at that path).                                                                                                                      |
| `GATEWAY_CONFIG_ENABLED`              | `true`       | Set `false` to disable the public config endpoint.                                                                                                                                                                                                                                                                                                                                                                              |

## Email (`services/notifications/src/config.ts`)

`.env.example` sets `EMAIL_PROVIDER=console` (prints to stdout) plus `EMAIL_FROM` / `DEFAULT_FROM_EMAIL`. Only `console`, `ethereal`, `mailpit` and `resend` are implemented; production refuses `console` and `mailpit`.

Verification and password-reset emails are sent by `services/notifications` (`src/nats/auth-emails.ts`) from the `auth.userRegistered` and `auth.passwordResetRequested` events, via the same `email_queue` and worker as every other email. The links are built from `FRONTEND_URL` (`/verify-email?token=` and `/reset-password?token=` on the client app): the notifications service defaults it to `http://localhost:3000` in development and refuses to boot in production without it. `docker-compose.yml` passes it through (default `http://localhost:3000`); `docker-compose.prod.yml` and `docker-compose.staging.yml` require it. Staff invitation emails (`rescue.staffInvited`, which carries the raw token like the reset event does) link to `${RESCUE_FRONTEND_URL}/accept-invitation?token=` on the rescue app; the notifications service defaults it to `http://localhost:3002` in development and refuses to boot in production without it, and the prod and staging compose files require it. The password-reset link goes to the app the user signs in to, from the event's `userType`: `rescue_staff` to `${RESCUE_FRONTEND_URL}/reset-password?token=`, `admin` / `moderator` / `super_admin` / `support_agent` to `${ADMIN_FRONTEND_URL}/reset-password?token=`, and anyone else (including events published before `userType` was added) to `FRONTEND_URL`. `ADMIN_FRONTEND_URL` defaults to `http://localhost:3001` in development; unlike the other two it is optional in production, where an unset or empty value falls back to `FRONTEND_URL` so existing deployments keep booting (admin reset links then open the client app, as before). `docker-compose.yml` passes it through (default `http://localhost:3001`); the prod and staging compose files pass it through empty when unset. In development with `EMAIL_PROVIDER=console` the email is printed in the `service-notifications` log (`pnpm docker:logs:services`); with `EMAIL_PROVIDER=ethereal` it appears in the Ethereal inbox.

`RESEND_API_KEY` also accepts the `RESEND_API_KEY_FILE` file-secret form via `@adopt-dont-shop/config-secrets` (ADS-1302). `docker-compose.prod.yml` sets `EMAIL_PROVIDER=resend`, `RESEND_API_KEY_FILE: /run/secrets/resend_api_key` (see `secrets/README.md`) and `DEFAULT_FROM_EMAIL` on `service-notifications` — without these the service crash-loops under `NODE_ENV=production`. `docker-compose.staging.yml` sets `EMAIL_PROVIDER=mailpit` instead, so staging sends no real email: each one is handed over SMTP to the stack's own `mailpit` container (`MAILPIT_SMTP_HOST`, required; `MAILPIT_SMTP_PORT`, default `1025`), which captures it and shows it in a web inbox. The notifications service accepts `mailpit` and `console` under `NODE_ENV=production` only when `DEPLOY_ENV=staging`. To follow a verification, reset or invitation link there (or in dev with `console`), run `pnpm ops demo latest-email <address>`, which returns the links from the latest email queued for that address; to see the rendered email on staging, open the Mailpit inbox ([runbook](./runbooks/ops-cli.md#read-an-email-on-staging)).

```env
# EMAIL_PROVIDER=resend            # the only provider permitted in production
# RESEND_API_KEY=CHANGE_THIS_RESEND_API_KEY
# DEFAULT_FROM_NAME="Adopt Don't Shop"
# DEFAULT_REPLY_TO_EMAIL=support@adoptdontshop.app

# EMAIL_PROVIDER=ethereal           # fake SMTP catcher — test/dev only (not refused in production; do not set it there)
```

| Variable                | Default | Notes                                                                                                                          |
| ----------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `EMAIL_WORKER_ENABLED`  | `true`  | Set `false` to stop the email queue worker (tests and the migrations-only smoke do this).                                      |
| `EMAIL_CHANNEL_ENABLED` | `true`  | Set `false` to stop the `notifications.created` subscriber that enqueues transactional emails. Needs `AUTH_GRPC_URL` to start. |
| `PUSH_WORKER_ENABLED`   | `true`  | Set `false` to stop the push NATS subscriber.                                                                                  |
| `WORKER_ENABLED`        | unset   | Only `pnpm validate:env` checks it (`true`/`false`); no service reads it — use the per-worker toggles above.                   |

## Push notifications (`services/notifications/src/config.ts`)

`PUSH_PROVIDER=console` (default) logs pushes to stdout; production refuses it. `PUSH_PROVIDER=none` switches push off: the push worker does not start and nothing is sent. It is allowed in production. The only wired sending provider is Firebase Cloud Messaging (`services/notifications/src/push/providers/fcm.ts`, ADS-1238). With `PUSH_PROVIDER=fcm` both vars below are required — boot fails if either is missing:

`FCM_SERVICE_ACCOUNT_JSON` also accepts the `FCM_SERVICE_ACCOUNT_JSON_FILE` file-secret form via `@adopt-dont-shop/config-secrets` (ADS-1302). `docker-compose.prod.yml` / `docker-compose.staging.yml` take `PUSH_PROVIDER` from the host `.env` and default it to `none`, since no app registers device tokens yet. To turn push on, set `PUSH_PROVIDER=fcm`, `FCM_PROJECT_ID` and `FCM_SERVICE_ACCOUNT_JSON` in the host `.env`; `deploy.yml` then requires both FCM values and writes the JSON to `secrets/fcm_service_account_json` (see `secrets/README.md`).

```env
# PUSH_PROVIDER=fcm
# Raw GCP service-account JSON as downloaded from the Firebase console.
# FCM_SERVICE_ACCOUNT_JSON={"type":"service_account","project_id":"...",...}
# FCM_PROJECT_ID=your-firebase-project-id
```

`SMS_PROVIDER` (`console` or `twilio`) is only validated by `pnpm validate:env` (`packages/lib.validation/src/schemas/env.ts`); no SMS channel is implemented, so no service reads it (see [`GDPR-ROPA.md`](./GDPR-ROPA.md)).

## Retention purge jobs (ADS-1320)

Two scheduled, cross-instance-claimed purge jobs (job bodies in each service's `src/jobs/`, driven
by the shared `@adopt-dont-shop/scheduler` package — notifications since ADS-1325, applications
since ADS-1330) close gaps between what migrations documented
and what actually ran. Both jobs delete in bounded batches
inside `withTransaction` and publish one `<domain>.actionTaken` summary event per run.

| Variable                              | Default    | Notes                                                                                                                                                                   |
| ------------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APPLICATION_DRAFT_PURGE_INTERVAL_MS` | `86400000` | `services/applications/src/config.ts`. How often the job runs (24h). Purges `application_drafts` rows past `expires_at`.                                                |
| `APPLICATION_DRAFT_PURGE_BATCH_SIZE`  | `500`      | `services/applications/src/config.ts`. Max rows deleted per transaction.                                                                                                |
| `EMAIL_QUEUE_RETENTION_DAYS`          | `365`      | Read directly from `process.env` by `services/notifications/src/jobs/email-queue-retention.ts` (not `config.ts`). Age of a _sent_ `email_queue` row before it's purged. |
| `EMAIL_QUEUE_PURGE_INTERVAL_MS`       | `86400000` | Same module. How often the job runs (24h).                                                                                                                              |
| `EMAIL_QUEUE_PURGE_BATCH_SIZE`        | `500`      | Same module. Max rows deleted per transaction.                                                                                                                          |

## Application staff inactivity nudge (ADS-1463)

A scheduled, cross-instance-claimed job in `services/applications/src/jobs/application-staff-nudge.ts`
finds open applications with no action for the configured number of days, stamps them so they are
only nudged once, and publishes one `applications.staffNudgeDue` event per application, which
`services/notifications` fans out to the rescue's staff.

| Variable                                  | Default   | Notes                                                                                       |
| ----------------------------------------- | --------- | ------------------------------------------------------------------------------------------- |
| `APPLICATION_STAFF_NUDGE_INTERVAL_MS`     | `3600000` | `services/applications/src/config.ts`. How often the job checks for newly-stale rows (1h).  |
| `APPLICATION_STAFF_NUDGE_INACTIVITY_DAYS` | `3`       | `services/applications/src/config.ts`. Days with no action before an application is nudged. |
| `APPLICATION_STAFF_NUDGE_BATCH_SIZE`      | `200`     | `services/applications/src/config.ts`. Max rows nudged per transaction.                     |

## Application waitlist invites (#1918, `services/applications/src/config.ts`)

A scheduled, cross-instance-claimed job in `services/applications/src/jobs/application-waitlist-invites.ts` marks waitlist invites that nobody took within 48 hours as `expired`, then invites the next waiting adopter on every capped pet that has a free slot (this also catches a slot the reject / withdraw / approve handlers missed). Each invite publishes `applications.waitlistInvited`, which `services/notifications` turns into the in-app and email notification. The 48-hour hold is fixed, not configurable.

| Variable                                  | Default  | Notes                                                                                          |
| ----------------------------------------- | -------- | ---------------------------------------------------------------------------------------------- |
| `APPLICATION_WAITLIST_INVITE_INTERVAL_MS` | `300000` | `services/applications/src/config.ts`. How often the job expires invites and fills slots (5m). |

## Post-adoption check-in dispatch (#1907, `services/applications/src/config.ts`)

A scheduled, cross-instance-claimed job in `services/applications/src/jobs/adoption-check-in-dispatch.ts` finds post-adoption check-ins whose due date has passed (rows created by MarkAdopted for rescues with check-ins on), stamps `sent_at` so each is sent only once, and publishes one `applications.checkInDue` event per check-in. `services/notifications` turns it into the adopter's in-app `follow_up` notification and, when their preferences allow, the check-in email; it sends nothing to an erased or inactive account. When each check-in falls due is the rescue's setting, not an env knob.

| Variable                                 | Default   | Notes                                                                                          |
| ---------------------------------------- | --------- | ---------------------------------------------------------------------------------------------- |
| `ADOPTION_CHECK_IN_DISPATCH_INTERVAL_MS` | `3600000` | `services/applications/src/config.ts`. How often the job looks for due, unsent check-ins (1h). |
| `ADOPTION_CHECK_IN_DISPATCH_BATCH_SIZE`  | `200`     | `services/applications/src/config.ts`. Max check-ins sent per transaction.                     |

## Weekly digest email (ADS-1270, `services/notifications/src/config.ts`)

A scheduled, cross-instance-claimed job (`services/notifications/src/jobs/weekly-digest.ts`, registered on the shared `@adopt-dont-shop/scheduler` in `index.ts`) emails each consented user a summary of their still-available favourited pets and in-progress applications. Cadence and consent are product decisions, not env knobs — only the on/off switch is configurable:

| Variable                | Default | Notes                                                                                                                                                                                                                                                                                                         |
| ----------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WEEKLY_DIGEST_ENABLED` | `false` | Opt-in (unlike the `*_ENABLED` toggles above, which default to `true`) — a scheduled email send must be deliberately turned on. Requires `AUTH_GRPC_URL`, `PETS_GRPC_URL` and `APPLICATIONS_GRPC_URL` all set, or boot logs a warning and the job never starts. Fires Monday 09:00 UTC, weekly, once enabled. |

Recipients: the `auth` active-user cohort (`AuthService.ListUserIdsByCohort`), intersected with `services/notifications`' own `email_preferences` consent (not globally unsubscribed, not blacklisted, `digest_frequency = 'weekly'`). A user with no content (no available favourites, no in-progress applications) is never sent an empty digest.

## File storage (`services/gateway/src/config.ts`)

`.env.example` sets `STORAGE_PROVIDER=local` and `UPLOAD_DIR=./uploads`.

| Variable             | Default    | Notes                                                                                      |
| -------------------- | ---------- | ------------------------------------------------------------------------------------------ |
| `MAX_FILE_SIZE`      | `10485760` | Multipart body limit in bytes (10 MiB).                                                    |
| `PUBLIC_UPLOAD_PATH` | `/uploads` | Path prefix uploads are served under.                                                      |
| `STORAGE_PROVIDER`   | `local`    | `s3` switches to `S3StorageProvider` in `packages/storage` and requires the S3 vars below. |

```env
# AWS S3 (when STORAGE_PROVIDER=s3).
# Recommended bucket posture: Block Public Access on; Object Ownership =
# bucket owner enforced; default encryption SSE-S3 or SSE-KMS; IAM key scoped
# to s3:PutObject/GetObject/DeleteObject/HeadObject on this bucket only.
# S3_BUCKET_NAME=your-bucket-name
# S3_REGION=us-east-1
# AWS_ACCESS_KEY_ID=CHANGE_THIS_AWS_ACCESS_KEY
# AWS_SECRET_ACCESS_KEY=CHANGE_THIS_AWS_SECRET_KEY

# CloudFront distribution in front of the bucket (optional). Pair with
# Origin Access Control so only the distribution can reach the bucket.
# CLOUDFRONT_DOMAIN=d123abc.cloudfront.net
```

## Upload AV scanning (ClamAV)

The gateway scans every upload through clamd before writing it to storage (`packages/lib.av-scan` plus the `clamav` Compose service, ADS-1241). `.env.example` ships working defaults:

```env
CLAMAV_HOST=clamav
CLAMAV_PORT=3310
# CLAMAV_FAIL_OPEN lets an upload through when clamd is unreachable. Read
# outside production only — production always fails closed (503).
CLAMAV_FAIL_OPEN=false
```

## Billing (placeholder, #2354; `packages/config-secrets` `loadBillingConfig`, read by `services/rescue`)

Off by default. The stub phase makes no Stripe network calls.

| Variable                | Default | Notes                                                                                                                                                                                                          |
| ----------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BILLING_ENABLED`       | `false` | `true` or `false`; any other value fails boot. The backend half of the double gate (off, the Stripe webhook and the stub checkout routes 404); the frontend half is the Statsig gate `rescue_billing_enabled`. |
| `STRIPE_WEBHOOK_SECRET` | unset   | Required when `BILLING_ENABLED=true` (min 16 bytes). Signs and verifies billing webhooks. Also accepted as `STRIPE_WEBHOOK_SECRET_FILE`. Never logged.                                                         |
| `STRIPE_SECRET_KEY`     | unset   | Not used in the stub phase. If set, a live key (`sk_live_` or `rk_live_`) refuses boot in every environment. Also accepted as `STRIPE_SECRET_KEY_FILE`. Never logged.                                          |

The gateway reads the same three variables. With `BILLING_ENABLED=true` it serves `POST /api/v1/webhooks/stripe` (public and CSRF-exempt for that path only; the signature on the raw body is the credential, using Stripe's `t=...,v1=...` HMAC-SHA256 scheme with a five-minute tolerance). Off, the path 404s.

| Variable              | Default | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BILLING_DEV_WEBHOOK` | unset   | Gateway only. `true` also mounts `POST /api/v1/dev/billing/fake-webhook`, which fires a signed fake subscription event at the webhook route for local and CI runs. It signs with the real webhook secret on a public route, so the gateway refuses to boot with it on unless `NODE_ENV` is exactly `development` or `test` (`prod`, `Production`, `preprod` and an unset `NODE_ENV` all fail). It also needs `BILLING_ENABLED=true`. Only the dev compose file passes it through. |

## Feature flags (Statsig)

- `VITE_STATSIG_CLIENT_KEY` — see the `VITE_*` table above.
- `STATSIG_SERVER_SECRET_KEY` — `pnpm validate:env` requires it in production (`packages/lib.validation/src/schemas/env.ts`). No service reads it today.

## Error tracking (Sentry / GlitchTip)

Backend error tracking uses the Sentry SDK (`packages/observability/src/sentry.ts`, ADS-1041). It is a no-op unless `SENTRY_DSN` is set **and** `NODE_ENV` is `production` or `staging`. In prod/staging the DSN points at the self-hosted GlitchTip overlay (`docker-compose.glitchtip.yml`); operator steps are in `docs/runbooks/observability-enable.md`.

Frontend errors reach the same GlitchTip through the gateway: the apps send their envelopes to `POST /api/v1/monitoring/errors` (`services/gateway/src/routes/monitoring-tunnel.ts`), which forwards them to the project in `SENTRY_TUNNEL_DSN` (`http://<publicKey>@glitchtip-web:8080/<projectId>`). Optional: unset leaves the route off; a value that is not a DSN fails gateway boot. `VITE_SENTRY_DSN` must name the same key and project (see `docs/runbooks/observability-enable.md` §6a).

Frontend source maps are uploaded at image build time, not read at runtime: `Dockerfile.app` runs `scripts/upload-sourcemaps.sh` with the GitHub variables `SENTRY_URL` (GlitchTip's Cloudflare Access hostname, `https://ads-glitchtip.adoptdontshop.app/`), `SENTRY_ORG`, `SENTRY_PROJECT_{CLIENT,ADMIN,RESCUE}` as build args and the GitHub secrets `SENTRY_AUTH_TOKEN`, `SENTRY_ACCESS_CLIENT_ID`, `SENTRY_ACCESS_CLIENT_SECRET` as BuildKit secrets. All optional: anything missing skips the upload with a warning. Operator steps: `docs/runbooks/observability-enable.md` §6b.

```env
# SENTRY_DSN=http://<publicKey>@glitchtip-web:8080/<projectId>
# SENTRY_RELEASE is not a host .env key: docker-compose.staging.yml / prod.yml set it from DEPLOY_SHA
# on every service and app container, so error reports carry the deployed commit SHA.

# --- Self-hosted GlitchTip (host .env, docker-compose.glitchtip.yml) ----------
# GLITCHTIP_ENABLED=true     # deploy.yml adds the overlay when this is true
# GLITCHTIP_SECRET_KEY=<random 50+ chars>   # required when enabled (Compose refuses to start without it)
# GLITCHTIP_DB_PASSWORD=<random>            # required when enabled
# GLITCHTIP_REDIS_PASSWORD=<random>         # required when enabled — glitchtip-redis --requirepass
# GLITCHTIP_DOMAIN=https://errors.example.com   # default http://localhost:8000
# GLITCHTIP_EMAIL_URL=smtp://user:pass@smtp.example.com:587   # default consolemail://
# GLITCHTIP_FROM_EMAIL=alerts@adoptdontshop.app
```

## Logging, tracing and metrics

The self-hosted stack (Prometheus + Loki + Tempo + Grafana + Alertmanager) is an opt-in overlay in prod/staging (`docker-compose.observability.yml`). Locally it starts under `pnpm docker:dev --profile full` (or `--profile observability`). Full operator steps: `docs/runbooks/observability-enable.md`.

| Variable                                         | Read in                                            | Default                                  | Notes                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------ | -------------------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LOG_LEVEL`                                      | `packages/observability/src/logger.ts`             | `debug` in development, `info` elsewhere | One of `error`, `warn`, `info`, `debug` (`http` maps to `info`, `silly` to `debug`).                                                                                                                                                                                                                                         |
| `LOKI_URL`                                       | `packages/observability/src/logger.ts`             | unset                                    | Pushes every log event to Loki (`/loki/api/v1/push`) when set, e.g. `http://loki:3100`.                                                                                                                                                                                                                                      |
| `DEPLOY_ENV`                                     | `packages/observability/src/deploy-environment.ts` | unset (falls back to `NODE_ENV`)         | `staging` or `production`. Sets the Loki `env` label and the Sentry/GlitchTip `environment`, because `NODE_ENV` is `production` on both. Set per stack in `docker-compose.staging.yml` / `docker-compose.prod.yml`, not the host `.env`; any other value is ignored. Sampling and Sentry enablement still follow `NODE_ENV`. |
| `OTEL_EXPORTER_OTLP_ENDPOINT`                    | `packages/observability/src/opentelemetry.ts`      | unset                                    | The OpenTelemetry SDK does not start without it. In prod/staging point it at Tempo (`http://tempo:4318`).                                                                                                                                                                                                                    |
| `OTEL_SERVICE_NAME`                              | `packages/observability/src/opentelemetry.ts`      | the service's own name                   | Overrides the `service.name` resource attribute.                                                                                                                                                                                                                                                                             |
| `OTEL_TRACES_SAMPLER`, `OTEL_TRACES_SAMPLER_ARG` | the OpenTelemetry `NodeSDK` itself (not repo code) | SDK defaults                             | Standard OTel env vars, e.g. `parentbased_traceidratio` / `0.1`. See `packages/observability/README.md`.                                                                                                                                                                                                                     |
| `OBSERVABILITY_ENABLED`                          | `.github/workflows/deploy.yml` (host `.env`)       | unset                                    | `true` makes the deploy add `docker-compose.observability.yml` to the stack.                                                                                                                                                                                                                                                 |

## Grafana

`GF_SECURITY_ADMIN_PASSWORD` is in `.env.example`'s auto-generated block — Compose refuses to start Grafana without it (ADS-968).

```env
# Anonymous Viewer access is OFF by default. Set true for read-only
# anonymous dashboards on the dev stack — see observability/grafana/README.md.
# GRAFANA_ANONYMOUS_ENABLED=true

# prod/staging (docker-compose.observability.yml): public URL when Grafana
# sits behind a reverse proxy. Default http://localhost:3030.
# GF_SERVER_ROOT_URL=https://grafana.example.com
```

## Audit service (`services/audit/src/index.ts`)

| Variable                | Default            | Notes                                                                                       |
| ----------------------- | ------------------ | ------------------------------------------------------------------------------------------- |
| `GDPR_SAGA_DEADLINE_MS` | `1800000` (30 min) | GDPR erasure sagas in flight longer than this are marked timed out by the sweep.            |
| `GDPR_SAGA_MAX_RETRIES` | `3`                | Retries before a timed-out saga is abandoned. See `docs/runbooks/gdpr-erasure-incident.md`. |

## Developer ops CLI (`services/ops`, ADR 0016)

Read by `service-ops`, the server half of `pnpm ops`. Dev needs none of it: `docker-compose.yml` sets `OPS_ENV=dev` and `OPS_AUTH_MODE=local` and publishes `127.0.0.1:4100`. Staging and production read the non-secret values from the host `/opt/ads/<env>/.env`. Setup: [`docs/runbooks/ops-cli.md`](runbooks/ops-cli.md).

| Variable                 | Default                 | Notes                                                                                                                                                                                                                                        |
| ------------------------ | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `OPS_ENV`                | set by compose          | `dev`, `staging` or `prod`. Fixed per compose file; the CLI refuses to send a request for another environment.                                                                                                                               |
| `OPS_AUTH_MODE`          | `local` dev, `github`   | `github` = device-flow login plus team membership. `local` has no login and is refused outside `NODE_ENV=development`.                                                                                                                       |
| `OPS_HTTP_PORT`          | `4100`                  | Port inside the container. Compose publishes it on the host loopback only: `127.0.0.1:4100` (dev), `:4101` (staging), `:4102` (prod).                                                                                                        |
| `OPS_GITHUB_CLIENT_ID`   | none                    | Client ID of the GitHub OAuth app (device flow enabled). Not a secret. Host `.env`; required in `github` mode (the service refuses to boot without it, and `deploy.yml` fails early if it is missing).                                       |
| `OPS_GITHUB_ORG`         | none                    | GitHub organisation that owns the team. Host `.env`.                                                                                                                                                                                         |
| `OPS_GITHUB_TEAM`        | none                    | Team slug whose members may use this environment: `adoptdontshop`, the ADS product team, on both hosts. Host `.env`.                                                                                                                         |
| `OPS_SESSION_TTL_HOURS`  | `8`                     | Lifetime of an operator session.                                                                                                                                                                                                             |
| `OPS_ACCESS_AUD`         | none (optional)         | Staging only. Application Audience (AUD) tag of the `ads-staging` Cloudflare Access application. Not a secret; host `.env`. Set, it turns on Access sign-in for `/ops/v1`, used by the hosted simulator (ADR 0017). Refused outside staging. |
| `OPS_ACCESS_TEAM_DOMAIN` | set by compose          | Staging only. `ideasquared.cloudflareaccess.com`; `docker-compose.staging.yml` sets it whenever `OPS_ACCESS_AUD` is set. The service needs both or neither.                                                                                  |
| `ALERT_URL`              | none (optional)         | ideasquared-bot's `/alert` endpoint for break-glass unlock alerts. Not a secret; set in the compose files. Unset disables unlocks in staging/prod (fail closed).                                                                             |
| `ALERT_SECRET`           | none (optional)         | HMAC key shared with ideasquared-bot that signs each alert. Also accepts `ALERT_SECRET_FILE`; compose mounts the `alert_secret` secret there. Unset or empty disables unlocks in staging/prod (fail closed). Deploy secret `ALERT_SECRET`.   |
| `PRINCIPAL_SIGNING_KEY`  | shared                  | Same secret as every service (`principal_signing_key`). service-ops uses it to mint a least-privilege principal per call. It never leaves the server.                                                                                        |
| `<SVC>_GRPC_URL`         | `service-<name>:<port>` | Same names and defaults as the gateway (see Microservices above).                                                                                                                                                                            |

## Dev-only file watching

```env
# Docker file watching on Windows/macOS. `pnpm bootstrap` writes these
# per-host (ADS-766) — Linux uses native inotify and leaves them unset.
# CHOKIDAR_USEPOLLING=true
# CHOKIDAR_INTERVAL=1000
# CHOKIDAR_AWAITWRITEFINISH=2000
```

## Seed data (dev/test only)

How to seed and log in: `docs/operations/dev-seed-data.md`.

| Variable             | Read in                                                       | Default                 | Notes                                                                                                                                                                                        |
| -------------------- | ------------------------------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SEED_PASSWORD`      | `services/auth/src/db/seed-data.ts`, `scripts/seed.mjs`       | `DevPassword123!`       | Password for every fixed persona (`pnpm db:seed`). Also in `.env.example`.                                                                                                                   |
| `SPAM_PASSWORD`      | `services/auth/src/db/spam.ts`                                | `DevPassword123!`       | Password for every synthetic user (`pnpm db:spam`).                                                                                                                                          |
| `SPAM_*`             | `services/*/src/db/spam.ts` (forwarded by `scripts/spam.mjs`) | per service             | Volume knobs: `SPAM_ADOPTERS`, `SPAM_STAFF`, `SPAM_RESCUES`, `SPAM_PETS`, `SPAM_RATINGS`, `SPAM_APPLICATIONS` (400), `SPAM_CHATS` (150), `SPAM_MESSAGES` (2000), `SPAM_NOTIFICATIONS` (800). |
| `FAKER_SEED`         | `packages/seed-faker/src/faker-rng.ts`                        | `42`                    | Fixed seed so generated text is deterministic.                                                                                                                                               |
| `ALLOW_SPAM`         | `packages/seed-faker/src/env-guard.ts`                        | unset                   | Must be exactly `true` (and `NODE_ENV` development/test) before any spam seeder runs. `scripts/spam.mjs` sets it.                                                                            |
| `SEED_ONLY_IF_EMPTY` | `packages/seed-faker/src/should-seed.ts`                      | unset                   | `docker-compose.dev.yml` sets it on boot so a restart never re-spams a populated DB.                                                                                                         |
| `SEED_DOCKER`        | `scripts/seed.mjs`, `scripts/spam.mjs`                        | `docker`                | Docker binary the host-side orchestrators shell out to.                                                                                                                                      |
| `SEED_API_URL`       | `scripts/seed.mjs`                                            | `http://localhost:4000` | Gateway the persona generator calls; the `seed-personas` container sets `http://service-gateway:4000`.                                                                                       |

## Backups (`.github/workflows/backup.yml`, `backup-restore-drill.yml`)

| Variable                                      | Where                                          | Notes                                                                                                                                           |
| --------------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `BACKUP_BUCKET`                               | GitHub repo variable → `scripts/snapshot-*.sh` | S3 bucket for nightly Postgres + uploads snapshots (no `s3://` prefix). Required by both scripts.                                               |
| `AWS_REGION`                                  | GitHub repo variable → `scripts/snapshot-*.sh` | Region of that bucket.                                                                                                                          |
| `BACKUP_ENDPOINT_URL`                         | GitHub repo variable → `scripts/snapshot-*.sh` | Optional. S3-compatible endpoint for non-AWS storage, e.g. Cloudflare R2 (`https://<account id>.r2.cloudflarestorage.com`). Unset means AWS S3. |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | GitHub repo secrets (restore drill only)       | The production host uses its own credentials; the GitHub-hosted drill runner needs read-only keys.                                              |

Runbooks: [`db-backup-runbook.md`](./db-backup-runbook.md), [`operations/restore-drills.md`](./operations/restore-drills.md), [`operations/snapshot-policy.md`](./operations/snapshot-policy.md).

## Deploy (host `/opt/ads/<env>/.env`)

| Variable                                                    | Set by                                       | Notes                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DEPLOY_SHA`                                                | `deploy.yml` / `rollback.yml`                | Git SHA whose GHCR images `docker-compose.prod.yml` / `docker-compose.staging.yml` pull. Both files refuse to start without it.                                                                                                                              |
| `SERVICE_<NAME>_TAG`, `APP_<NAME>_TAG`                      | `deploy.yml` `tag_overrides` input (ADS-824) | Per-image override of `DEPLOY_SHA` (full 40-char SHA). Cleared by the next deploy/rollback.                                                                                                                                                                  |
| `OPS_GITHUB_CLIENT_ID`, `OPS_GITHUB_ORG`, `OPS_GITHUB_TEAM` | you, in the host `.env`                      | Non-secret settings for `service-ops` (ADR 0016); see the Developer ops CLI section above. Required before the first deploy that includes `service-ops`: the service refuses to boot without them and `deploy.yml` fails before `up -d` if they are missing. |
| `PROD_HOSTNAME`                                             | you, in your shell                           | Operator convenience used by the runbooks' `curl` commands (`https://${PROD_HOSTNAME}/health/simple`). Not read by any code; `nginx/nginx.prod.conf` has a `__PROD_HOSTNAME__` placeholder replaced at deploy time.                                          |

## Production checklist

- All generated secrets rotated from the dev values (`pnpm secrets:generate`), including `PRINCIPAL_SIGNING_KEY` and `UPLOAD_SIGNING_SECRET`
- `NODE_ENV=production`
- `CORS_ORIGIN` and the three `*_FRONTEND_URL` values point at HTTPS origins
- `EMAIL_PROVIDER=resend` with `RESEND_API_KEY` (production refuses `console`)
- `PUSH_PROVIDER=none`, or `fcm` with both FCM vars (production refuses `console`)
- `STORAGE_PROVIDER=s3` with the S3 vars if uploads must survive the host
- `E2E_TOKEN_PEEK` unset
- `pnpm validate:env --env-file=<prod .env> --staging-env=<staging .env>` passes (fails on secrets shared with staging, ADS-659)
