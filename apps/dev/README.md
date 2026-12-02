# @adopt-dont-shop/app.dev

## Purpose

A local-only tool for developers and testers. It runs the ops service's demo recipes (a full set
of logins, a rescue with pets, an adopter, an application at a chosen stage), shows the logins they
generate, signs the browser in as any of them with one click, and removes what it created. It works
against the local dev stack and against staging. It is never built into an image or deployed:
`docker-bake.hcl` and the deploy workflows list `client`, `admin` and `rescue` only.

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

One page (`src/App.tsx`): the recipe list, built from the ops catalog (`demo.create-*` commands,
so a new recipe appears without a UI change), and the list of what this browser created. That
list is kept in `localStorage` per environment, without passwords, which are shown once in a
recipe's result.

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
