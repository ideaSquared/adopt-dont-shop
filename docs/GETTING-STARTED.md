# Getting Started — Day 1

The ordered Day-1 path from `git clone` to a first PR-worthy change, for a new engineer. It is not the reference: the root [README](../README.md) says what the repo is, how to run it and where things live; this page only tells you what to do next. Every step links to the deeper doc.

## 1. Install prerequisites

See the README's [Prerequisites](../README.md#prerequisites): Node.js v24 (via `.nvmrc`), pnpm via Corepack, Docker Desktop, Git.

Using GitHub Codespaces or the devcontainer? It does steps 1-2 for you (with `--no-start`, so the stack is not running yet) — see [Devcontainer / Codespaces](../README.md#devcontainer--codespaces-zero-local-setup) and continue at step 3.

## 2. Bootstrap

```bash
git clone https://github.com/ideaSquared/adopt-dont-shop.git
cd adopt-dont-shop
pnpm bootstrap
```

What it does, step by step, is in the README's [Setup](../README.md#setup-3-steps). Two prompts matter:

- **Pre-push hook** — answer yes (recommended for your first month). Details: [CONTRIBUTING "Pre-push hook"](../CONTRIBUTING.md#pre-push-hook-ads-732--ads-905).
- **Start the development stack now?** — answer yes and the stack starts detached; skip step 3.

Expected: the run ends with `Setup Complete!` and, if you started the stack, `service.gateway is healthy.` followed by the app URLs.

## 3. Boot the stack

Only if you answered no in step 2 (or used the devcontainer):

```bash
pnpm docker:dev
```

First boot takes a few minutes (image build + `pnpm install` inside containers). Subsequent boots are fast. If anything looks stuck, jump to [step 10](#10-debugging) rather than guessing.

### Frontend only, against staging

For frontend work you can skip the stack entirely and run the apps against the staging backend:

```bash
pnpm dev:web:staging            # all four apps: client, admin, rescue and the test-data tool
pnpm dev:web:staging client     # one app: client, admin, rescue or dev
```

This needs no Docker. It needs [`cloudflared`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) installed and membership of the `AdoptDontShop` GitHub team: the first run opens a GitHub login in your browser, and the session lasts 24 hours. The test-data tool (`dev`) also needs the [GitHub CLI](https://cli.github.com/) logged in with the `read:org` scope (`gh auth login`). The apps are on the same URLs as in step 4; there is no local gateway on port 4000.

Staging data is shared, and staging has no seed personas. To get logins, open the test-data tool at http://localhost:3003: it creates demo accounts (an adopter, a rescue with its owner and pets, an admin, a moderator) and signs you in as any of them with one click. See [`apps/dev/README.md`](../apps/dev/README.md). A backend change must be merged and deployed to staging before the frontend that uses it can run this way; until then use `pnpm docker:dev`.

## 4. Verify it's running

| App                             | URL                                 |
| ------------------------------- | ----------------------------------- |
| Client (public adoption portal) | http://localhost:3000               |
| Admin (internal management)     | http://localhost:3001               |
| Rescue (rescue org portal)      | http://localhost:3002               |
| API gateway health check        | http://localhost:4000/health/simple |

All four should respond. The frontends can 502 for ~40 s after the containers report up — they wait on the gateway's health check (see [docs/DOCKER.md](./DOCKER.md)). Nginx on `http://localhost` is not started by `pnpm docker:dev`; it needs `--profile full`.

## 5. Log in with seed data

A fresh stack seeds itself on boot. Log in at http://localhost:3000 as `john.smith@gmail.com` / `DevPassword123!` (adopter), or use the admin / rescue personas from [docs/operations/dev-seed-data.md](./operations/dev-seed-data.md). That page also covers re-seeding (`pnpm db:seed`) and adding synthetic volume (`pnpm db:spam`).

## 6. Run the tests

```bash
pnpm test              # every package, no coverage thresholds
pnpm ci:local:quick    # ~30 s: format + lint + type-check (what the pre-push hook runs)
```

Expected: both exit 0. Before your first push, read [CONTRIBUTING "One-shot preflight"](../CONTRIBUTING.md#one-shot-preflight-recommended-before-pushing) — `pnpm ci:local` runs the full CI-equivalent set, including the coverage thresholds that plain `pnpm test` skips.

## 7. Tour the repo

Read the README's [Project Structure](../README.md#project-structure) for the top-level layout (`apps/`, `services/`, `packages/`), then [docs/dependency-graph.md](./dependency-graph.md) for how the layers (apps → `lib.*` → packages) may depend on each other.

## 8. Make your first change

Pick your track from [docs/README.md "Develop"](./README.md#develop):

- **Frontend** (an `apps/*` page or a `lib.*` component) — start with [docs/frontend/app-shell.md](./frontend/app-shell.md).
- **Backend** (a `services/*` gRPC handler, route, or migration) — start with [docs/backend/implementation-guide.md](./backend/implementation-guide.md). Writing a migration? [docs/backend/writing-migrations.md](./backend/writing-migrations.md). A whole new service? [docs/infrastructure/new-microservice.md](./infrastructure/new-microservice.md).
- **A new shared library** — `pnpm new-lib <name>` scaffolds it; see [scripts/templates/lib/common/README.md](../scripts/templates/lib/common/README.md).

Whatever you touch, this repo follows TDD ([CONTRIBUTING "TDD loop"](../CONTRIBUTING.md#tdd-loop)) — write the failing test first.

## 9. Open a PR

Follow [CONTRIBUTING.md](../CONTRIBUTING.md) for branch naming, Conventional Commits and the pre-PR checklist. The [PR template](../.github/pull_request_template.md) mirrors the most-failed CI checks — fill it in rather than deleting sections. Which CI jobs run, and when to add the `run-e2e` label, is in [.github/workflows/README.md](../.github/workflows/README.md).

## Ops CLI

`pnpm ops --help` runs allow-listed gRPC RPCs against an environment through `service-ops` (PII masked, writes preview first). In dev it is part of the stack (`http://127.0.0.1:4100`, no login); staging and prod need an SSH tunnel and GitHub login. See [`packages/ops-cli/README.md`](../packages/ops-cli/README.md), [ADR 0016](./adr/0016-developer-ops-cli.md) and the [admin runbook](./runbooks/ops-cli.md).

## 10. Debugging

[docs/runbooks/dev-stack-troubleshooting.md](./runbooks/dev-stack-troubleshooting.md) covers the dev stack's failure modes (migration failures, NATS races, nginx 502s, stale images, port conflicts, HMR). [docs/DOCKER.md "Troubleshooting"](./DOCKER.md#troubleshooting) has the per-tier `pnpm docker:logs:*` shortcuts, and [docs/backend/troubleshooting.md](./backend/troubleshooting.md) covers backend-specific failures.
