# @adopt-dont-shop/e2e

Behaviour-focused end-to-end tests for the adopt-dont-shop monorepo, driven by [Playwright](https://playwright.dev/) (audience: engineers writing or running cross-app journey tests).

The suite exercises real user journeys across the three React apps (`app.client`, `app.rescue`, `app.admin`) and the gateway API. Tests assert on **user-observable outcomes** (visible text, route changes, API responses) rather than on component internals — those concerns are covered by the per-package Vitest suites.

> **Phase 11 status (post-monolith) — incremental un-park.** The auth rework landed in #1076: the gateway↔SPA contract (Bearer tokens, the `/me` envelope, and proto-enum casing) is aligned, so `global-setup` can drive a real UI login per role and snapshot storageState. The legacy app-driven projects are now being **un-parked one journey at a time** rather than all at once — each spec is validated in CI (the `run-e2e` PR label, and the full suite on push to `main`) before being added to the `UNPARKED` allowlist in `playwright.config.ts`, so `main` gates on real coverage without going red on un-vetted specs.
>
> **Un-parked so far:**
>
> - `gateway-smoke` — gateway health + seeded-persona login (always on).
> - `a11y`, `a11y-rescue`, `a11y-admin` — axe-core `@smoke` accessibility gate (WCAG 2.2 AA tags) against the main pages of app.client, app.rescue and app.admin (always on). Tolerated violations are listed per rule and per page in `tests/a11y/known-violations.ts`; see `docs/ACCESSIBILITY.md`.
> - `mobile-client`, `mobile-rescue`, `mobile-admin` — touch-emulated Pixel 7 profiles running `tests/mobile/no-horizontal-scroll.spec.ts` (touch screen reported, no sideways scroll on the main routes) and `tests/mobile/tap-targets-<app>.spec.ts` (main buttons and navigation controls at least 44px tall: client home/search/login and the bottom tab bar, rescue login/menu drawer/pinned application-review buttons, admin login; asserted through `helpers/tap-target.ts`). `mobile-webkit-client` (iPhone 14, WebKit) is opt-in: `pnpm exec playwright install webkit` then `E2E_WEBKIT=1`. WebKit/iPhone is not part of the default or CI profiles (owner decision, #2120).

- `phone-client`, `phone-rescue`, `phone-admin` — the same Pixel 7 (Chromium) device, one project per app (baseURL and saved login differ), running the app's existing `@smoke` journeys on a phone. Each has a project-level `grep: /@smoke/`, so even a full run only repeats the `@smoke` tests there. A failure is a mobile bug or a desktop-only selector: fix the app or make the helper handle both layouts (sidebar vs menu button / bottom bar); never skip the test.

> - `client/registration-and-login.spec.ts` — the `@smoke` public-registration + failed-login journey (runs unauthenticated).
> - `client/adoption-application.spec.ts` — the `@smoke` full adoption journey (submit → rescue approves → adopter sees approval). The `apiAs` fixture and `seeds.ts` mutation helpers now authenticate with Bearer tokens (no CSRF), matching the gateway.
>
> **Still parked** (every other spec under `tests/client`, `tests/rescue`, `tests/admin`): un-park each by adding its glob to `UNPARKED[project]` once it passes in CI. Some non-auth specs (chat / moderation / cms / matching / notifications detail) may need follow-up gateway work — the same enum/envelope normalisation #1076 applied to auth likely applies to those domains' responses too.
>
> **All legacy specs un-parked.** The four feature specs were built out: `admin/bulk-user-actions` (`/admin/users` surface), `rescue/custom-application-questions` (rescue question RPCs + routes), `admin/2fa-enrollment` (full 2FA: proto + auth handlers + login enforcement + `/auth/2fa/*` routes + the lib.auth login prompt), and `client/swipe-and-favourite` (pets user-favourites RPCs + `/pets/:id/favorite[/status]` + `/pets/favorites/user` routes + a 2-favourite seed for John Smith).
>
> **ADS-870 un-parked.** `client/2fa-login-ui`, `client/favourite-add-via-ui` and `client/custom-question-on-application-form` were reproduced against a live stack and their root causes fixed (see the comments in `playwright.config.ts`). `client/profile-update-persistence` is green too.

## Journey coverage

Many specs set up or even complete a journey through the API, which proves the backend contract but not that a person can do it in the browser. The `*-via-ui` specs drive the whole flow through the apps; writing them found (and this change fixes) breaks in most of these flows — only 2FA login and user suspension already worked.

| Who     | Flow                                                     | Driven through the UI by                                            |
| ------- | -------------------------------------------------------- | ------------------------------------------------------------------- |
| Visitor | Sign up → verify email from the link → log in            | `client/signup-and-reset-via-ui`                                    |
| Adopter | Reset a forgotten password from the link                 | `client/signup-and-reset-via-ui`                                    |
| Adopter | Log in with 2FA                                          | `client/2fa-login-ui`                                               |
| Adopter | Favourite a pet                                          | `client/favourite-add-via-ui`                                       |
| Adopter | Apply for a pet (questionnaire → send → My Applications) | `client/apply-via-ui`, `client/custom-question-on-application-form` |
| Adopter | Message the rescue, get a live reply                     | `client/chat-via-ui`                                                |
| Adopter | Book, move and cancel a visit; the rescue sees it        | `client/visit-booking`                                              |
| Adopter | Save notification preferences; they survive a reload     | `client/account-settings`                                           |
| Adopter | Change password (signed out; only the new one works)     | `client/account-settings`                                           |
| Adopter | Change email from the emailed link; sign in with it      | `client/account-settings`                                           |
| Adopter | Delete the account (can no longer sign in)               | `client/account-settings`                                           |
| Adopter | Set up 2FA in Settings; backup codes shown once          | `client/2fa-setup-via-ui`                                           |
| Adopter | Switch 2FA off in Settings with an authenticator code    | `client/2fa-setup-via-ui`                                           |
| Adopter | Add a passkey, sign in with it, remove it                | `client/passkeys`                                                   |
| Rescue  | Accept a staff invitation from the link; sign in         | `rescue/staff-invitation-via-ui`                                    |
| Rescue  | Reset a forgotten password from the link                 | `rescue/password-recovery-via-ui`                                   |
| Rescue  | Log in with 2FA                                          | `rescue/2fa-login-ui`                                               |
| Rescue  | Change your name in account settings                     | `rescue/account-settings`                                           |
| Rescue  | Change password (signed out; only the new one works)     | `rescue/account-settings`                                           |
| Rescue  | Change email from the emailed link; sign in with it      | `rescue/account-settings`                                           |
| Rescue  | Last staff member is refused account deletion            | `rescue/account-settings`                                           |
| Rescue  | List a new pet; adopters can open it                     | `rescue/add-pet-via-ui`                                             |
| Rescue  | Start a review and approve an application                | `rescue/review-and-approve-via-ui`                                  |
| Rescue  | Reply to an adopter                                      | `client/chat-via-ui` (second browser)                               |
| Admin   | Reset a forgotten password from the link                 | `admin/password-recovery-via-ui`                                    |
| Admin   | Log in with 2FA                                          | `admin/2fa-login-ui`                                                |
| Admin   | Change password (signed out; only the new one works)     | `admin/account-settings`                                            |
| Admin   | Change email from the emailed link; sign in with it      | `admin/account-settings`                                            |
| Admin   | Delete the account (can no longer sign in)               | `admin/account-settings`                                            |
| Admin   | Suspend a user (they can no longer log in)               | `admin/suspend-user-via-ui`                                         |
| Admin   | Publish a blog post; visitors read it                    | `admin/publish-blog-post-via-ui`                                    |

Still covered through the API only (worth a UI spec next): sending a staff invitation (accepting one is UI-driven), custom questions (rescue side), bulk user actions, moderation/support triage and audit log (page-load smokes only).

## Layout

```
e2e/
├── playwright.config.ts          # projects per app + storageState wiring
├── global-setup.ts               # waits for the stack, then UI-logs in once per role
├── global-teardown.ts
├── fixtures/
│   ├── api.ts                    # APIRequestContext helpers (login, role tokens)
│   ├── index.ts                  # `test` extended with `apiAs` and `asRole`
│   └── roles.ts                  # seeded role credentials (DevPassword123!)
├── helpers/
│   ├── accounts.ts               # createVerifiedAdopter / createThrowawayAdmin, canSignIn
│   ├── application-form.ts       # answerEveryApplicationStep — walks /apply/:petId
│   ├── auth.ts                   # loginViaUI, logoutViaUI
│   ├── email-change.ts           # confirmEmailChangeFromLink — the emailed confirm link
│   ├── factories.ts              # uniqueEmail/petName/text — collision-proof data
│   ├── password-recovery.ts      # forgot/reset password through lib.auth's shared forms
│   ├── pet.ts                    # gotoDiscover, searchForPet, openFirstPet, ...
│   ├── seeds.ts                  # seed data helpers for test setup
│   ├── selectors.ts              # data-testid constants (used as a fallback only)
│   └── two-factor.ts             # enableTwoFactorViaApi, nextTotpCode, loginAsksForTwoFactor
└── tests/
    ├── client/                   # adopter journeys (app.client :3000)
    ├── rescue/                   # rescue staff journeys (app.rescue :3002)
    └── admin/                    # platform admin journeys (app.admin :3001)
```

## Selector strategy

Specs prefer Playwright's semantic locators in this order:

1. `getByRole(...)` / `getByLabel(...)` / `getByPlaceholder(...)` — accessible-by-construction.
2. `getByText(...)` — when copy is the user-visible signal (status badges, confirmations).
3. `data-testid` (via `helpers/selectors.ts`) — last resort, only when semantics aren't enough.

This keeps tests resilient to markup changes and surfaces accessibility regressions automatically.

## Authentication

`global-setup.ts` performs a real UI login once per role and saves session state to:

- `e2e/.auth/adopter.json` — `john.smith@gmail.com`
- `e2e/.auth/rescue.json` — `rescue.manager@pawsrescue.dev`
- `e2e/.auth/admin.json` — `superadmin@adoptdontshop.dev`

All seeded users use the password `DevPassword123!`. The personas are defined in `scripts/lib/seed-personas.mjs` and generated through the API by `pnpm db:seed` — see [Seeding the stack](#seeding-the-stack) below.

Each project (`client`, `rescue`, `admin`) reuses its role's storageState. Specs that need to test login/registration itself live in the `*-anon` projects with no storageState. Cross-app journeys use the `asRole(...)` fixture to spin up a second authenticated context for a different role.

## Running E2E in an isolated stack (recommended)

`pnpm e2e:isolated` boots a private, throwaway copy of the stack (compose project `ads-e2e`, apps on 13000-13002, gateway on 14000), seeds it, runs the `@smoke` subset and tears it down. It shares nothing with your dev stack (no rate-limit counters, data, ports or saved logins), and it is the same stack CI runs. Stop the dev stack first (`pnpm docker:down`): the isolated stack fits an 8 GB Docker VM on its own, not beside it. The script refuses to start while a dev stack is running unless you pass `--force`.

```bash
pnpm e2e:isolated                                   # @smoke subset
pnpm e2e:isolated:full                              # whole suite (+ production-limits gateway for tests/gateway-limits)
pnpm e2e:isolated tests/client/pet-discovery.spec.ts   # any other args go to Playwright
pnpm e2e:isolated --workers 4                       # default 3 locally
pnpm e2e:isolated --keep                            # leave the stack up; then --reuse to re-run specs, :down to stop
```

Details (what is built, memory limits, ports, the `limits` gateway) are in [docs/DOCKER.md](../docs/DOCKER.md#reproducing-ci-e2e-locally). The `gateway-limits` project needs a gateway with production rate limits and skips itself unless `E2E_LIMITER_GATEWAY_URL` is set, which only the isolated stack's `limits` profile does.

## Running E2E against the dev stack

The isolated stack above is preferred. The specs create accounts, pets, invitations and applications (`e2e+…@e2e.adoptdontshop.test`, `…-e2e-…` pet names) and do not delete them, so a run against the dev stack leaves them in your dev database: they show up on the rescue Staff, Applications and Analytics pages and in the client's Discover deck. For that reason the suite refuses to start against the dev stack's gateway (`localhost:4000`) unless you opt in with `E2E_ALLOW_DEV_STACK=true` (`e2e/helpers/dev-stack-guard.ts`).

To run against the shared dev stack anyway, end-to-end tests need the full Docker stack (backend + three React apps + Postgres + Redis) running and seeded. The commands below are the exact sequence used in development.

```bash
# 1. One-time setup
pnpm install
pnpm test:e2e:install                              # downloads chromium

# 2. Bring up the stack (detached so the terminal stays free)
pnpm docker:dev:detach

# 3. Wait until every service is healthy
#    Poll the four endpoints the suite depends on. The CI workflow does the
#    same wait — see `.github/workflows/ci.yml` ("Wait for services").
for url in \
  http://localhost:4000/health/simple \
  http://localhost:3000 \
  http://localhost:3001 \
  http://localhost:3002; do
  echo "Waiting for $url"
  until curl -fsS --max-time 5 "$url" >/dev/null 2>&1; do sleep 2; done
done

# 4. Seed the database with the canonical personas + reference data.
#    Each microservice migrates its own schema on boot and the one-shot
#    seed-personas container generates the fixtures, so step 4 is only needed
#    to restore them after an earlier run changed them (idempotent — safe to
#    re-run). See "Seeding the stack" below.
pnpm db:seed

# 5. Run the suite (opting in to the dev stack)
export E2E_ALLOW_DEV_STACK=true
pnpm test:e2e                                      # full suite
pnpm test:e2e:smoke                                # @smoke subset only
pnpm test:e2e --project=client                     # one Playwright project
pnpm test:e2e tests/client/adoption-application.spec.ts          # one spec
pnpm test:e2e tests/client/registration-and-login.spec.ts --headed

# Skip global health-check / auth setup when the stack is already up and
# `.auth/*.json` exists from a previous run.
E2E_SKIP_HEALTH=1 E2E_SKIP_AUTH=1 pnpm test:e2e
```

### Cleaning e2e data out of the dev stack

The test data is spread across several services' schemas (auth users, rescue staff and invitations, pets, applications, chats, notifications, the audit log), so there is no targeted delete. Reset the dev stack to a fresh seed instead:

```bash
pnpm docker:reset         # stops the dev stack and DELETES its volumes: Postgres, Redis, NATS, ClamAV
pnpm docker:dev:detach    # fresh start: each service migrates, seed-personas re-creates the dev personas
```

`docker:reset` touches only the dev compose project (`adopt-dont-shop`), never the isolated `ads-e2e` stack, but it deletes every row in your dev database, not just the test data. Wait for the `seed-personas` container to exit (`docker compose ps -a seed-personas`) before signing in. `pnpm db:seed` afterwards is optional: it is idempotent and only restores personas a later change has altered.

`test:e2e` forwards all arguments straight through to Playwright in the `e2e` workspace, so any Playwright flag works (`--headed`, `--debug`, `--repeat-each=3`, `--grep "approves"`, etc.). `test:e2e:single` is a byte-for-byte alias of `test:e2e` (kept for muscle-memory), not a distinct single-spec runner — `test:e2e <spec>` already runs one spec. Do not put `--` before the arguments: pnpm passes it on to Playwright, which then ignores everything after it and runs the whole suite.

## Seeding the stack

The microservice stack ships no data on a fresh boot. The dev/e2e seed recreates the canonical personas (so the suite can log in) plus enough reference data to exercise the golden path (browse a pet, view a rescue).

**How it runs:** the personas are generated **through the gateway API**, the way real users create them, so the fixtures always match what the API accepts (`scripts/seed.mjs`; data in `scripts/lib/seed-personas.mjs`). Only the bootstrap super_admin (`services/auth`) and the breed list (`services/pets`) are written with SQL `db:seed`, because no API can create them. Sign-ups and invitations are completed with the token-peek routes, so the gateway needs `E2E_TOKEN_PEEK=true` (the dev compose file defaults it on). `pnpm docker:dev:detach` already produces a seeded stack. To (re-)seed an already-running stack by hand:

```bash
pnpm db:seed        # SQL bootstrap via docker compose exec, then
                    # admins → rescues → staff → adopters → pets →
                    # favourites → application → chat, via the API
```

`pnpm db:seed` is safe to re-run at any time: every step looks before it creates.

**Ids are not fixed.** The API assigns them, so specs look seeded rows up by name — `seededPetId(rescueApi, 'available')` in `helpers/seeds.ts` returns Buddy's id.

### Spamming the stack (dev-only bulk data)

`db:seed` only plants a small fixed persona set. To make a dev database _look_ like production — hundreds of pets, applications, chats, notifications — use the bulk **spam** seeder:

```bash
pnpm db:spam        # floods the running stack with faker volume
```

It runs each service's `db:spam` script (`tsx ./src/db/spam.ts`) in dependency order: auth (adopters + staff) → rescue → pets + ratings → applications → chat → notifications. Spam users get `@example.test` emails and share the password `DevPassword123!` (override with `SPAM_PASSWORD`), so you can log in as any of them.

**It is gated and additive:**

- **Gated** — every script refuses unless `NODE_ENV` ∈ {`development`, `test`} _and_ `ALLOW_SPAM=true`. The orchestrator sets both when execing into the containers, so a stray `DATABASE_URL` can't flood staging/prod. (Staging gets realistic-flow generators separately; spam is dev-only.)
- **Additive** — each run inserts fresh random-UUID rows. Re-running adds _more_ data; it does not upsert. Wipe with `pnpm docker:reset`.

Volume is tunable per entity via `SPAM_*` env vars (forwarded into the containers). Defaults: 50 adopters, 20 staff, 8 rescues, 200 pets, 100 ratings, 400 applications, 150 chats, 2000 messages, 800 notifications.

```bash
SPAM_PETS=2000 SPAM_APPLICATIONS=5000 pnpm db:spam   # heavier load
FAKER_SEED=7 pnpm db:spam                            # different generated text
```

**Seeded personas** (all share the password `DevPassword123!`, override with `SEED_PASSWORD`):

| Email                           | Role         | App        |
| ------------------------------- | ------------ | ---------- |
| `john.smith@gmail.com`          | adopter      | app.client |
| `emily.davis@yahoo.com`         | adopter      | app.client |
| `michael.brown@outlook.com`     | adopter      | app.client |
| `rescue.manager@pawsrescue.dev` | rescue_staff | app.rescue |
| `sarah.johnson@pawsrescue.dev`  | rescue_staff | app.rescue |
| `maria@happytailsrescue.dev`    | rescue_staff | app.rescue |
| `superadmin@adoptdontshop.dev`  | super_admin  | app.admin  |
| `admin@adoptdontshop.dev`       | admin        | app.admin  |
| `moderator@adoptdontshop.dev`   | moderator    | app.admin  |

**Reference data:** two verified rescues (Paws Rescue, Happy Tails Rescue) with staff links, plus a small pet catalogue (available / pending / adopted / on-hold) attached to those rescues. Pet + adopter ids are pinned to the values `helpers/seeds.ts` expects.

**Verify login** against a running gateway (the gateway is exposed on
`localhost:4000` in the microservice stack):

```bash
curl -s -X POST http://localhost:4000/api/v1/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"john.smith@gmail.com","password":"DevPassword123!"}'
# → 200 with { "user": {...}, "tokens": { "accessToken": "...", ... } }
```

## Debugging Failures

Playwright is configured in `playwright.config.ts` to capture diagnostics automatically:

| Artefact        | When it's captured              | Where it lands             |
| --------------- | ------------------------------- | -------------------------- |
| `trace.zip`     | `trace: 'on-first-retry'`       | `e2e/test-results/<spec>/` |
| Screenshot      | `screenshot: 'only-on-failure'` | `e2e/test-results/<spec>/` |
| Video (`.webm`) | `video: 'retain-on-failure'`    | `e2e/test-results/<spec>/` |
| HTML report     | always                          | `e2e/playwright-report/`   |

Recommended workflow when something fails:

```bash
# Interactive runner — best for iterating on a single failing spec.
# Pick the spec from the left pane, watch it run, edit, hit re-run.
pnpm test:e2e:ui

# Step through with the Playwright Inspector (pauses at each action).
pnpm test:e2e:debug

# Re-open the last HTML report (failures, retries, attached traces/videos).
pnpm test:e2e:report

# Open a single trace.zip in the trace viewer.
pnpm exec playwright show-trace e2e/test-results/<spec-folder>/trace.zip
```

In CI the entire `e2e/playwright-report/` and `e2e/test-results/` directories — including traces, screenshots, and videos for any failed test — are uploaded as the `e2e-playwright-report` artefact (retained 7 days). Download it from the failing run's "Artifacts" section to debug CI-only failures locally with `pnpm exec playwright show-report e2e/playwright-report` and `pnpm exec playwright show-trace`.

The CI job also emits a workflow warning listing how many tests needed retries (`retries: 2` on CI, `0` locally), so flaky tests surface without having to open the report.

## Smoke vs Full Suite

CI splits the suite to keep PR feedback fast while still gating `main` on the full integration set. See `.github/workflows/ci.yml` (the `e2e-suite` composite action both e2e jobs call):

- **Pull requests** run the `@smoke` subset (`pnpm test:e2e:smoke` against the dev stack, `pnpm e2e:isolated` against the isolated one, which is what CI uses) — Playwright is invoked with `--grep @smoke`, executing only tests whose title contains `@smoke`. This is the critical-journey subset and currently completes in roughly 3–5 minutes.
- **The merge queue** runs the full suite (`pnpm e2e:isolated:full`'s equivalent in CI) before a change that reaches the stack lands on `main`, and `ship.yml` runs it again before each deploy.

Existing `@smoke` tests:

- `tests/client/registration-and-login.spec.ts` — _a new adopter can register via the public API_
- `tests/client/adoption-application.spec.ts` — _full adoption journey: submit application → rescue approves → adopter sees approval_

The `@smoke` journeys of `tests/client`, `tests/rescue` and `tests/admin` also run on a phone through the `phone-*` projects (see above); they need no extra workflow step because CI already runs every project with `--grep @smoke`. They add one more browser run per `@smoke` journey (and the tap-target specs) to the smoke job; the added minutes are noted on the PR that introduced them.

If you want broader PR coverage, the lever is to tag more specs as `@smoke` (see below) — the workflow itself does not need to change.

## Tagging tests as @smoke

A `@smoke` tag is just the literal string `@smoke` anywhere in the test title. Playwright's `--grep @smoke` matches on the title, so no config changes are needed:

```typescript
test('full adoption journey: submit application → rescue approves → adopter sees approval @smoke', async ({ ... }) => {
  // ...
});
```

Guidance on what to tag:

- **Tag** the one or two end-to-end journeys per app that, if broken, would block a release — e.g. register/login, the headline adoption flow, a rescue staff approving an application.
- **Tag** anything that exercises a cross-cutting concern (auth, payments, notifications) that other specs implicitly depend on.
- **Don't tag** edge cases, validation-error paths, or per-field UI behaviour — those belong in the full suite that runs on `main`.
- **Don't tag** long-running specs (multi-minute waits, large fixtures) — the smoke suite's value is its sub-5-minute turnaround on PRs.

Aim to keep the smoke suite under ~5 minutes total. If you tag a new spec, run `pnpm test:e2e:smoke` locally and confirm it still fits the budget.

## Environment overrides

| Variable                                                     | Purpose                                                | Default                       |
| ------------------------------------------------------------ | ------------------------------------------------------ | ----------------------------- |
| `E2E_API_URL`                                                | gateway base URL                                       | `http://localhost:4000`       |
| `E2E_CLIENT_URL`                                             | app.client base URL                                    | `http://localhost:3000`       |
| `E2E_ADMIN_URL`                                              | app.admin base URL                                     | `http://localhost:3001`       |
| `E2E_RESCUE_URL`                                             | app.rescue base URL                                    | `http://localhost:3002`       |
| `E2E_ADOPTER_EMAIL` / `E2E_RESCUE_EMAIL` / `E2E_ADMIN_EMAIL` | Override seeded login emails                           | seeded users                  |
| `E2E_SEED_PASSWORD`                                          | Override seeded password                               | `DevPassword123!`             |
| `E2E_SKIP_HEALTH`                                            | Skip the global health probe                           | unset                         |
| `E2E_SKIP_AUTH`                                              | Skip the global UI login (reuse cached `.auth/*.json`) | unset                         |
| `E2E_RUN_ID`                                                 | Stamp used in unique fixture data                      | `local` (CI sets a unique id) |

## Adding a new spec

1. Pick the right `tests/<app>/` folder. Name the file by **behaviour**, e.g. `adopter-favourites-and-applies.spec.ts`.
2. Import from `'../../fixtures'` to get the extended `test`/`expect` and helpers.
3. Use semantic locators first; only fall back to test-ids in `helpers/selectors.ts`.
4. Keep mutating tests **collision-proof** — generate names/emails via `helpers/factories.ts`.
5. For cross-app journeys, use the `asRole('rescue' | 'adopter' | 'admin')` fixture to open a second authenticated browser context.

## CI

The `test-e2e` job in `.github/workflows/ci.yml` runs after `test-frontend` and `test-services` succeed. It:

1. Generates fresh secrets into `.env`, builds every image via `docker buildx bake -f docker-compose.yml` (falling back to `docker compose build` if bake resolves no targets), and boots the stack with `docker-compose.yml --profile full`. There is no separate `docker-compose.ci.yml` overlay.
2. Waits for `:4000/health/simple`, `:3000`, `:3001`, `:3002`, plus every service reporting healthy.
3. Each service runs its own migrations on start via its entrypoint.
4. Executes `pnpm test:e2e`.
5. Uploads `e2e/playwright-report/`, `e2e/test-results/`, and `docker-compose.log` as artifacts.

See [docs/DOCKER.md](../docs/DOCKER.md#reproducing-ci-e2e-locally) for the full local-reproduction steps.
