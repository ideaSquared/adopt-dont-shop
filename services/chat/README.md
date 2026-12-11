# service.chat

## Purpose

Owns messaging between adopters and rescue staff — application chats and
pre-application pet enquiries: opening chats, sending / reading messages, reactions, read receipts, and full-text
search. Real-time delivery is event-driven — the service publishes `chat.*`
events on NATS that the gateway's WebSocket subscriber fans out to connected
clients. Owns the `chat.*` schema. Classical (no event sourcing — messages are
append-only by nature but not a state machine).

## Location in the architecture

See [`docs/infrastructure/MICROSERVICES-STANDARDS.md`](../../docs/infrastructure/MICROSERVICES-STANDARDS.md)
for the shared service boundaries / ownership model. WS-heavy: the gateway
terminates Socket.IO and this service is the source of the `chat.*` fan-out
events. `services/moderation` consumes `chat.messageCreated` for content
scanning. `OpenChat` makes outbound gRPC calls to `service.applications`
(`getApplication`) and `service.rescue` (`listStaffMembers`) to resolve chat
participants. `OpenPetEnquiry` calls `service.pets` (`get`) to find the pet's
rescue, and `SendMessage` lists a rescue's staff (`listStaffMembers`) to fan a
shared rescue inbox's messages out to all of them. All other RPCs read participants
from its own schema. Depends on
the shared backend packages `@adopt-dont-shop/{authz,
config-secrets, db, events, lib.types, observability, proto,
service-bootstrap}`. For how this service was carved out of the monolith, see
[`docs/backend/microservices-extraction-history.md`](../../docs/backend/microservices-extraction-history.md#chat).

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
`service-chat`, HTTP published on `127.0.0.1:5006`:

```bash
pnpm docker:dev:detach                   # start the whole stack
docker compose logs -f service-chat      # follow just this service
curl localhost:5006/health/simple        # liveness probe
# Expected: {"status":"ok","service":"service.chat","environment":"development"}
```

Bare-metal (this service alone, against host Postgres + NATS from
`pnpm dev:services`). `OpenChat` calls applications + rescue and
`OpenPetEnquiry` calls pets over gRPC, so point those at running services for
those paths:

```bash
DATABASE_URL=postgres://adopt_user:adopt_pass@localhost:5432/adopt_dont_shop_dev \
NATS_URL=nats://localhost:4222 \
APPLICATIONS_GRPC_URL=localhost:6005 RESCUE_GRPC_URL=localhost:6004 PETS_GRPC_URL=localhost:6003 \
pnpm --filter @adopt-dont-shop/service.chat dev
```

To debug the container, see
[`docs/runbooks/dev-stack-troubleshooting.md`](../../docs/runbooks/dev-stack-troubleshooting.md).

## REST / gRPC contract

HTTP surface: `/health/simple`. Everything else is gRPC `ChatService`
(`packages/proto`), proxied by the gateway under `/api/v1/chats/*`. Most RPCs
additionally require **participant membership** in the chat; `super_admin`
bypasses the membership check. A **pet enquiry** (a chat with a pet and no
application) is a shared rescue inbox: any staff member of the pet's rescue
counts as a participant, `ListChats` lists the rescue's enquiries to its staff,
and their messages fan out to all of that rescue's staff. A **rescue-inbox
application chat** is the same for an application: the application's adopter
calls `OpenChat` without `other_user_id` (they cannot know a staff user id) and
gets a chat staff already opened with them for that application, or else a chat
whose only participant is the adopter, shared with the application's rescue
(`chats.rescue_inbox`). Staff opening a chat with that adopter for that
application get the same chat back.

| RPC                                                              | Permission                                                                                                                       |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `OpenChat`                                                       | `chats.create`                                                                                                                   |
| `OpenPetEnquiry` (one per adopter and pet; reopening returns it) | `chats.create`                                                                                                                   |
| `SendMessage` / `React`                                          | `messages.create` + participant                                                                                                  |
| `ListMessages` / `MarkRead` / `GetChatUnreadCount` / `GetChat`   | `chats.read` + participant                                                                                                       |
| `ListChats` / `SearchChats` / `SearchMessages`                   | `chats.read` (results limited to the caller's own chats)                                                                         |
| `DeleteChat` / `UpdateChatStatus`                                | `chats.read`, plus `chats.update` within the chat's own rescue or `chat.moderate:any` (default: rescue_staff / moderator, admin) |
| `GetChatStats`                                                   | `chats.read` + `chat.moderate:any` (cross-chat admin dashboard)                                                                  |
| `DeleteMessage`                                                  | sender, or `chat.message.delete:any`                                                                                             |

Schema (`chat`): `chats` (anchored to an application, or to a pet for an
enquiry), `chat_participants`
(with read watermarks), `messages` (with a full-text search vector),
`message_reactions`, `message_reads`, and `event_outbox` (the transactional
publish-after-commit outbox — see
[`packages/events`](../../packages/events/README.md)). Migrations:
`src/migrations/001`–`010` (004 installs the search-vector trigger so the DB
owns the invariant; 008 allows one live enquiry per adopter and pet; 009 one
live chat per application and participant pair; 010 adds `rescue_inbox`).

**NATS** — emits (publish-after-commit): `chat.created`, `chat.messageCreated`,
`chat.messageRead`, `chat.reactionAdded`, `chat.reactionRemoved`,
`chat.messageDeleted`, `chat.statusChanged`, `chat.deleted`; participates in the
`gdpr.erasureCompleted` saga. Consumes `gdpr.erasureRequested` (durable
`gdpr-chat`).

**Staging demo purge** — consumes `auth.demoUsersPurged` and `rescue.demoRescuesPurged` (durables `chat-auth-demoUsersPurged` and `chat-rescue-demoRescuesPurged`) and hard-deletes a purged rescue's chats, every chat a purged user was the adopter in, and a purged user's messages, reads and reactions elsewhere (`src/gdpr/demo-purge.ts`).

## Environment variables consumed

`DATABASE_URL` is **required** (boot fails fast without it). `CHAT_PORT`
(5006), `CHAT_GRPC_PORT` (6006), `CHAT_HOST`, `CHAT_SCHEMA` (`chat`), and
`NATS_URL` have dev defaults, as do the outbound `APPLICATIONS_GRPC_URL`,
`RESCUE_GRPC_URL` and `PETS_GRPC_URL` (`service-pets:6003`), plus the standard
`@adopt-dont-shop/observability` vars. See
[`docs/env-reference.md`](../../docs/env-reference.md) for the full list.

## Testing notes

Vitest. Pure handlers with pool + NATS injected — assert permission +
participant-membership gates, read-watermark / unread-count logic,
sender-or-admin delete authorization, and publish-after-commit ordering for
every `chat.*` event. See
[`docs/testing.md`](../../docs/testing.md#backend-specifics) for shared
conventions.

## Ownership

See [`.github/CODEOWNERS`](../../.github/CODEOWNERS) for the current owner of
`/services/`.
