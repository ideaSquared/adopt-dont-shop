# service.notifications

## Purpose

Owns in-app, email, and push notifications: creating + listing + dismissing
notifications, per-user preferences (channels, DND, category toggles), the
email queue + templates (Resend / console / Ethereal / Mailpit), push device tokens (FCM
/ web-push), and digest scheduling. Subscribes to domain events from other
services to auto-fan notifications, and exposes `Broadcast` for admin cohort
announcements. Owns the `notifications.*` schema. The first stateful extraction
(Phase 1, CAD Phase 1 equivalent) — it brought the platform's WebSocket spine
online.

## Location in the architecture

See [`docs/infrastructure/MICROSERVICES-STANDARDS.md`](../../docs/infrastructure/MICROSERVICES-STANDARDS.md)
for the shared service boundaries / ownership model. Feeds the gateway's
WebSocket spine: it publishes `notifications.*` on NATS and the gateway fans
them to connected Socket.IO clients. Cross-service gRPC (all optional — the
feature no-ops if the URL is unset): **service.auth** (`ListUserIdsByCohort`
for `Broadcast`), **service.pets** (`ListFavoriters`), **service.rescue**
(`ListStaffMembers` / `Get`). Depends on the shared backend packages
`@adopt-dont-shop/{authz, config-secrets, db, events, lib.types, observability,
proto, service-bootstrap}`. For how this service was carved out of the
monolith, see
[`docs/backend/microservices-extraction-history.md`](../../docs/backend/microservices-extraction-history.md#notifications).

## Scripts

```bash
pnpm dev          # tsx watch — starts the HTTP + gRPC servers
pnpm build        # tsc build
pnpm start        # run the built server
pnpm test         # Vitest (run mode)
pnpm db:migrate   # run pending migrations (node-pg-migrate)
pnpm db:spam      # dev-only bulk seed
pnpm lint         # ESLint
pnpm type-check   # TypeScript type-check
```

## Running locally

In the Docker dev stack (primary workflow) this runs as container
`service-notifications`, HTTP published on `127.0.0.1:5001`:

```bash
pnpm docker:dev:detach                            # start the whole stack
docker compose logs -f service-notifications      # follow just this service
curl localhost:5001/health/simple                 # liveness probe
# Expected: {"status":"ok","service":"service.notifications","environment":"development"}
```

Bare-metal (this service alone, against host Postgres + NATS from
`pnpm dev:services`). Its cross-service gRPC calls (auth / pets / rescue) no-op
when their `*_GRPC_URL` is unset:

```bash
DATABASE_URL=postgres://adopt_user:adopt_pass@localhost:5432/adopt_dont_shop_dev \
NATS_URL=nats://localhost:4222 \
pnpm --filter @adopt-dont-shop/service.notifications dev
```

To debug the container, see
[`docs/runbooks/dev-stack-troubleshooting.md`](../../docs/runbooks/dev-stack-troubleshooting.md).

## REST / gRPC contract

HTTP surface: `/health/simple`. Everything else is gRPC `NotificationService`
(`packages/proto`), proxied by the gateway under `/api/v1/notifications/*`,
`/api/v1/devices/*`, and `/api/v1/email/templates/*`. User-facing reads/writes
are **self-scoped** (a `*:any` permission unlocks acting on another user);
admin surfaces require an explicit permission. `super_admin` bypasses.

| RPC                                                                                                           | Permission                                         |
| ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `Create` / `BulkCreateNotifications`                                                                          | `notifications.create`                             |
| `List` / `GetNotification` / `GetUnreadCount` / `Dismiss` / `MarkRead` / `MarkAllRead` / `DeleteNotification` | self-scoped                                        |
| `Get/Update/ResetNotificationPreferences`                                                                     | self; `notification-prefs:*:any` for others        |
| `CleanupExpiredNotifications`                                                                                 | `notifications.cleanup`                            |
| `SendEmail`                                                                                                   | `notifications.email.send` (or service-to-service) |
| `GetLatestQueuedEmail`                                                                                        | `emails.queue.manage`; console or mailpit provider |
| `Get/UpdateEmailPreferences`                                                                                  | self; `email-prefs:*:any` for others               |
| `List/Get/PreviewEmailTemplate`                                                                               | `email.templates.read`                             |
| `Create/Update/DeleteEmailTemplate`                                                                           | `email.templates.{create,update,delete}`           |
| `Register/UnregisterDeviceToken` / `ListDeviceTokens`                                                         | self-scoped (`device-tokens:list:any` for others)  |
| `Broadcast`                                                                                                   | `notifications.broadcast`                          |

Schema (`notifications`): `notifications`, `device_tokens`,
`user_notification_prefs`, `email_queue`, `email_templates`,
`email_template_versions`, `email_preferences`, `scheduled_job_runs`,
`processed_events` (event-dedup for idempotent consumers), and `event_outbox`
(the transactional publish-after-commit outbox — see
[`packages/events`](../../packages/events/README.md)).
Migrations: `src/migrations/001`–`011`.

**NATS** — emits (publish-after-commit): `notifications.created`,
`notifications.bulkCreated`, `notifications.read`, `notifications.dismissed`,
`notifications.deleted`, `notifications.allRead`, `notifications.prefsReset`,
`notifications.email.queued`, `notifications.broadcastSent`; participates in the
`gdpr.erasureCompleted` saga. Consumes a broad set of `applications.*`,
`auth.*`, `chat.messageCreated`, `pets.*`, and `rescue.*` subjects to translate
into notifications, plus `gdpr.erasureRequested` (durable
`gdpr-notifications`). `rescue.fosterRequestSent` becomes one in-app `foster_request` notification per recipient (a
rescue asking who can take an animal, linking to `${FRONTEND_URL}/foster/requests/:requestId`), mailed when the foster's email channel and rescue-updates
preference allow it. `rescue.fosterRequestFilled` becomes the same kind of notification for each foster who offered but
was not chosen ("Foster no longer needed"). `applications.checkInDue` becomes the adopter's in-app `follow_up`
notification linking to `${FRONTEND_URL}/check-ins/:checkInId`, mailed with the check-in
email template when their preferences allow; it is skipped when service.auth reports the
account erased or not active. `applications.visitReminderDue` becomes an in-app `home_visit_scheduled` notification for the adopter and
for the assigned checker (only while they are still on the rescue's staff), carrying the date, time, type and
video link, mailed when their email channel and application-updates preference allow it; an account that
service.auth reports not active is skipped. `applications.checkInStruggling` becomes a high-priority
`reminder` for every staff member of the adopter's rescue (no note on it).
`applications.agreementReady` (staged by service.applications with an approval when the rescue
has adoption agreements on and a template published; `applications.approved` itself is unchanged)
becomes the adopter's in-app `application_status` notification asking them to sign, linking to
`${FRONTEND_URL}/applications/:applicationId` (no link when `FRONTEND_URL` is unset).
`applications.agreementSigned` becomes an `application_status` confirmation for the adopter and one
for every staff member of the rescue, each deduplicated on its own recipient key. All four texts are
fixed: no typed name, agreement text, PDF hash or agreement id.

**Staging demo purge** — consumes `auth.demoUsersPurged` (durable `notifications-auth-demoUsersPurged`) and hard-deletes a purged user's notifications, device tokens, preferences and queued emails (`src/gdpr/demo-purge.ts`).

## Environment variables consumed

`DATABASE_URL` is **required** (boot fails fast without it). `NOTIFICATIONS_PORT`
(5001), `NOTIFICATIONS_GRPC_PORT` (6001), `NOTIFICATIONS_HOST`,
`NOTIFICATIONS_SCHEMA` (`notifications`), and `NATS_URL` have dev defaults. The
email + push channels add `EMAIL_PROVIDER`, `MAILPIT_SMTP_HOST` / `MAILPIT_SMTP_PORT`, `EMAIL_CHANNEL_ENABLED`,
`EMAIL_WORKER_ENABLED`, `DEFAULT_FROM_EMAIL` / `DEFAULT_FROM_NAME` /
`DEFAULT_REPLY_TO_EMAIL`, `PUSH_PROVIDER` (`console` | `fcm` | `none`; `none` turns push off), and `FCM_PROJECT_ID` / `FCM_SERVICE_ACCOUNT_JSON`,
plus the standard `@adopt-dont-shop/observability` vars. See
[`docs/env-reference.md`](../../docs/env-reference.md) for the full list.

## Testing notes

Vitest. Pure handlers + the email/push workers tested with pool, NATS, and stub
provider/clients injected — assert self-scope vs `*:any` permission gates,
idempotent dismiss / dedup via `processed_events`, the event→notification
translation for each consumed subject, and publish-after-commit ordering. See
[`docs/testing.md`](../../docs/testing.md#backend-specifics) for shared
conventions.

## Ownership

See [`.github/CODEOWNERS`](../../.github/CODEOWNERS) for the current owner of
`/services/`.
