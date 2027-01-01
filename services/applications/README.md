# service.applications

## Purpose

Owns the event-sourced adoption-application lifecycle: draft → submit → review
→ home visit → approve / reject / withdraw / mark-adopted, plus document
attachments. Each application is an aggregate in a Postgres event store with a
denormalised read-model projection; every state change publishes an
`applications.*` event. Owns the `applications.*` schema. This is the deepest
extraction (CAD Phase 2 equivalent) — the state machine drives multiple
downstream consumers (notifications, moderation, audit) and "how did we get
here?" is a real product question, so the event log is the source of truth.

## Location in the architecture

See [`docs/infrastructure/MICROSERVICES-STANDARDS.md`](../../docs/infrastructure/MICROSERVICES-STANDARDS.md)
for the shared service boundaries / ownership model. Cross-service gRPC: calls
**service.pets** (`PETS_GRPC_URL`) in `StartDraft` to resolve a pet's owning
rescue. Depends on the shared backend packages `@adopt-dont-shop/{authz,
config-secrets, db, events, lib.types, observability, proto,
service-bootstrap}`. For how this service was carved out of the monolith, see
[`docs/backend/microservices-extraction-history.md`](../../docs/backend/microservices-extraction-history.md#applications).

## Scripts

```bash
pnpm dev          # tsx watch — starts the HTTP + gRPC servers
pnpm build        # tsc build
pnpm start        # run the built server
pnpm test         # Vitest (run mode)
pnpm db:migrate   # run pending migrations (node-pg-migrate)
pnpm db:spam      # bulk synthetic dev data (dev personas: root `pnpm db:seed`)
pnpm lint         # Oxlint
pnpm type-check   # TypeScript type-check
```

## Running locally

In the Docker dev stack (primary workflow) this runs as container
`service-applications`, HTTP published on `127.0.0.1:5005`:

```bash
pnpm docker:dev:detach                           # start the whole stack
docker compose logs -f service-applications      # follow just this service
curl localhost:5005/health/simple                # liveness probe
# Expected: {"status":"ok","service":"service.applications","environment":"development"}
```

Bare-metal (this service alone, against host Postgres + NATS from
`pnpm dev:services`). It calls pets over gRPC in `StartDraft`, so point
`PETS_GRPC_URL` at a running pets service:

```bash
DATABASE_URL=postgres://adopt_user:adopt_pass@localhost:5432/adopt_dont_shop_dev \
NATS_URL=nats://localhost:4222 PETS_GRPC_URL=localhost:6003 \
pnpm --filter @adopt-dont-shop/service.applications dev
```

To debug the container, see
[`docs/runbooks/dev-stack-troubleshooting.md`](../../docs/runbooks/dev-stack-troubleshooting.md).

## REST / gRPC contract

HTTP surface: `/health/simple`. Everything else is gRPC `ApplicationService`
(`packages/proto`), proxied by the gateway under `/api/v1/applications/*`.
Scope is owner (adopter) or `rescue_id`; `super_admin` bypasses.

| RPC                                                                                                              | Permission                                                       |
| ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `StartDraft`                                                                                                     | `applications.create` (resolves pet → rescue via pets gRPC)      |
| `SaveDraftAnswers` / `SubmitDraft` / `Withdraw`                                                                  | `applications.update` (owner/rescue scope)                       |
| `StartReview` / `ScheduleHomeVisit` / `CompleteHomeVisit`                                                        | `applications.review` (rescue scope)                             |
| `Approve` / `MarkAdopted`                                                                                        | `applications.approve` (rescue scope)                            |
| `Reject`                                                                                                         | `applications.reject` (rescue scope)                             |
| `Get` / `List` / `GetStats` / `ListDocuments`                                                                    | `applications.read` (scope-pinned)                               |
| `AddDocument` / `RemoveDocument`                                                                                 | `applications.update` (rescue scope)                             |
| `GetApplicationDraft` / `GetApplicationDefaults` / `GetApplicationPreferences` / `ListHomeVisits`                | `applications.read` (scope-pinned)                               |
| `ListTimelineNotes`                                                                                              | `applications.read` (rescue scope; never the adopter)            |
| `AddTimelineNote`                                                                                                | `applications.update` (rescue scope; never the adopter)          |
| `SaveApplicationDraft` / `DeleteApplicationDraft` / `UpdateApplicationDefaults` / `UpdateApplicationPreferences` | `applications.update` (owner/rescue scope)                       |
| `UpdateHomeVisit` / `UpdateReferenceCheck` / `SendReferenceRequest` / `ListReferenceChecks`                      | `applications.review` (rescue scope)                             |
| `CountAdoptedAdopters`                                                                                           | `admin.reports` (service-to-service attribution read)            |
| `ListMyPendingCheckIns` / `RespondToCheckIn`                                                                     | `applications.read` / `.update` (caller's own only)              |
| `ListCheckIns`                                                                                                   | `applications.read` (members of that rescue only)                |
| `CreateVisitSlot` / `ListVisitSlots` / `DeleteVisitSlot`                                                         | `applications.review` (rescue scope)                             |
| `ListAvailableVisitSlots` / `BookVisitSlot` / `RescheduleVisitBooking` / `CancelVisitBooking`                    | `applications.read` / `.update` (the application's adopter only) |

Schema (`applications`): `application_events` (append-only event store — the
source of truth), `applications` (read-model projection),
`application_status_transitions`, `home_visits`,
`home_visit_status_transitions`, `visit_slots`, `application_drafts`, `application_documents`,
`application_defaults`, `application_preferences`,
`application_reference_checks`, `application_timeline_notes`, and `event_outbox`
(the transactional publish-after-commit outbox — see
[`packages/events`](../../packages/events/README.md)).
Migrations: `src/migrations/001`–`016`.

**NATS** — emits (publish-after-commit): `applications.draftCreated`,
`applications.draftUpdated`, `applications.submitted`,
`applications.reviewStarted`, `applications.homeVisitScheduled`,
`applications.homeVisitCompleted`, `applications.approved`,
`applications.rejected`, `applications.withdrawn`, `applications.adopted`;
participates in the `gdpr.erasureCompleted` saga. Consumes
`gdpr.erasureRequested` (durable `gdpr-applications`), `pets.updated` (durable
`applications-pets-updated`) and `auth.userProfileChanged` (durable
`applications-auth-user-profile-changed`), which keep each application's denormalised pet
type / breed and applicant name / email current for the staff list search (latest event
wins); an hourly job backfills pet fields the events missed. The hourly `adoption-check-in-dispatch` job
publishes `applications.checkInDue` once per post-adoption check-in when it falls due (it stamps
`sent_at` in the same transaction); service.notifications sends the adopter the in-app
notification and email. When the adopter answers (`RespondToCheckIn`) the service publishes
`applications.checkInResponded`, plus `applications.checkInStruggling` for a struggling answer;
neither carries the free-text note. Notifications fans `applications.checkInStruggling` out to
the rescue's staff; `ListCheckIns` gives that rescue's staff the answers and notes.

**Visit slots and booking** (#1930) — a rescue publishes slots (`visit_slots`); the adopter who
owns a non-draft application books one, which creates the `home_visits` row and claims the slot in
one transaction. A partial unique index on `home_visits(slot_id)` over open visits makes a double
booking impossible; a visit of a withdrawn or rejected application stops holding its slot. The
adopter can reschedule or cancel until 24 hours before the visit, at most twice in total per
application (so cancelling and rebooking does not reset the count); both need a reason, which is
kept only on `home_visits` (erasure scrubs it). A booking never changes the application status. Each
change publishes `applications.visitBooked`, `applications.visitRescheduled` or
`applications.visitCancelled` (ids, type, mode and times; never the reason or video link), plus an
`applications.actionTaken` audit event.

**Visit reminders** — the `visit-reminders` job (#1933, every 15 minutes) reminds once for a visit that is
still `scheduled` and starts within 24 hours: it stamps `home_visits.reminder_sent_at` and publishes
`applications.visitReminderDue` in one transaction (ids, type, mode, time and the video link; never the
address). Moving a visit to another instant, through `UpdateHomeVisit`, `ScheduleHomeVisit` or an adopter
reschedule, clears the stamp so the new time is reminded again. Cancelled and completed visits, and visits of
withdrawn or rejected applications, are never reminded.

**Reference request emails** — `SendReferenceRequest` (#1937) is a direct gRPC call to `NotificationService.SendEmail` (template `reference_request`), not an event: the one-time token in the link must never ride the outbox or NATS. Only the SHA-256 of the token is stored; each send invalidates the referee's earlier link, and sends are capped at 3 per referee. The audit event (`action: send`) carries ids and counts only. The email's own copy, with the link, is held by service.notifications in `email_queue`. The referee is an entry of the application's references list (`ref-<index>`) or, for an application sent through the adopter form, the person named in its reference questions (`form-reference`). The form's contact answer is free text, so it is used only when it is exactly one email address. The email names the adopter's first name only. The form does not ask for a name, so it is read from the adopter's account through `AuthService.GetUserName` each time a request or a reminder is sent and is not stored here; if it cannot be read nothing is sent, and if none is on file the email says "The applicant". Erasing the adopter clears the referee's name and email, stamps `applications.adopter_erased_at` and deletes the request rows; after that `SendReferenceRequest` answers `FAILED_PRECONDITION` (`reference_request_adopter_erased`), the reminder job skips the application, and `SaveDraftAnswers` answers `FAILED_PRECONDITION` (`application_adopter_erased`).

**Signed agreement PDF fonts** — `assets/fonts` holds Noto Sans Regular and Bold (v2.015, unhinted, SIL Open Font License 1.1, see `OFL.txt` there). `src/domain/agreement-pdf.ts` embeds them only when the text has letters the PDF's built-in font lacks, such as "Łukasz". Latin, Greek and Cyrillic are supported; other scripts and emoji are refused.

**Staging demo purge** — consumes `auth.demoUsersPurged` and `rescue.demoRescuesPurged` (durables `applications-auth-demoUsersPurged` and `applications-rescue-demoRescuesPurged`) and hard-deletes applications by a purged user or to a purged rescue (with their documents and event-store rows), a purged user's drafts and preferences, and a purged rescue's check-in and agreement settings. Agreement templates are kept: their versions are append-only (`src/gdpr/demo-purge.ts`).

## Environment variables consumed

`DATABASE_URL` is **required** (boot fails fast without it). `APPLICATIONS_PORT`
(5005), `APPLICATIONS_GRPC_PORT` (6005), `APPLICATIONS_HOST`,
`APPLICATIONS_SCHEMA` (`applications`), `PETS_GRPC_URL`, `RESCUE_GRPC_URL`, `AUTH_GRPC_URL`,
`NOTIFICATIONS_GRPC_URL`, and `NATS_URL` have dev defaults; `FRONTEND_URL` (the
link in reference request emails) has one outside production and is required in it, plus the standard `@adopt-dont-shop/observability` vars. See
[`docs/env-reference.md`](../../docs/env-reference.md) for the full list.

## Testing notes

Vitest. The domain is a pure `apply`/`fold` reducer with a separate
command layer (`handle(state, command)` → 0+ events), so the bulk of the suite
runs with no I/O — asserting each lifecycle transition (valid + invalid),
optimistic-concurrency (`expectedVersion` vs `state.version`), the event-store →
read-model projection, permission/scope enforcement, and publish-after-commit
ordering. See [`docs/testing.md`](../../docs/testing.md#backend-specifics) for
shared conventions.

## Ownership

See [`.github/CODEOWNERS`](../../.github/CODEOWNERS) for the current owner of
`/services/`.
