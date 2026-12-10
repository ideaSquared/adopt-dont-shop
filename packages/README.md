# Packages

All shared workspace packages, scoped under `@adopt-dont-shop/`. Three groups:

- **Frontend-shared libraries** (`lib.*`) — consumed by the React apps
  (`app.client`, `app.admin`, `app.rescue`). Most are HTTP service clients +
  React Query hooks + types.
- **Service-only shared packages** — backend substrate consumed by the gateway
  and the gRPC services.
- **ESLint configs** — shared lint presets.

Each package has its own `README.md` with the canonical, code-verified detail;
this is just the map. The `lib.*` references are also indexed from
[`docs/libraries/README.md`](../docs/libraries/README.md).

## Frontend-shared libraries (`lib.*`)

| Package                                                | Purpose                                                                                           |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| [lib.account](./lib.account/README.md)                 | Shared personal account settings — notifications, two-factor, theme.                              |
| [lib.analytics](./lib.analytics/README.md)             | Saved-report data layer — templates, execution, schedules, sharing.                               |
| [lib.api](./lib.api/README.md)                         | HTTP transport: typed `ApiService`, interceptors, auth-token injection, CSRF, PostGIS transforms. |
| [lib.applications](./lib.applications/README.md)       | Adoption-application lifecycle client — submit, update, transition, documents.                    |
| [lib.audit-logs](./lib.audit-logs/README.md)           | Audit-log data access — filtering, pagination, date ranges.                                       |
| [lib.auth](./lib.auth/README.md)                       | Auth flows (login, registration, sessions, 2FA), `AuthProvider` / `useAuth`.                      |
| [lib.chat](./lib.chat/README.md)                       | Real-time chat / messaging on Socket.IO.                                                          |
| [lib.components](./lib.components/README.md)           | Shared React component library / design system (vanilla-extract).                                 |
| [lib.dev-tools](./lib.dev-tools/README.md)             | Dev-only utilities — seeded-user login, Ethereal mail preview, env guards (tree-shaken in prod).  |
| [lib.discovery](./lib.discovery/README.md)             | Swipe-based pet-discovery — queue, swipes, sessions.                                              |
| [lib.embed-widget](./lib.embed-widget/README.md)       | Framework-free `<ads-pets>` embed script for rescue websites (`/embed/v1/widget.js`).             |
| [lib.feature-flags](./lib.feature-flags/README.md)     | Statsig hooks + typed gate constants for flags / A-B tests.                                       |
| [lib.invitations](./lib.invitations/README.md)         | Staff / volunteer invitation client — send, list, cancel, accept.                                 |
| [lib.legal](./lib.legal/README.md)                     | Re-acceptance modal, cookie banner, consent service (TOS / privacy / cookies).                    |
| [lib.matching](./lib.matching/README.md)               | Types-only package for pet-adopter matching shapes (zero runtime).                                |
| [lib.moderation](./lib.moderation/README.md)           | Content moderation / user reporting client.                                                       |
| [lib.notifications](./lib.notifications/README.md)     | Multi-channel notification client — email / push / in-app / SMS.                                  |
| [lib.observability](./lib.observability/README.md)     | Frontend observability — Sentry init, Web Vitals, analytics-consent gate.                         |
| [lib.permissions](./lib.permissions/README.md)         | Frontend RBAC + field-level permission services.                                                  |
| [lib.pets](./lib.pets/README.md)                       | Pet data — search, favourites, rescue-side CRUD + media.                                          |
| [lib.rescue](./lib.rescue/README.md)                   | Rescue-org client — profiles, listings, policies, search.                                         |
| [lib.search](./lib.search/README.md)                   | Cross-domain search client — pets, messages, facets, suggestions.                                 |
| [lib.support-tickets](./lib.support-tickets/README.md) | Support-ticket schemas, client, React Query hooks.                                                |
| [lib.types](./lib.types/README.md)                     | Shared types, permission constants, default configs (zero-dep; backend + frontend safe).          |
| [lib.utils](./lib.utils/README.md)                     | Shared utility functions / helpers.                                                               |
| [lib.validation](./lib.validation/README.md)           | Canonical Zod schemas (User, Pet, Rescue, Application) — one source of truth.                     |

## Service-only shared packages

| Package                                            | Purpose                                                                                                                                                                                                                                      |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [proto](./proto/README.md)                         | Protobuf schemas + generated TypeScript for gRPC and NATS contracts (hermetic codegen, committed output).                                                                                                                                    |
| [events](./events/README.md)                       | NATS publish-after-commit, durable idempotent subscribers, the `DOMAIN_EVENTS` JetStream topology + DLQ, and GDPR saga helpers.                                                                                                              |
| [authz](./authz/README.md)                         | Backend authorization — `hasPermission` / `requirePermission` / scope checks over the permission-string model.                                                                                                                               |
| [db](./db/README.md)                               | Postgres client + node-pg-migrate runner with PostGIS support.                                                                                                                                                                               |
| [observability](./observability/README.md)         | Backend observability bootstrap — OpenTelemetry (OTLP/HTTP), Sentry, the `@ideasquared/log` structured logger (+ optional Loki), shared Prometheus `/metrics` registry.                                                                      |
| [storage](./storage/README.md)                     | File-storage abstraction (local FS + S3 providers) behind one `StorageProvider` contract.                                                                                                                                                    |
| [config-secrets](./config-secrets/README.md)       | Boot-time secret loader — reads Docker-mounted secrets or env vars.                                                                                                                                                                          |
| [service-bootstrap](./service-bootstrap/README.md) | Shared service boot — Fastify health server, gRPC bind / shutdown, adapters, principal extractor, `HandlerError`.                                                                                                                            |
| [scheduler](./scheduler/README.md)                 | Tick-based periodic-job scheduler with an optional cross-instance claim, so a multi-replica service runs each job exactly once per interval.                                                                                                 |
| [lib.av-scan](./lib.av-scan/README.md)             | ClamAV malware scanning for upload chokepoints — `scanBytes()` sits in front of `storage`. Carries the `lib.*` name (scaffolded via `pnpm new-lib` per ADS-1241) but is service-only: consumed only by `service.gateway`, never by the apps. |
| [seed-faker](./seed-faker/README.md)               | Dev-only bulk-seeding toolkit — env guard, seeded UK-locale Faker, batched bulk-insert helper. Backs each service's `db:spam` script; never imported by runtime code.                                                                        |
| [ops-contract](./ops-contract/README.md)           | Zod schemas for the HTTP API between the `ads-ops` CLI and `service.ops` — the single source of truth both sides parse with.                                                                                                                 |
| [ops-cli](./ops-cli/README.md)                     | The `ads-ops` developer CLI (`pnpm ops`): thin client for `service.ops`. Never holds the principal-signing key.                                                                                                                              |
| [test-utils](./test-utils/README.md)               | Dev-only test helpers for the gRPC services — stub gRPC server harness, principal/metadata builders, NATS/JetStream test doubles. A `devDependency` only.                                                                                    |

## ESLint configs

| Package                                                | Purpose                                     |
| ------------------------------------------------------ | ------------------------------------------- |
| [eslint-config-base](./eslint-config-base/README.md)   | Base ESLint config for TypeScript packages. |
| [eslint-config-node](./eslint-config-node/README.md)   | ESLint config for Node.js backend services. |
| [eslint-config-react](./eslint-config-react/README.md) | ESLint config for React apps.               |
