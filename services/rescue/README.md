# service.rescue

## Purpose

Owns rescue organisations and their operational infrastructure: rescue CRUD, a
verification state machine (`pending` → `verified` / `rejected` / `suspended` /
`inactive`, admin-gated), staff invitations (one-time-readable token) + staff
membership, custom application questions, and foster placements. Owns the `rescue.*` schema. Classical (mostly CRUD with a few status
transitions).

## Location in the architecture

See [`docs/infrastructure/MICROSERVICES-STANDARDS.md`](../../docs/infrastructure/MICROSERVICES-STANDARDS.md)
for the shared service boundaries / ownership model. Cross-service gRPC: calls
**service.pets** (`PETS_GRPC_URL`) in `CreateFosterPlacement` to validate pet
ownership. Read over gRPC by **service.notifications**
(`ListStaffMembers` / `Get`) for rescue fan-out. Depends on the shared backend
packages `@adopt-dont-shop/{authz, config-secrets, db, events, lib.types,
observability, proto, service-bootstrap}`. For how this service was carved out
of the monolith, see
[`docs/backend/microservices-extraction-history.md`](../../docs/backend/microservices-extraction-history.md#rescue).

## Scripts

```bash
pnpm dev          # tsx watch — starts the HTTP + gRPC servers
pnpm build        # tsc build
pnpm start        # run the built server
pnpm test         # Vitest (run mode)
pnpm db:migrate   # run pending migrations (node-pg-migrate)
pnpm db:spam      # bulk synthetic dev data (dev personas: root `pnpm db:seed`)
pnpm lint         # ESLint
pnpm type-check   # TypeScript type-check
```

## Running locally

In the Docker dev stack (primary workflow) this runs as container
`service-rescue`, HTTP published on `127.0.0.1:5004`:

```bash
pnpm docker:dev:detach                     # start the whole stack
docker compose logs -f service-rescue      # follow just this service
curl localhost:5004/health/simple          # liveness probe
# Expected: {"status":"ok","service":"service.rescue","environment":"development"}
```

Bare-metal (this service alone, against host Postgres + NATS from
`pnpm dev:services`). It also calls pets over gRPC, so point
that at a running service (or accept the degraded path):

```bash
DATABASE_URL=postgres://adopt_user:adopt_pass@localhost:5432/adopt_dont_shop_dev \
NATS_URL=nats://localhost:4222 \
PETS_GRPC_URL=localhost:6003 \
pnpm --filter @adopt-dont-shop/service.rescue dev
```

To debug the container, see
[`docs/runbooks/dev-stack-troubleshooting.md`](../../docs/runbooks/dev-stack-troubleshooting.md).

## REST / gRPC contract

HTTP surface: `/health/simple`. Everything else is gRPC `RescueService`
(`packages/proto`), proxied by the gateway under `/api/v1/rescue(s)/*`,
`/api/v1/staff/*`, `/api/v1/foster/*`, and `/api/v1/invitations/*`. Permission scope is the `rescue_id`; admin / `super_admin`
bypass scope.

| RPC                                                                                                                                                                  | Permission                                                                                              |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `Create`                                                                                                                                                             | `rescues.create`                                                                                        |
| `Get`                                                                                                                                                                | `rescues.read` (anonymous/non-privileged readers see a `verified` rescue only)                          |
| `List`                                                                                                                                                               | `rescues.read` (defaults to verified-only; `admin.security.manage` sees all statuses)                   |
| `Update`                                                                                                                                                             | `rescues.update` (scoped; does not change status)                                                       |
| `Verify` / `Delete` / `UpdateRescuePlan` / `SendRescueEmail`                                                                                                         | `admin.security.manage` (admin-only)                                                                    |
| `GetRescueStatistics`                                                                                                                                                | `rescues.read` (scoped to `rescue_id`; `admin.security.manage` reads any rescue)                        |
| `CountRescues`                                                                                                                                                       | `admin.security.manage` (platform-wide status totals, admin-only)                                       |
| `InviteStaff`                                                                                                                                                        | `staff.create` (scoped) or `admin.security.manage`; mints token, returned once                          |
| `GetMyStaffMembership`                                                                                                                                               | authenticated (self-scoped)                                                                             |
| `ListStaffMembers`                                                                                                                                                   | `staff.read` (or `admin.security.manage`)                                                               |
| `CreateStaffMember`                                                                                                                                                  | `staff.create` (scoped)                                                                                 |
| `UpdateStaffMember`                                                                                                                                                  | `staff.update` (scoped)                                                                                 |
| `RemoveStaffMember`                                                                                                                                                  | `staff.delete` (scoped) or `admin.security.manage`                                                      |
| `ListRescueInvitations` / `CancelRescueInvitation`                                                                                                                   | `admin.security.manage`                                                                                 |
| `GetEmbedSettings`                                                                                                                                                   | `rescues.read` (scoped)                                                                                 |
| `UpdateEmbedSettings` (enable needs a VERIFIED rescue; colours `#RRGGBB`)                                                                                            | `rescues.update` (scoped)                                                                               |
| `GetPublicEmbedConfig` (theme only, for a live verified rescue with embedding on; else one NOT_FOUND)                                                                | none (public, anonymous)                                                                                |
| `CreateFosterPlacement`                                                                                                                                              | `foster.create` (scoped; validates pet via pets gRPC)                                                   |
| `ListFosterPlacements` / `GetFosterPlacement` / `CountFosterPlacements`                                                                                              | `foster.read` (scoped)                                                                                  |
| `EndFosterPlacement`                                                                                                                                                 | `foster.update` (scoped; idempotent)                                                                    |
| `SubmitRecruitmentApplication`                                                                                                                                       | authenticated (self-scoped); the rescue must have opted in, else `FAILED_PRECONDITION`                  |
| `ListRecruitmentApplications`                                                                                                                                        | `foster.read` (scoped)                                                                                  |
| `DecideRecruitmentApplication`                                                                                                                                       | `foster.update` (scoped); approved volunteers get a recorded status only                                |
| `CreateFosterRequest` (sends to matching, available, contactable fosters of the rescue; 5 a rescue and 2 a foster per rolling 24 hours; validates pet via pets gRPC) | `foster.request.send` (scoped)                                                                          |
| `ListFosterRequests` / `CloseFosterRequest`                                                                                                                          | `foster.request.send` (scoped to the request's rescue)                                                  |
| `GetFosterRequest` (staff see every reply, a recipient only their own)                                                                                               | `foster.request.send` (scoped), or a recipient of the request                                           |
| `RespondToFosterRequest`                                                                                                                                             | authenticated; only a recipient of an open request, else `PERMISSION_DENIED` / `FAILED_PRECONDITION`    |
| `SetRecruitmentAcceptance`                                                                                                                                           | `rescues.update` (scoped); both switches default off                                                    |
| `GetInvitationByToken` / `AcceptInvitation`                                                                                                                          | none (the token is the credential)                                                                      |
| `RecordDonationClick`                                                                                                                                                | none (public, anonymous; increments a daily aggregate counter only when the rescue has a donation link) |
| `GetDonationClickCounts`                                                                                                                                             | `applications.read` (scoped to the caller's own rescue)                                                 |
| `ListApplicationQuestions`                                                                                                                                           | `applications.read` (scoped)                                                                            |
| `CreateApplicationQuestion` / `UpdateApplicationQuestion` / `DeleteApplicationQuestion` / `ReorderApplicationQuestions`                                              | `applications.update` (scoped)                                                                          |

Schema (`rescue`): `rescues`, `rescue_settings`, `donation_click_counts` (per-rescue, per-day, per-source click counts, no visitor data), `staff_members` (user↔rescue
join, no cross-schema FK), `invitations` (one-time token), `foster_placements`,
`application_questions`, `recruitment_applications` (foster / volunteer
applications; migration 020, which also adds the per-rescue
`accepts_foster_applications` / `accepts_volunteer_applications` switches),
`foster_requests` / `foster_request_recipients` / `foster_request_responses`
(placement request broadcasts; migration 025), and `event_outbox` (the
transactional publish-after-commit outbox — see
[`packages/events`](../../packages/events/README.md)). Migrations:
`src/migrations/001`–`013` (013 seeds the core application-question set). The
`events` and `event_attendees` tables created by 009/010 were dropped by 018
after rescue-hosted events were removed.

**NATS** — emits (publish-after-commit): `rescue.created`, `rescue.updated`,
`rescue.verified` / `rescue.rejected`, `rescue.staffInvited`,
`rescue.fosterPlacementCreated`, `rescue.fosterPlacementEnded`,
`rescue.recruitmentApplicationSubmitted` / `rescue.recruitmentApplicationDecided`,
`rescue.fosterRequestSent` (recipient ids only; consumed by `service.notifications`),
`rescue.fosterRequestFilled` (when a request is closed as filled: the ids of the fosters who offered but do not hold the
pet's active placement; consumed by `service.notifications`; each state change also publishes
`rescue.actionTaken`). A daily job deletes declined recruitment applications 12
months after the decision. Participates in
the `gdpr.erasureCompleted` saga. Consumes `gdpr.erasureRequested` (durable
`gdpr-rescue`), with a reserved subscriber slot for `auth.userCreated` staff
denormalisation.

**Staging demo purge** — on staging only (`DEPLOY_ENV=staging`), the daily `demo-rescue-purge` job (`src/jobs/demo-purge.ts`) hard-deletes demo rescues older than 30 days, with their staff, invitations, settings and billing rows, and publishes `rescue.demoRescuesPurged` (`{ rescueIds }`). Consumes `auth.demoUsersPurged` (durable `rescue-auth-demoUsersPurged`) to delete a purged user's memberships, invitations, recruitment applications and foster placements in any rescue.

## Environment variables consumed

`DATABASE_URL` is **required** (boot fails fast without it). `RESCUE_PORT`
(5004), `RESCUE_GRPC_PORT` (6004), `RESCUE_HOST`, `RESCUE_SCHEMA` (`rescue`),
`PETS_GRPC_URL`, and `NATS_URL` have dev defaults,
plus the standard `@adopt-dont-shop/observability` vars. See
[`docs/env-reference.md`](../../docs/env-reference.md) for the full list.

## Testing notes

Vitest. The verification state machine is a pure, I/O-free transition table
tested directly; handlers are tested with pool + NATS (+ a stub pets client)
injected — assert each permission/scope path,
one-time invitation-token behaviour, foster-placement validation against the
pets client, and
publish-after-commit ordering. See
[`docs/testing.md`](../../docs/testing.md#backend-specifics) for shared
conventions.

## Ownership

See [`.github/CODEOWNERS`](../../.github/CODEOWNERS) for the current owner of
`/services/`.
