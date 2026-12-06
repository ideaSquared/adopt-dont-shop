# @adopt-dont-shop/app.dev

## Purpose

A tool for developers and testers, also called the simulator. It runs the ops service's demo
recipes (a full set of logins, a rescue with pets, an adopter, an application at a chosen stage),
shows the logins they generate, signs the browser in as any of them, and removes what it created.
It runs on your machine against the local dev stack or staging, and is hosted on staging at
`https://staging-simulator.adoptdontshop.app` (the `app-dev` image, `docker-compose.staging.yml`
and the vhost in `deploy/gateway/nginx.conf`). It is never built for production:
`imagesFor` in `scripts/image-keys.mjs` adds it to staging releases only.

### Hosted on staging

The hosted copy sits behind the same Cloudflare Access sign-in as the rest of staging. nginx sends
`/ops/v1` to `service-ops` with the visitor's Access token as the bearer, which `service-ops`
verifies (`OPS_ACCESS_AUD`, [ADR 0017](../../docs/adr/0017-ops-contract-over-https.md)), so the
browser never holds a GitHub token. Its session cookies belong to its own hostname, so it cannot
sign the browser in to the other staging apps itself. Instead **Sign in** opens that app's sign-in
page with the login after the `#` (`stagingSignInUrl` in `src/utils/labels.ts`), and the app signs
itself in and removes it from the address (`packages/lib.auth/src/utils/demo-login.ts`). The
fragment never reaches a server, and the apps accept it only on the staging hostnames and only for
a generated `demo-…@example.com` account.

## Location in the architecture

The app talks to the backend only through its own Vite dev server (`vite.config.ts`):

| Path      | Proxied to                                        | Used for                                 |
| --------- | ------------------------------------------------- | ---------------------------------------- |
| `/ops/v1` | the ops service's shared contract (`getOpsProxy`) | listing and running the `demo.*` recipes |
| `/api`    | the gateway (`getDevProxy`)                       | `POST /api/v1/auth/login` for sign-in    |

Locally `/ops/v1` goes to `service-ops` on `127.0.0.1:4100` (dev auth mode accepts any token) and
`/api` to the gateway on `127.0.0.1:4000`. With `pnpm dev:web:staging dev`, `/ops/v1` goes to
`staging-api.adoptdontshop.app` with your GitHub token and `/api` to `staging.adoptdontshop.app`
with your Cloudflare Access token. Both tokens are added by the dev server and never reach the
browser. The recipes themselves are described in
[`packages/ops-cli/README.md`](../../packages/ops-cli/README.md#test-data-dev-and-staging-only) and
[ADR 0017](../../docs/adr/0017-ops-contract-over-https.md).

Sign-in sets the gateway's session cookies for this host. Cookies are not separated by port, so the
client (3000), admin (3001) and rescue (3002) apps on the same host pick the session up on their
next load. Run them against the same backend as this app. Signing in replaces the session in every
app open on the machine, and each app signs out an account of a type it does not allow, so the
**Sign in** button opens the app that matches the account.

## Scripts

```bash
pnpm dev:web:staging dev                      # from the repo root: this app against staging (port 3003)
pnpm --filter @adopt-dont-shop/app.dev dev    # against the local stack (pnpm docker:dev)
pnpm test         # Vitest (run mode)
pnpm lint         # ESLint
pnpm type-check   # TypeScript type-check
```

## Public surface

One page (`src/App.tsx`). A sidebar (`src/components/SectionNav.tsx`) lists Quick start,
Scenarios and every recipe, and the main column shows only the one chosen, so nothing needs a long
scroll. The others stay mounted but hidden, so a result and its passwords survive switching away.
Below `lg` the sidebar becomes a row of buttons above the section. The created list sits in its own
column from `lg` up, and after the section below it.

- **Quick start**: one-click presets (generate everything, a rescue, an adopter, pets or an
  application for the latest rescue) that run a recipe at once with default settings, no preview.
  Only presets whose recipe the catalog offers are shown (`QUICK_ACTIONS` in
  `src/utils/recipe-guide.ts`).
- **Scenarios**: presets that run several recipes in sequence, feeding the rescue id from one into
  the next ("Busy rescue", "Adopter with applications"; `SCENARIOS` in `src/utils/scenarios.ts`).
  Shows step n of m, stops at the first failure with the ops error, records every completed step
  in the created list and shows all logins at the end. Offered only when the catalog has every
  recipe a scenario uses.
- **Recipes**: built from the ops catalog (`demo.create-*` commands, so a new recipe appears
  without a UI change), one sidebar entry each. Each card says what the recipe creates, what it needs and when to use it
  (`guideFor` in `src/utils/recipe-guide.ts`, falling back to the catalog summary for a recipe it
  does not know). A `rescueId` field is a select of the rescues this browser made (latest
  first, labelled with date and short id) with an "Enter an id…" option for any other; with none
  known it stays a text input. A `petId` field becomes a select of the chosen rescue's pets
  (plus "Any pet") when the catalog offers `pets.list` with a `rescueIdFilter` field; it is loaded
  with a read-only `run`, and the field stays a text input if that is not offered or fails.
- **Latest email**: a button on each login and on each email in the created list, shown when the
  catalog offers `demo.latest-email`. It lists the links of the latest email queued for that
  address (staging sends none), or says none is queued.
- **Created from this browser**: the list of what this browser created, kept in `localStorage`
  per environment with each login's password, so every login has a one-click **Sign in** button
  long after its recipe ran (`useSignInTo` in `src/hooks/useSignInTo.ts`). Records saved before
  passwords were kept list their emails only. With two or more records, **Remove everything** asks for confirmation, then
  runs each delete command one at a time, newest first, dropping each record as it succeeds and
  ending with one "Removed N, M failed" toast. Records with no delete command are just forgotten.
- **Copy all logins**: when a result has two or more logins, one button copies them all as plain
  text, one line each (`formatLogins` in `src/utils/format-logins.ts`).

## Environment variables consumed

None of its own `VITE_*` variables. The dev server reads, through `vite.shared.config.ts`:

| Variable                                     | Set by                     | Purpose                                       |
| -------------------------------------------- | -------------------------- | --------------------------------------------- |
| `DEV_PROXY_TARGET`, `DEV_PROXY_ACCESS_TOKEN` | `pnpm dev:web:staging`     | send `/api` to staging through Access         |
| `DEV_OPS_TARGET`, `DEV_OPS_TOKEN`            | `pnpm dev:web:staging dev` | send `/ops/v1` to staging with a GitHub token |

See [`docs/env-reference.md`](../../docs/env-reference.md).

## Testing notes

Vitest + React Testing Library, jsdom environment (repo-wide convention — see
[CONTRIBUTING.md](../../CONTRIBUTING.md#test-dom-environment)). `src/App.test.tsx` drives the page
with the two service modules (`opsService`, `signInService`) mocked; the pure logic in `src/utils`
(which login signs in to which app, which delete command undoes which recipe, turning catalog
fields into a request) has its own tests. Nothing here exercises a real ops service or gateway.

## Ownership

See [.github/CODEOWNERS](../../.github/CODEOWNERS) for the current owner of `/apps/`.
