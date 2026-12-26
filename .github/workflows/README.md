# CI/CD Workflows

Reference for the GitHub Actions workflows in this directory: what each one does, which checks gate merge, and how deploys are triggered.

## Workflow Files

| File                       | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ci.yml`                   | Main CI pipeline: workspace-drift and drift guards, change detection, frontend / library / package / service tests, Pact contract tests, dev-auth guard, Playwright E2E.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `onboarding-smoke.yml`     | Nightly, manual, and on changes to onboarding-critical files: exercises the documented `pnpm bootstrap` path on a clean checkout (ADS-951 / ADS-1110).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `quality.yml`              | Advisory dependency health — `pnpm outdated -r` (non-blocking, reported to the job summary) and `pnpm list -r --depth 0` (duplicate detection, `continue-on-error`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `security.yml`             | Dependency vulnerability audit via `node scripts/audit-bulk.mjs`, plus a weekly scheduled scan.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `codeql.yml`               | GitHub CodeQL static analysis for JavaScript / TypeScript (ADS-498).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `docker.yml`               | Builds the gateway / service and per-app Docker images, then tests the docker-compose stack.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `lib-test-guard.yml`       | Fails when any `lib.*` package has zero test files (ADS-186 / ADS-328 safety net).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `schema-equivalence.yml`   | Applies every service's migrations against a fresh Postgres and asserts they apply cleanly and idempotently, then replays new migrations against seeded data; also runs the ADR 0008 migration back-compat lint. Post-monolith replacement for the old Sequelize-vs-migration comparison; the `(migrate vs sync)` job name is kept for branch-protection matching.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `ship.yml`                 | Deploys through ideaSquared/shipper: shipper's gate, then `deploy.yml`, then `cut-release.yml` (staging), then shipper's Discord report. Staging runs automatically on every push to `main`, after it has run CI and Docker on that commit; production is manual only, via `ship deploy ads production`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `deploy.yml`               | Manual deploy to staging or production via GHCR + SSH. Ships compose/nginx/observability config on every run, rolls images out in gRPC call order with a `/health/ready` gate per tier and rolls back a failed image with its changed callers (`scripts/deploy-plan.mjs`, `scripts/deploy-rollout.sh`), and fails a production run if observability is off (ADS-1307/1308/1312). Frontend images are baked per environment and tagged `app-*:<sha>-<environment>`; backend images use the bare `<sha>`. It does not rebuild what is already published: per image, `scripts/image-keys.mjs resolve` reuses this commit's tag, or else an earlier image with the same content key (unchanged inputs), when its signature passes the same cosign check as `verify-images`; only the rest are built, in parallel through `docker-bake.hcl` with the GHA layer cache, then signed and tagged `ck-<key>`. |
| `rollback.yml`             | Manual rollback to a previously published GHCR image SHA (frontend images are looked up as `<sha>-<environment>` and the run fails if that environment never built them). At parity with `deploy.yml` (ADS-1311): same shipped config, secrets, overlays, and full-fleet health gate.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `release.yml`              | Builds and pushes production Docker images (gateway + 11 services + 3 apps) to Docker Hub for each release `cut-release.yml` makes, manual `v*` tag pushes, and successful CI runs to `main`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `cut-release.yml`          | Called by `ship.yml` after every successful staging deploy, or by hand: tags the commit with the next semantic version, publishes the GitHub Release, then dispatches `release.yml` on the new tag.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `storybook.yml`            | Builds and deploys `lib.components` Storybook to GitHub Pages.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `labeler.yml`              | Auto-labels pull requests using `.github/labeler.yml` rules.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `sync-labels.yml`          | Syncs `.github/labels.yml` to the repository's label set on changes to `main`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `backup.yml`               | Nightly Postgres + uploads + NATS JetStream snapshot to S3 (ADS-811 / ADS-1239 / ADS-1325). Runs in the `backups` GitHub environment (ADS-1305) — **the maintainer must create this environment (Settings → Environments → New environment → `backups`, no required reviewers) and copy the `NETCUP_HOST` / `NETCUP_SSH_KEY` / `NETCUP_HOST_FINGERPRINT` secrets into it**; a schedule-triggered job entering a reviewer-gated environment like `production` would wait for approval and expire.                                                                                                                                                                                                                                                                                                                                                                                                    |
| `backup-restore-drill.yml` | Automated restore-verification drill (Postgres + uploads) against the latest backup (ADS-1240 / ADS-1325 / ADR 0007). Also runs in the `backups` environment (ADS-1305) so it reads the same secrets — **the maintainer must additionally copy the `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` read-only S3 secrets into `backups`** (this job runs on a GitHub-hosted runner with no host to borrow the SSH-based credentials from). Both this workflow and `backup.yml` send a signed alert to ideasquared-bot's `/alert` endpoint (optional `ALERT_SECRET` secret, via `scripts/send-alert.sh`) and open/update a `backup-failure`-labelled GitHub issue on failure (ADS-1324) — the alert is skipped quietly if `ALERT_SECRET` is unset.                                                                                                                                                      |
| `dependency-graph.yml`     | Publishes `docs/dependency-graph.html` and the per-`lib.*` consumer docs on push to `main` (ADS-957).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `docs-freshness.yml`       | Nightly docs-freshness report — broken internal links and docs untouched for 12+ months (ADS-954).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `uptime.yml`               | Manual only until production launches (the 10-minute schedule is commented out in the file); requests the production frontends and the gateway's `/health` from a GitHub runner; a URL that does not return 200 fails the job and sends a critical Discord alert through ideasquared-bot (`ALERT_SECRET`) (VPS-28).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `stale-overrides.yml`      | Fails when a security entry in `pnpm.overrides` is no longer needed: every consumer's own range already resolves a patched version (ADS-1112). Runs on dependency PRs/pushes and weekly.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

## Workflow Overview

### CI Workflow (`ci.yml`)

Main continuous integration pipeline, runs on every pull request to `main` / `develop`, on pushes to `develop`, and on `main` once per deploy: `ship.yml` starts it (`workflow_dispatch`) on the commit it is about to deploy, instead of every push to `main` running it (see [Deploying](#deploying)).

The `ci-required` aggregator job fans in fourteen jobs (`workspace-drift`, `commit-lint`, `changes`, `build-libs`, `test-frontend`, `test-libs`, `test-packages`, `test-services`, `test-contracts`, `dev-auth-guard`, `test-e2e-shard`, `test-e2e`, `test-e2e-smoke`, `validate-observability-config`) and is the single required status check for branch protection — see [Branch Protection](#branch-protection). The per-job breakdown lives in [CONTRIBUTING.md → Full CI matrix](../../CONTRIBUTING.md#before-opening-a-pr).

**E2E strategy** (ADS-386 / ADS-419, smoke gate ADS-1242 / ADS-1321):

The full Playwright suite (`test-e2e`) is **opt-in on pull requests** — the
full docker-stack build plus Playwright run is too slow to pay on every push
during development. It runs when:

- **PR labelled `run-e2e`**: opt in when the branch is ready. Adding the label
  re-triggers CI (the `pull_request: labeled` event), so no extra push is needed.
- **Merge queue** (`merge_group`): before a PR that reaches the stack can land.
- **Manual dispatch** (`workflow_dispatch`), which is how `ship.yml` runs it on
  `main`: the integration gate before every deploy.

On any other PR `test-e2e` is **skipped**, which the `ci-required` aggregator
treats as success — so the full suite never blocks an in-progress PR. In its
place, the `test-e2e-smoke` job runs the `@smoke` critical-path subset
automatically on PRs touching app/service code (unless labelled `run-e2e`,
since the full suite already covers those journeys). **Unlike the full
suite, `test-e2e-smoke` IS in `ci-required`'s needs (ADS-1321 / P1-15)** — a
smoke failure blocks merge, closing the gap where any of the headline
journeys (auth, adoption application, chat, gateway login) could regress and
merge green. Run `pnpm e2e:isolated` locally for the same subset on the same stack.

The full suite is **sharded four ways**: the `test-e2e-shard` matrix job runs
`playwright test --shard=i/4` on four runners, each booting its own isolated
stack, and the `test-e2e` job (still named **E2E Tests (Playwright)**) fans
them in. It merges the shards' blob reports into one HTML report (artifact
`e2e-playwright-report-merged`; each shard's traces and `docker-compose.log`
are in `e2e-playwright-report-shard-<i>`) and fails unless every shard passed.
Neither the shards nor the smoke job waits for `test-frontend` /
`test-services`: they start as soon as `changes` has classified the run, and a
unit failure still blocks merge and deploy through `ci-required`.

Both e2e jobs run through the `e2e-suite` composite action against an **isolated, throwaway stack** (`docker-compose.e2e.yml`, compose project `ads-e2e`, apps on 13000-13002, gateway on 14000), driven by `scripts/e2e-isolated.mjs`: the same overlay and script a developer runs with `pnpm e2e:isolated`. The action pulls the one shared dev image from GHCR by the content key of its install inputs (`dev:deps-<key>`, `scripts/dev-image-key.mjs`, published by `docker.yml`'s `build-dev-image` on non-PR runs); when that tag is missing or unreadable (a change to the lockfile, a manifest or `Dockerfile.dev`, or a fork) it builds the image instead (`docker buildx bake`, reading `build-dev-image`'s gha cache scope `dev-image`, never writing it). Then the script generates fresh secrets, builds the `lib.*` packages on the host and boots the stack (the dev override's Vite dev servers on the e2e ports; no nginx, observability or ClamAV), seeds personas through the API, runs Playwright and tears down with `down -v` (the action also runs `--down` in an `always()` step). `test-e2e-smoke` runs the default `@smoke` subset; every `test-e2e-shard` passes `--full`, which also starts a second gateway with **production** rate limits for `e2e/tests/gateway-limits` (the main e2e gateway lifts its limits, so the limiter itself would otherwise go untested), so that spec runs in whichever shard Playwright assigns it. Details: [docs/DOCKER.md](../../docs/DOCKER.md#reproducing-ci-e2e-locally).

**Coverage & timing report (ADS-947)**: after `test-frontend`/`test-libs`/`test-packages`/`test-services` finish, the `coverage-report` job posts a single sticky comment on the PR with per-package coverage delta vs `main` (only packages whose coverage changed) and this run's job timings — see `.github/actions/coverage-report`. It's purely informational (`continue-on-error: true`, not in `ci-required`'s needs) and degrades gracefully on forks, where the default `GITHUB_TOKEN` is read-only. The `main` baseline it diffs against is a `coverage-baseline` workflow artifact (30-day retention) written on each push to `main`, not a cache entry: the repo cache quota is dominated by buildkit blobs and evicted the baseline. Until a `main` run has uploaded one, every row shows as "(new)".

**Observability config validation (ADS-1324)**: the `validate-observability-config` job runs the real `promtool`/`amtool` binaries (via the same digest-pinned `prom/prometheus` / `prom/alertmanager` images the self-hosted observability stack itself runs) against the committed Prometheus rules (`infra/prometheus/rules/*.yml`), Prometheus config (`observability/prometheus/prometheus.yml`), and Alertmanager config (`observability/alertmanager/alertmanager.yml`). Path-filtered to those directories; in `ci-required`'s needs.

### Security Workflow (`security.yml`)

A single `dependency-audit` job that runs `node scripts/audit-bulk.mjs`. `pnpm audit` itself is unusable here — it calls npm's retired quick-audit endpoint, which returns HTTP 410 on every request — so the script queries npm's supported bulk advisory endpoint against the versions in `pnpm-lock.yaml`, sends all advisories to the job summary, and fails the job on high/critical (ADS-387 / ADS-903).

CodeQL static analysis lives in a separate workflow (`codeql.yml`), not here. There is no dependency-review step in this repo.

**Triggers**: push / PR touching source or lockfiles, a weekly schedule (Monday 06:00 UTC), and manual dispatch.

### Docker Workflow (`docker.yml`)

Container build validation and pre-deploy production-image gate.

- **Pull request, push to develop, and `main` before every deploy** (ADS-1314, ADS-1400): the workflow triggers on every PR (and push to `develop`) with no trigger-level `paths:` filter, and `ship.yml` starts it on `main` (`workflow_dispatch`) for the commit it is about to deploy. A `changes` job (`dorny/paths-filter`) scopes the image jobs to the same broad source path set (`apps/**`, `packages/**`, `services/**`, `package.json`, `pnpm-lock.yaml`, plus Dockerfiles/compose/`.dockerignore`, the root build inputs the Dockerfiles consume (`pnpm-workspace.yaml`, `.npmrc`, `turbo.json`, `tsconfig*.json`), `docs/legal/**` and `docker.yml` itself); a PR touching none of them (docs, scripts, other `.github/` files, e2e, …) skips every image job. A source-only PR used to be covered only by `ci.yml`'s `test-e2e`, but that brings up **development**-target images, so a regression that only manifests in the **production** target (e.g. a config-validation path gated on `NODE_ENV=production`) had no pre-merge signal. Both events build development images and production images + the Trivy vulnerability scan (services always; apps' production build stays push-only — `ci.yml`'s `test-frontend` matrix already exercises the equivalent `tsc && vite build`, and Trivy already scans the service images every trigger). On a PR each matrix entry also checks its own inputs: a service builds (dev + prod + scan) only when its directory, a shared package services use, `Dockerfile.service` or a root build input changed (ADS-1357), an app builds only when its directory, a `lib.*` package, `Dockerfile.app` or a root build input changed, and `build-dev-image` runs only when `Dockerfile.dev`'s install inputs (manifests, lockfile, any workspace `package.json`) changed; pushes build everything the `docker` filter covers.
- **`prod-image-smoke`** (ADS-1314 / P1-8; check run `Production Image Smoke (boot)`, surfaced as the required check by the gate job below): the only job that actually boots production images. Builds all 15 `production` images from `docker-bake.hcl` (`load: true`, never pushed) and runs `scripts/smoke-prod.sh --no-build`, which lays out the host directories the way `deploy.yml` ships them and boots the **full** production stack: `docker-compose.prod.yml` as shipped (plus `docker-compose.ci-smoke.yml`, which only swaps the email provider), the per-stack nginx, and the edge gateway (`deploy/gateway`) with a self-signed certificate. Secrets come from the same `scripts/deploy-secrets.sh` a deploy runs and readiness from the same `scripts/wait-for-services.sh` gate; it then checks real routes through HTTPS (all three sites, API readiness, legal terms, auth routes, `/uploads/` routing and the `/uploads/documents/` deny, an absent stack failing alone, HSTS). Developers run the same test with `pnpm smoke:prod`. The override used to restore database/redis capabilities and tmpfs mounts the real compose lacked, which hid that the production stack could not start at all — keep it to settings a test run genuinely cannot have.
- **`prod-image-smoke-gate`** (ADS-1400, the **required check**, reported as `Production Image Smoke`): always runs, so the required context reports on every PR instead of sitting at "Expected — waiting for status" on PRs that touch no image path (the same pattern as `schema-equivalence.yml`). It passes when the boot job succeeded or was skipped, and fails if change detection errored or the boot job failed or was cancelled. Its name must stay byte-identical to the ruleset context in `.github/rulesets/main-required-checks.json`; the boot job is named `Production Image Smoke (boot)` so only the gate carries that name.
- **`publish-images`** (build once, deploy many; runs on `main` only): after `prod-image-smoke` passes and `build-apps`/`build-services` did not fail (a skipped build job, for a commit that changes no image input, is fine), pushes the release images to GHCR (`ghcr.io/ideasquared/adopt-dont-shop`, the registry `deploy.yml` pulls from), image by image: one whose content key (`scripts/image-keys.mjs`: the git object ids of everything its Dockerfile reads, frontend build args, and the ISO week) matches an earlier signed image is copied from it by digest; a changed service the smoke job built is promoted from its candidate tag; the rest are built through `docker-bake.hcl`. Each pushed image is signed by digest with cosign keyless OIDC, the same scheme `deploy.yml` uses, then tagged `ck-<key>` for later commits to reuse. The 12 service images are tagged `service-<name>:<sha>`; the 3 frontend images are tagged `app-<name>:<sha>-staging` and baked with the `staging-vars` GitHub Environment's `VITE_*` variables and the Sentry settings, so the job declares `environment: staging-vars` (no required reviewers). Production frontends differ (`production-vars`), so `deploy.yml` still builds those. Permissions are `contents: read`, `packages: write` and `id-token: write` on this job only; the workflow default stays `contents: read`. PR runs never push. `deploy.yml` builds from the same `release-app-*` targets, so the build args live in one place.

The previous `test-compose` job (a container `/health` probe) was removed; `ci.yml`'s `test-e2e` brings up the isolated e2e stack (development image, Vite dev servers on the e2e ports) and `prod-image-smoke` above now covers the production-target gap that left.

### Release Workflow (`release.yml`)

Builds and publishes production Docker images.

- Builds and pushes the gateway + 11 service images (`service-gateway`, `service-auth`, …, `service-ops`) to Docker Hub (`paragonjenko/adoptdontshop`).
- Builds and pushes per-app frontend images (`app.client`, `app.admin`, `app.rescue`) to Docker Hub.
- Tags images with semver and `:latest` (stable tags only, when the ref is a `v*` tag), branch name, and commit SHA.
- Gives every image build its own GHA cache scope (`service-<name>`, `app-<name>`), matching `docker.yml`.
- Signs each pushed image by digest with cosign keyless OIDC (ADS-1322), the same signing scheme `deploy.yml` uses for its GHCR images (ADS-673) — this set was previously unsigned.

This workflow **publishes images only — it does not deploy.** GitHub Releases themselves are produced by `cut-release.yml`; deploys are driven separately by `deploy.yml` (see [Deploying](#deploying)).

**Triggers**: `workflow_dispatch` on a `v*` tag (what `cut-release.yml` does), a `v*` tag pushed by hand, completion of a successful CI run on `main` (`workflow_run`, branch and SHA tags only), and manual dispatch of any ref.

The tag `cut-release.yml` creates uses the default `GITHUB_TOKEN`, and GitHub does not start workflow runs for events that token causes, so the tag push alone never fires `release.yml` (ADS-1430). Its `publish-images` job runs `gh workflow run release.yml --ref <tag>` instead (`workflow_dispatch` is exempt from that safeguard; the job needs `actions: write`). `github.ref` is then the tag, so the semver and `:latest` tags are emitted as for a tag push. This needs no PAT or GitHub App secret; if `cut-release.yml` is ever given one, remove that job or releases will publish twice.

A `guard` job protects the `workflow_run` trigger (ADS-1013). `workflow_run` is privileged — it runs with this repo's secrets even when the triggering CI run came from a fork PR, and its `branches: [main]` filter only matches the head branch _name_ (trivially spoofable from a fork). The `guard` job additionally requires the triggering run's event to be `push` from this repository before any secret-bearing build job can run.

### Quality Workflow (`quality.yml`)

A single advisory `dependency-check` job. It runs `pnpm outdated -r` (reported to the job summary; made non-blocking with `|| true` under `if: always()` — deliberately not `continue-on-error`, which on its own hid the signal) and `pnpm list -r --depth 0` (duplicate detection, `continue-on-error: true`) — neither ever fails the build (ADS-387 / ADS-903). It does not run type-check, formatting, lint, or build; those live in `ci.yml`.

**Triggers**: push / PR touching source or lockfiles, and manual dispatch.

---

## Composite actions used by `ci.yml` (ADS-953)

`ci.yml`'s test jobs repeated the same checkout → setup-workspace → restore
lib-dist → run-turbo-filter preamble. That's now centralised in
`.github/actions/`, one edit point per contract change:

| Action               | Used by                                                        | Purpose                                                                                                                                         |
| -------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `setup-workspace`    | `checkout-and-setup`, `e2e-suite`                              | Install Node + pnpm (Corepack), cache the pnpm store, install workspace deps.                                                                   |
| `checkout-and-setup` | `build-libs`, `run-package-tests`, `test-contracts`            | Checkout + `setup-workspace`, plus an optional restore of the `packages/lib.*/dist` cache populated by `build-libs`.                            |
| `run-package-tests`  | `test-frontend`, `test-libs`, `test-packages`, `test-services` | `checkout-and-setup` + lint/test(:coverage)/type-check via Turbo (and, for frontend apps, a `pnpm build` step), then uploads the junit results. |
| `e2e-suite`          | `test-e2e`, `test-e2e-smoke`                                   | The Playwright E2E body: shared dev image build, isolated `ads-e2e` stack boot via `scripts/e2e-isolated.mjs`, suite run, teardown.             |
| `dev-auth-guard`     | `dev-auth-guard`                                               | Scans production source for ungated dev-auth bypass patterns.                                                                                   |
| `coverage-report`    | `coverage-report`                                              | ADS-947: posts/updates a sticky PR comment with per-package coverage delta vs `main` and this run's job timings.                                |

These are composite actions, not `workflow_call` reusable workflows: a job
that calls a reusable workflow gets its status-check name prefixed with the
caller job's name (`<caller> / <callee>`), which would silently rename every
check in this file. Composite actions splice their steps into the _same_
job, so job names, `needs:`, and `if:` gating are unchanged — required for
`ci-required` and the branch-protection checks in this repo to keep working
across the refactor.

## Performance optimizations

- **Concurrency control**: cancels old runs when new commits are pushed.
- **Matrix builds**: parallel execution for the three frontend apps.
- **Lib dist caching (ADS-390 / ADS-909)**: the `build-libs` job caches compiled `lib.*/dist` via `actions/cache@v6.1.0` (pinned by SHA in `ci.yml`), keyed on the lib sources, manifests, tsconfig files and the root lockfile. On a cache hit the build step is skipped; on a miss the libs are compiled and the cache is saved. Downstream jobs (`test-services`, `test-frontend`, `test-libs`, `test-packages`, `test-contracts`) **restore this same cache entry** via `.github/actions/checkout-and-setup` — there is no separate upload/download-artifact step. `test-e2e` builds the shared dev image itself (`e2e-suite` action) and does not consume the cache.
- **pnpm store caching**: the `setup-workspace` composite action installs pnpm via Corepack and caches the pnpm store (keyed on `pnpm-lock.yaml`) between runs.
- **Docker layer caching**: BuildKit layer cache in `docker.yml` for image rebuilds.
- **Path filters**: heavy jobs only run when relevant files change.

---

## Setup Requirements

### Required Secrets

For release and deploy workflows to function fully, add these secrets to your repository:

```bash
# Docker Hub — release.yml pushes production images here
DOCKER_USERNAME=your-docker-username
DOCKER_PASSWORD=your-docker-password

# Deploy / rollback — netcup host accessed over SSH; gateway + service images pulled from GHCR
NETCUP_HOST=your-server-hostname
NETCUP_SSH_KEY=your-private-ssh-key
NETCUP_HOST_FINGERPRINT=ssh-host-key-fingerprint  # read ON the host via the provider console: ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
GHCR_TOKEN=read-only-personal-access-token         # scope: read:packages
```

`deploy.yml` and `rollback.yml` also pass through application secrets (`JWT_SECRET`, `JWT_REFRESH_SECRET`, `ENCRYPTION_KEY`, `UPLOAD_SIGNING_SECRET`, `DB_PASSWORD`, `PRINCIPAL_SIGNING_KEY`, `NATS_AUTH_TOKEN` — ADS-1311 fixed `rollback.yml` never forwarding the last one) as repository secrets, materialised into `secrets/<name>` file-mounts on the host. `deploy.yml`'s frontend build steps additionally read an optional `SENTRY_AUTH_TOKEN` build secret (ADS-1319) and, for `VITE_API_BASE_URL`/`VITE_WS_BASE_URL`/`VITE_SENTRY_DSN`/`VITE_STATSIG_CLIENT_KEY`, environment-scoped `staging-vars`/`production-vars` GitHub Environment variables (ADS-1318). An optional `ALERT_SECRET` secret enables deploy failure alerts through ideasquared-bot (ADS-1324).

### Branch Protection

We use the **aggregator (merge-gate) pattern**: branch protection points at a
single `CI Required` job in `ci.yml` that fans-in to every regression-blocking
job. Renaming or adding a job under that fan-in doesn't require touching the
ruleset.

The ruleset itself lives in the repo at
`.github/rulesets/main-required-checks.json` and is imported via
**Settings → Rules → Rulesets → New ruleset → Import a ruleset**.

Four required status checks on `main`:

| Check                                  | Source workflow          | Why required                                                                                                                                                                                                                                             |
| -------------------------------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CI Required`                          | `ci.yml`                 | Aggregates workspace-drift, commit-lint, build-libs, backend/frontend/library/package tests (with coverage gates), contract tests, dev-auth-guard, E2E, **E2E Smoke** (ADS-1321), and observability-config validation (ADS-1324).                        |
| `Verify every lib.* package has tests` | `lib-test-guard.yml`     | Deterministic script; always runs; prevents `--passWithNoTests` regressions (ADS-186 / ADS-328).                                                                                                                                                         |
| `Schema Equivalence (migrate vs sync)` | `schema-equivalence.yml` | Every service's migrations apply cleanly and idempotently against a fresh Postgres, and new ones replay against seeded data. The heavy job is path-filtered to migration/schema code; this gate job always reports. Required to block broken migrations. |
| `Production Image Smoke`               | `docker.yml`             | ADS-1314: boots the full production stack (all 15 `production` images, prod compose, per-stack nginx, TLS edge gateway) and checks real routes through HTTPS — same as `pnpm smoke:prod` locally.                                                        |

#### Merge queue

Pull requests reach `main` through GitHub's merge queue (the `merge_queue` rule
in the ruleset). "Merge when ready" puts a PR in the queue; GitHub builds a
temporary branch of `main` plus every PR ahead of it plus this one, runs the
four required checks on that commit (the `merge_group` event), and squash-merges
when they pass. Up to five PRs are tested at once and merged together, so a batch
lands on `main` as one push and `ship.yml` deploys it once.

- The queue tests what will land, so a PR does not have to be updated with
  `main` first: `strict_required_status_checks_policy` is `false` (it was `true`
  under ADS-1316, when checks on the PR branch were the only gate).
- A queue run does what a default pull request run does:
  path-filtered unit, lint and contract jobs, and no image publish or cache
  write. The one difference is E2E: when the change reaches the stack, the
  queue runs the full suite instead of the `@smoke` subset, so a broken journey
  never lands on `main`. It takes about as long as the other queue jobs. The
  queue never boots the production images: `ship.yml` does that on the commit
  it deploys. `scripts/merge-queue-workflows.test.mjs` checks all of this.
- A PR whose queue run fails is removed from the queue and the PRs behind it are
  re-tested without it. Fix it and queue it again.
- Every workflow behind a required check must trigger on `merge_group`, or the
  queue waits for a check that never reports.

#### Why these (and not the others)

The set is filtered to **HIGH-accuracy, no-regression-allowed** signals:

- **Workspace drift, dev-auth-guard, lib-test-guard, schema-equivalence** —
  deterministic checks. No flake, no false positives.
- **Backend / Frontend / Library Tests** — coverage-thresholded in
  `vitest.config.ts`, so a behaviour regression fails the build directly.
- **E2E (Playwright)** — integration signal: runs in the merge queue, on `main`
  before every deploy (started by `ship.yml`), on PRs labelled `run-e2e`, and on
  manual dispatch; skipped (treated as success) on
  other PRs so it never blocks in-progress work. Retries are set to `1` in CI in
  `e2e/playwright.config.ts` to absorb browser/timing flake without hiding real
  breakage.
- **E2E Smoke (ADS-1321 / P1-15)** — the `@smoke` critical-path subset now
  blocks merge too (it was advisory-only before): any of the headline
  journeys (auth, adoption application, chat, gateway login) regressing could
  previously merge green. It runs on the same PRs the full suite would skip,
  so a PR gets a signal before it is queued.
- **Production Image Smoke (ADS-1314 / P1-8)** — the only check that boots the
  actual `production`-target images (E2E only exercises `development`-target
  images); catches config-validation-at-boot and missing-file-in-image classes
  of bug that a dev-target stack can't surface. The boot job itself only runs
  on `main` before every deploy (started by `ship.yml`), PRs touching the files the smoke test itself builds and
  boots (the `deploy` paths filter in `docker.yml`),
  PRs labelled `run-smoke`, and manual dispatch; otherwise the gate reports it
  green. `deploy.yml` then requires it to have passed on the commit being
  deployed, and `prod-image-smoke-notify` sends an alert through ideasquared-bot
  when the smoke test fails, or is cancelled outside a pull request run (`ALERT_SECRET`).
  A cancelled PR run is one a newer run for the same PR superseded, so it is not an alert.

Intentionally **not** required:

- `Detect Changes` — pure metadata helper, not a regression signal.
- `Quality` (dependency check) — advisory only (neither step can fail the job).
- `Security` (dependency audit) — fails on new external CVEs unrelated to the PR.
- `CodeQL` — possible false positives; runs weekly anyway for drift detection.
- `Storybook`, `Release`, `Cut Release`, `Deploy`, `Rollback`, `Labeler`,
  `Sync Labels` — publishing or housekeeping; not PR gates.

#### How `CI Required` handles path-filtered jobs

The aggregator runs with `if: always()` and only fails when a needed job's
`result` is `failure` or `cancelled`. A job that is `skipped` because its
path filter didn't match is treated as success — so a PR touching only
`app.admin/` doesn't get blocked by a skipped backend job.

#### Updating the ruleset

If you add a new HIGH-accuracy regression-blocking job, the preferred path is
to add it as a `needs:` entry on `ci-required` in `ci.yml` so it rolls up into
the existing required check. Only add a new entry to the ruleset JSON if the
job lives in a _separate_ workflow file (as `lib-test-guard` and
`schema-equivalence` do), and give that workflow a `merge_group` trigger.

GitHub does not read the JSON: after changing it, re-import it (or edit the live
ruleset to match) under **Settings → Rules → Rulesets**.

---

## Usage Examples

### Running Tests Locally

```bash
# Everything (Turbo-filtered)
pnpm test
pnpm lint
pnpm type-check

# One package only
pnpm exec turbo test --filter=@adopt-dont-shop/service.gateway
pnpm exec turbo test --filter=@adopt-dont-shop/app.admin
```

### Deploying

Deploys go through [ideaSquared/shipper](https://github.com/ideaSquared/shipper) (`ship.yaml`, `ship.yml`):

- **Staging** deploys automatically on every push to `main`. The run first verifies the commit it
  deploys: `ship.yml`'s `target` job starts CI (with the full E2E suite), Docker (the production
  image smoke test `deploy.yml` requires, and the image publish), Schema Equivalence and Lib Test
  Guard on `main`'s head and waits for all four (`scripts/ship-verify.mjs`). One deploy runs and one
  waits; a newer push replaces the waiting one (GitHub shows it as cancelled), so merges that land
  during a deploy share the next one and the heavy checks run once per deploy, not once per merge.
  CI and Docker are given the commit live on staging as `base` and verify what merged since it, so a
  range that cannot reach the stack (docs only, say) skips the E2E suite, the image builds and the
  stack boot. If a check fails, nothing deploys: fix `main` (or re-run the failed workflow), then
  re-run Ship.
- **Production** is manual only, always: nothing deploys it from a push or a schedule. It takes a
  commit only once it is live on staging: `ship deploy ads production`. That runs
  `ship.yml`, which runs shipper's gate, then `deploy.yml` (its own CI and production-smoke gates,
  the production approval, images, cosign, SSH and health gate, all unchanged), then shipper's
  Discord report, which also updates the `#ship-status` board.
- `deploy.yml` lists every image's result (`deployed`, `skipped`, `rolled-back` or `failed`) in the
  run summary and as its `components` output, a JSON array (`scripts/deploy-components.mjs`).
  `ship.yml` passes that list to shipper's report, so the Discord message names every image by
  status.
- `ship status ads` shows what is live where; `ship rollback ads <env>` runs `rollback.yml`, which ends with the same
  Discord report, naming the commit it put back.
- Install the command with `pnpm add -g github:ideaSquared/shipper`.

`ship.yml` and `rollback.yml` pin shipper's reusable workflows to a commit SHA, like every other action here; bump
the SHA and `shipper-ref` together to take a newer shipper (`pnpm check:shipper-pins` fails CI
when they disagree).

The emergency bypasses (`skip_ci_check`, `skip_cosign_verify`, `allow_blind_deploy`) are only on
`deploy.yml`'s own Run workflow form, where they are audited; `ship.yml` cannot pass them.

A deploy no longer rebuilds images that `docker.yml` has already built for the commit. `docker.yml`'s
`publish-images` job pushes the signed service images (`<sha>`) and staging frontend images
(`<sha>-staging`) for every commit `ship.yml` verifies, and `deploy.yml` checks GHCR first and builds only what is
missing, so a staging deploy from `ship.yml` builds nothing. It still builds the production frontends
(their `VITE_*` values come from `production-vars`) and anything a manual run of an old SHA is
missing. `verify-images` checks every image's cosign signature either way. Before this change a staging
deploy rebuilt all 15 images, roughly the whole `build-and-push` job (up to its 60-minute limit); now
the service images and staging frontends come from the shared GHA cache in `publish-images`, which
`ship.yml` waits for as part of Docker, so only the first build is paid for.

`release.yml` only publishes images. `deploy.yml` can still be run directly, driven by the repo-root `Makefile`:

```bash
make staging                                          # deploy main to staging
make prod                                             # deploy main to production (requires GitHub environment approval)

# Or dispatch the deploy workflow directly:
gh workflow run deploy.yml -f environment=staging
```

See the [README Deployment section](../../README.md#deployment) and `docs/operations/deploy.md` for the full operator runbook.

### Creating a Release

Releases are automatic: every commit that goes live on staging gets the next version (`ship.yml` calls `cut-release.yml`). Merges that share a deploy share a version. To release by hand, for example the first beta, run **Actions → Cut Release → Run workflow**, or:

```bash
gh workflow run cut-release.yml                     # alpha, the stage ADS is in
gh workflow run cut-release.yml -f channel=beta     # or stable
```

`cut-release.yml` tags the commit with the next version, publishes a GitHub Release listing the merged pull requests, and dispatches `release.yml` on the tag, which publishes the semver images (and `:latest`, for a stable release) to Docker Hub. It does not deploy, and running it again with nothing new merged does nothing.

`scripts/release.mjs` picks the version from the commits since the last stable `v*` tag: a `!` or `BREAKING CHANGE:` footer is a major, any `feat` is a minor, anything else is a patch. The first version is `1.0.0`.

Pre-releases count towards that next stable version: `v1.0.0-alpha.1`, `v1.0.0-beta.1`, `v1.0.0-beta.2`, then `v1.0.0`. ADS is in alpha, so until the first stable release every version is `v1.0.0-alpha.N` whatever was merged; the major, minor and patch rules show from `v1.0.0` on. When ADS moves to beta or launches, change both `channel` defaults in `cut-release.yml`. GitHub marks alpha and beta releases as pre-releases.

The git tag is the version; the `version` fields in `package.json` files are not used. To preview it, run `git fetch --tags && node scripts/release.mjs alpha --dry-run`.

Hotfix or recovery without `cut-release.yml`: push the tag by hand (`git tag v1.0.1 && git push origin v1.0.1`) or run `gh workflow run release.yml --ref v1.0.1`.

---

## Action pinning policy (ADS-539)

Every `uses:` entry in this directory MUST reference a 40-character commit
SHA, not a floating tag like `@v4`. A human-readable comment with the
release version goes next to the SHA so the line is greppable:

```yaml
- uses: actions/checkout@9c091bb21b7c1c1d1991bb908d89e4e9dddfe3e0 # v7.0.0
```

### Why

GitHub Actions tags are mutable. A malicious force-push to a third-party
tag — or upstream account compromise (tj-actions/changed-files, 2025) —
immediately exfiltrates every secret available to the job. SHA pinning
makes the action contents tamper-evident and surfaces upstream changes
through Dependabot rather than via silent re-resolution at run time.

### Highest-risk actions

These actions see production secrets and must be reviewed especially
carefully on every bump:

| Action                   | Where used                   | Secrets exposed                         |
| ------------------------ | ---------------------------- | --------------------------------------- |
| `appleboy/ssh-action`    | `deploy.yml`, `rollback.yml` | `NETCUP_SSH_KEY`, `NETCUP_HOST`         |
| `docker/login-action`    | `deploy.yml`, `docker.yml`   | `GHCR_TOKEN`                            |
| `github/codeql-action/*` | `codeql.yml`, `docker.yml`   | `GITHUB_TOKEN` (security-events: write) |
| `dorny/paths-filter`     | `ci.yml`, `docker.yml`       | `GITHUB_TOKEN`                          |

### Updating an action

Dependency PRs are raised by [Dependabot](../dependabot.yml). To review an
action bump:

1. Open the Dependabot PR for the action bump.
2. Verify the proposed SHA matches the tag on
   `https://github.com/<owner>/<repo>/releases/tag/v<version>`.
3. If the action is on the highest-risk table above, also read the
   release notes for any new entry-point/permission surface.
4. Merge.

### Adding a new action

Look up the SHA from the release page, then write:

```yaml
- uses: owner/repo@<full-40-char-SHA> # v<x.y.z>
```

Never copy a `@vN` reference from a Stack Overflow snippet without
resolving to a SHA first.
