# Production Deploy Runbook

> **Note:** there is no production environment yet. Only `staging` is offered by `ship.yaml`, `ship.yml`, `deploy.yml` and `rollback.yml`, and `make prod` is unavailable. Add `production` back to those four (and `requires: [staging]` in `ship.yaml`) when it exists; the production steps below describe that future state.

Authoritative procedure for cutting a normal production/staging release (audience: operators). One-time server, DNS, cert and GitHub environment/secret provisioning lives in [DEPLOYMENT-PLAN.md](../infrastructure/DEPLOYMENT-PLAN.md); an in-progress deploy that has gone wrong (health-gate failure, incident rollback) is handled by [runbooks/deploy-rollback.md](../runbooks/deploy-rollback.md). This document is the happy-path release procedure.

## Prerequisites

- One-time provisioning complete — see [DEPLOYMENT-PLAN.md](../infrastructure/DEPLOYMENT-PLAN.md): server + Docker, DNS, TLS, and the seven GitHub Actions repo secrets `deploy.yml` validates (`JWT_SECRET`, `JWT_REFRESH_SECRET`, `ENCRYPTION_KEY`, `UPLOAD_SIGNING_SECRET`, `DB_PASSWORD`, `PRINCIPAL_SIGNING_KEY`, `NATS_AUTH_TOKEN`).
- `GHCR_TOKEN` repository secret set to a PAT scoped **`read:packages` only** — the deploy and rollback workflows `docker pull` images with it (they FAIL fast on `write:packages`/`repo` scope). See [`docs/SECRETS-MANAGEMENT.md`](../SECRETS-MANAGEMENT.md#github-actions-repository-secrets). [ADS-671]
- `NATS_AUTH_TOKEN` repository secret set — required by both `deploy.yml` and `rollback.yml` to materialize `secrets/nats_auth_token` (ADS-1311).
- `SENTRY_AUTH_TOKEN` repository secret set (optional but recommended) — without it, frontend builds skip the sourcemap upload and log a loud warning; production stack traces in GlitchTip stay unsymbolicated (ADS-1319).
- `ALERT_SECRET` repository secret set (optional) — `deploy.yml` sends a signed alert to ideasquared-bot's `/alert` endpoint on any job failure. Skipped quietly when unset (ADS-1324).
- `staging-vars` / `production-vars` GitHub Environments created (Settings → Environments → New environment), **no** required reviewers, each carrying environment variables `VITE_API_BASE_URL`, `VITE_WS_BASE_URL`, `VITE_SENTRY_DSN`, `VITE_STATSIG_CLIENT_KEY` scoped to that target — otherwise the frontend build falls back to the single repository-level value for both environments (ADS-1318). See "Environment-scoped frontend build vars" below.
- `PROD_HOSTNAME` set as a plain key (not `${...}`) in `/opt/ads/production/.env`, e.g. `PROD_HOSTNAME=example.com` — `deploy.yml`/`rollback.yml` re-apply the `__PROD_HOSTNAME__` substitution into `nginx/nginx.prod.conf` from it on every run, now that the file is shipped fresh each time (ADS-1312).
- `gh` CLI authenticated (the `make` targets dispatch workflows through it).

## Environment-scoped frontend build vars (ADS-1318)

The frontend build step previously read `vars.VITE_API_BASE_URL` etc. with no `environment:` on the job, so staging and production images were baked with the **same** repository-level values — staging traffic and session replays landed in production Sentry/Statsig, and staging could point at the prod API.

`deploy.yml` now resolves these through a dedicated `resolve-frontend-vars` job scoped to an **unprotected** `<environment>-vars` GitHub Environment (`staging-vars` / `production-vars` — distinct from the approval-gated `staging`/`production`/`production-bypass` environments the `deploy` job itself pauses on). This lets the same variable name carry a different value per target without putting the production approval gate in front of the _build_ — reviewers still approve a fully built, signature-verified release, per the existing policy below.

Admin one-time setup: create `staging-vars` and `production-vars` environments with **no** required reviewers, and add environment variables under each:

| Variable                  | Purpose                                    |
| ------------------------- | ------------------------------------------ |
| `VITE_API_BASE_URL`       | Frontend API base URL for that environment |
| `VITE_WS_BASE_URL`        | Frontend WebSocket base URL                |
| `VITE_SENTRY_DSN`         | Sentry/GlitchTip DSN for that environment  |
| `VITE_STATSIG_CLIENT_KEY` | Statsig client key for that environment    |

Until both environments exist, `vars.*` falls back to the existing repository-level variable (unchanged behaviour) — nothing breaks if this is skipped, but staging and production keep sharing one value.

### Frontend image tags are per environment

Because the `VITE_*` values are baked in at build time, the same commit builds a _different_ `app-client` / `app-admin` / `app-rescue` bundle for staging than for production. Those three images are therefore tagged `<image>:<40-char-sha>-<environment>` (for example `app-client:<sha>-production`). `deploy.yml` builds, pushes, cosign-signs, verifies and pulls that tag, the automatic rollback restores the image's previous `<sha>-<environment>` tag, and `docker-compose.prod.yml` / `docker-compose.staging.yml` resolve `${APP_<NAME>_TAG:-${DEPLOY_SHA}}-production` / `-staging`. Staging and production runs of one SHA can no longer overwrite each other's frontend image, and a staging rollback never receives a production-baked bundle.

The `service-*` backend images bake nothing per environment and keep the bare `<sha>` tag. `APP_*_TAG` overrides (and `DEPLOY_SHA`) stay a bare 40-char SHA; the `-<environment>` suffix is appended by the compose file.

Frontend images pushed before this change exist only as `app-*:<sha>` and are never used again. The first deploy after the change built every image it needed itself, so it needed nothing from them. Rolling back (`rollback.yml`, a `tag_overrides` pin or the automatic rollback) to a SHA that was not built by an environment-qualified deploy **to that environment** has no frontend image to use: `rollback.yml` and `verify-images` fail before touching the host with an error naming the missing tag. `deploy.yml` cannot rebuild such a commit: it only runs from `main`, builds that run's own HEAD, and has no target-SHA input. Instead, roll back to a SHA that already has an environment-qualified frontend build (find one by listing the GHCR tags of `app-client`, e.g. `<sha>-production` on the package's versions page at `ghcr.io/ideasquared/adopt-dont-shop/app-client`, and pick a SHA whose `-<environment>` tag exists for all three `app-*` images), or push a new commit to `main` that restores the application code you want and deploy it with `deploy.yml`. The very first automatic rollback after this change cannot restore frontends from a pre-change last-known-good SHA for the same reason.

## Secret rotation

Rotate application secrets before the first production deploy and whenever one may be compromised. `pnpm validate:env` (`scripts/validate-env.ts`) enforces that five secrets — `JWT_SECRET`, `JWT_REFRESH_SECRET`, `SESSION_SECRET`, `ENCRYPTION_KEY`, `UPLOAD_SIGNING_SECRET` — are present, ≥32 chars, not placeholders, and distinct:

```bash
NODE_ENV=production pnpm validate:env -- --env-file=.env.prod   # non-zero exit = fix before deploying
```

Note the two validators check **different** sets: the local `validate:env` script covers the five above (including `SESSION_SECRET`), while `deploy.yml`'s "Validate required deploy secrets" step gates on the seven GitHub repo secrets listed under Prerequisites — which include `DB_PASSWORD` and `PRINCIPAL_SIGNING_KEY` (ADS-800) but **not** `SESSION_SECRET`. Provision both sets.

| Trigger                        | Action                                                                      |
| ------------------------------ | --------------------------------------------------------------------------- |
| Initial production launch      | Full rotation of all application secrets                                    |
| Quarterly (~every 90 days)     | Full rotation of all application secrets                                    |
| Suspected compromise           | Immediate rotation of affected secret(s); full rotation if scope is unclear |
| Team member off-boarding       | Rotate any secret the person had access to                                  |
| Staging value detected in prod | Immediate full rotation                                                     |

Full secret generation and provisioning steps: [DEPLOYMENT-PLAN.md](../infrastructure/DEPLOYMENT-PLAN.md).

## Image signing & verification

Images published by `.github/workflows/deploy.yml` are cosign-signed
(keyless OIDC) and verified before the deploy job runs. A deploy whose
images cannot be verified against this repo's `main`-branch identity
will FAIL at the `verify-images` job, before any container reaches the
host. See [`docs/security/image-signing.md`](../security/image-signing.md)
for the trust model, the manual verification command, and the documented
emergency-bypass procedure.

## Production approval gate

All `production` runs of `.github/workflows/deploy.yml` pause for reviewer
approval before the `deploy` job touches the host (the build/verify jobs run
first, so reviewers approve a fully built and signature-verified release).
Staging deploys stay automatic. [ADS-826]

The deploy job's `environment:` is resolved by the workflow's `preflight` job:

| Dispatch                                                                      | Approval environment                                                                                                          |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `environment=staging` (with or without skip flags)                            | `staging` — no approval                                                                                                       |
| `environment=production`, no skip flags                                       | `production`                                                                                                                  |
| `environment=production` + `skip_ci_check` and/or `skip_cosign_verify`        | `production-bypass`                                                                                                           |
| `backup.yml` / `backup-restore-drill.yml` (`schedule:` + `workflow_dispatch`) | `backups` — no approval (required for a schedule to ever complete unattended; see [snapshot-policy.md](./snapshot-policy.md)) |

Bypass runs route to the dedicated `production-bypass` environment so the
reviewer list sees at a glance that safety checks are being skipped. Any run
with a skip flag set must also provide the `bypass_reason` dispatch input —
the preflight job fails the run if it is empty — and every bypass (staging
included) is recorded in the run summary and as a GitHub issue labelled
`deploy-bypass-audit`.

The one-time configuration of the `production` / `production-bypass` reviewer environments is covered in [DEPLOYMENT-PLAN.md](../infrastructure/DEPLOYMENT-PLAN.md).

### Blind-deploy gate (ADS-1307, partial)

A production deploy also fails — before touching any container — when
`OBSERVABILITY_ENABLED` is not `true` in `/opt/ads/production/.env`: an
unmonitored release can fail silently with nobody paged. To proceed anyway,
re-dispatch with `allow_blind_deploy=true` **and** a `bypass_reason`; this is
audited exactly like `skip_ci_check`/`skip_cosign_verify` (same
`bypass_reason` requirement, same run-summary table, same
`deploy-bypass-audit` issue). Staging is unaffected. The rest of ADS-1307
(node-exporter, disk alerts, dead-man's-switch) is tracked separately.

## Release deploy

The deploy is dispatched through GitHub Actions, not run by hand on the host. `deploy.yml` reuses every image whose inputs did not change (by content key, `scripts/image-keys.mjs`) and builds the rest in parallel, tags each `ghcr.io/ideasquared/adopt-dont-shop/<image>:<git-sha>` (the full 40-char commit SHA; the three `app-*` frontend images use `<git-sha>-<environment>`, see "Frontend image tags are per environment" below), signs it with cosign, then SSHes to the host, writes `DEPLOY_SHA=<sha>` into `/opt/ads/<env>/.env`, and runs `docker compose -f docker-compose.prod.yml up -d`. There is no `:latest` tag — every deploy, staging or production, pins to an explicit `DEPLOY_SHA`, and nothing ever pulls `:latest` (ADS-1322).

Only changed containers restart. Compose recreates a container whenever its `image:` string changes, even to the same digest, so before pinning `.env` the host runs `scripts/deploy-keep-tags.sh`: every image whose new tag has the same image id as the running one keeps its running tag as a `SERVICE_*_TAG` / `APP_*_TAG` override. A deploy that changes one service restarts that one container.

Before `up -d`, the workflow also `scp`'s `docker-compose.prod.yml`, `docker-compose.staging.yml`, `docker-compose.observability.yml`, `docker-compose.glitchtip.yml`, the `nginx/` directory, and the `observability/` config tree to `/opt/ads/<env>/`, and the shared edge gateway's `deploy/gateway/*` to `/opt/ads/gateway/` — all previously hand-copied once at provisioning and never updated again (ADS-1312). The shared edge gateway is versioned but **not** restarted automatically (it fronts both environments). Its nginx reloads itself every 12h — so renewed certificates and shipped `nginx.conf`/snippet changes go live within 12h (an invalid config is rejected and the running one kept); apply a compose-file change, or anything needed sooner, with `cd /opt/ads/gateway && docker compose -f docker-compose.gateway.yml up -d` (add `-f docker-compose.gateway.staging.yml` on a host that runs staging). Production also re-applies the `__PROD_HOSTNAME__` substitution into the freshly-shipped `nginx/nginx.prod.conf` on every deploy, from the `PROD_HOSTNAME` key in the host `.env` (see Prerequisites) — the file is no longer hand-edited once and left alone.

Every schema-owning service migrates **its own** schema on boot — the `Dockerfile.service` entrypoint runs `pnpm run --if-present db:migrate` before the long-running process starts (no separate migrate init container). The runner is `node-pg-migrate` wrapped by `@adopt-dont-shop/db` (`packages/db/src/migrate.ts`); applied migrations are recorded in a `pgmigrations` table in each owning schema, guarded by a database-wide advisory lock with linear backoff (12× × 250ms × attempt) so simultaneous service boots don't trample each other. [ADS-393]

**Preconditions:** `gh` authenticated; the release commit is on `main`; one-time provisioning done.

1. Dispatch the deploy:

   ```bash
   make staging                # deploy main to staging (auto, no approval)
   make prod                   # dispatch a production deploy (pauses for reviewer approval)
   ```

   Expected: `gh` prints the dispatched run URL. `make watch` streams it.

2. For a production run, approve it in the GitHub Actions UI when the `deploy` job pauses on the `production` environment. The build + cosign-verify jobs run first, so you approve a fully built, signature-verified release.

   The build job first checks that the `CI` workflow's push run for the commit **succeeded**, and that the production smoke test (`Production Image Smoke (boot)`, which runs on every push to `main`) **passed** on it (`scripts/deploy-ci-gate.sh`, once per check). A still-running or missing check blocks the deploy unless `skip_ci_check=true`; a failed one always blocks. The smoke test takes about 20–25 minutes after a merge, so wait for its Discord report before `make prod`. Only `main` can be deployed — the preflight job rejects a dispatch from any other branch.

3. The workflow rolls the images out in gRPC call order and health-gates each tier (`scripts/deploy-rollout.sh`, see "Rollout order and per-image rollback" below). Wait for the run to go green.

**Verify** (SSH to the host, `cd /opt/ads/production`, `export PROD_HOSTNAME=…`):

```bash
docker compose -f docker-compose.prod.yml ps           # all healthy
# Each schema-owning service logs its own migration output on boot:
docker compose -f docker-compose.prod.yml logs service-auth | grep migration
curl -sf https://${PROD_HOSTNAME}/health/simple        # Expected: 200 (liveness)
docker compose -f docker-compose.prod.yml exec -T service-gateway \
  curl -sf http://localhost:4000/health/ready          # Expected: 200 (readiness — DB/Redis/NATS)
```

## Rollout order and per-image rollback

Decision record: [ADR 0018](../adr/0018-independent-image-deploys.md).

The host does not `up -d` everything at once. `scripts/deploy-plan.mjs` (run on the Actions runner) reads the gRPC call graph from the source (a service calls another when its code reads that service's `<NAME>_GRPC_URL`; the frontends call the gateway) and orders the images into tiers, servers before callers. Services that call each other (pets and rescue) share a tier. `scripts/deploy-rollout.sh` then, on the host:

1. starts the non-release services (database, redis, nats, nginx, observability);
2. starts each tier with `up -d --no-deps`, so only containers whose image or config changed are recreated, and waits for every image in it to be healthy (`/health/ready` through `wait-for-services.sh`, ADS-1308; the gateway also has to answer its `/api/v1/auth/login` route smoke check; frontends by their Docker healthcheck);
3. when an image this deploy changed fails, rolls it back to the tag it was running before, together with every image that calls it (directly or not) and changed in the same deploy. The ones already started restart on their previous tag; the ones in later tiers start on it, so a new caller never runs against an old server. Healthy changes that do not call the failed image stay deployed;
4. converges the stack with a final `up -d`.

The run fails when anything was rolled back, and its deployment status names the images: `rolled_back <images>` (the stack is healthy without them) or `rollback_failed <images>` (an image could not be restored: it is unhealthy on its previous tag, it was not changed by this deploy, or it is new and has no previous tag). Old callers talk to new servers while a deploy is in progress, so every `.proto` change must be backward compatible; CI's `pnpm check:proto-breaking` enforces it.

A rollback reverts images only, not the database: a forward migration must be backward compatible (expand/contract) for the previous image to run against the newer schema.

## Post-deploy watchdog

The health gates above only see the first minutes of an image's life. `scripts/deploy-watchdog.sh` keeps watching the images a deploy changed for a window after it succeeded, and rolls back one that goes bad, the same way the rollout would have.

- **Record.** A successful rollout writes `/opt/ads/<env>/.deploy_record`: the time, SHA, run id, changed images, their previous tags and the callers graph. Any other outcome removes it, and `deploy.yml` and `rollback.yml` remove it as they start.
- **Checks.** The `ads-deploy-watchdog@<env>.timer` systemd timer runs one pass a minute. An image is unhealthy when its Docker health status is `unhealthy` (for services that is `/health/ready`), it is restarting, exited or missing, or its restart count went up since the last pass.
- **Rollback.** When a changed image has been unhealthy for `WATCHDOG_GRACE_SECONDS` (default 120) within `WATCHDOG_WINDOW_SECONDS` of the deploy (default 1800), it rolls back together with every caller that changed in the same deploy. This is the rollback `deploy-rollout.sh` uses (`scripts/deploy-rollback-lib.sh`), re-pinned through `scripts/deploy-pin-env.sh`. It sends a `warning` alert naming the images, or a `critical` one when an image could not be restored.
- **No rollback when a shared dependency looks down.** If one of `WATCHDOG_INFRA_SERVICES` (default `database redis nats`) is unhealthy, an image the deploy did not change is unhealthy too, or `WATCHDOG_BROAD_COUNT` (default 3) or more images are unhealthy at once, rolling code back won't help. The watchdog sends one `critical` alert and leaves the images alone.
- **Outside the window it does nothing.** An image failing hours later is more likely an infrastructure problem; Prometheus alerts cover that.
- **Once per deploy.** The outcome is kept in `.deploy_watchdog`, keyed by the deploy's run id. After a rollback the watchdog does nothing more for that deploy; the next deploy's record starts afresh.

The settings are optional host `.env` keys ([env-reference](../env-reference.md#deploy-host-optadsenvenv)). Alerts go through `scripts/send-alert.sh`, signed with `secrets/alert_secret` (written by `deploy-secrets.sh` from the `ALERT_SECRET` repo secret); with no secret they are skipped and only the journal shows them.

### Install (once per environment, as root)

`deploy.yml` ships the scripts and units to `/opt/ads/<env>`, but cannot install systemd units as the `deploy` user. After the first deploy that includes them:

```bash
sudo apt-get install -y jq curl openssl util-linux   # send-alert.sh and flock
sudo cp /opt/ads/staging/infra/systemd/ads-deploy-watchdog@.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now ads-deploy-watchdog@staging.timer
```

```bash
systemctl list-timers 'ads-deploy-watchdog@*'          # next pass
journalctl -u ads-deploy-watchdog@staging -n 50         # what each pass decided
```

Re-copy the units only when `infra/systemd/` changes; the scripts update on every deploy. To pause the watchdog, `sudo systemctl stop ads-deploy-watchdog@staging.timer`.

## When a service's migrations fail

If a service's `db:migrate` exits non-zero, its container exits
non-zero from CMD and Docker keeps restarting it. The deploy job's
per-service health-check loop in `.github/workflows/deploy.yml`
will then time out and exit non-zero. The gateway and the unaffected
services keep serving on their previous tags, so only the failing
domain is down.

Triage:

```bash
# Find the failing service and its migration error.
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs --no-color --tail=200 service-<name>

# Inspect what's already applied vs. pending in that service's schema.
docker compose -f docker-compose.prod.yml exec -T database \
  psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  -c 'SELECT name, run_on FROM <schema>.pgmigrations ORDER BY id DESC LIMIT 10;'
```

Full recovery procedure: [`docs/runbooks/migration-failure.md`](../runbooks/migration-failure.md).
Summary of the four canonical paths:

1. **Migration code bug** — fix forward. Push the corrective
   migration on a follow-up PR; the next deploy boots a new image
   that re-runs the migration set.
2. **Migration partially applied (multi-statement, no transaction)** —
   the affected migration's row is NOT in `pgmigrations` (the runner
   only writes it after `up()` returns). Re-running `db:migrate`
   will retry the whole `up()`. If the migration is not idempotent,
   hand-revert what landed via psql before restarting the service.
3. **Migration succeeded but the binary won't boot for another
   reason** — the migration is in `pgmigrations`. Roll the affected
   service back per the next section; the schema is now ahead of
   the old binary.
4. **Advisory-lock contention** — the runner already retries 12×
   on the database-wide lock around `pgmigrations`, so this rarely
   surfaces. If it does, a stuck migration elsewhere is holding the
   lock; identify and clear it, then restart the failing service.

## Rollback

The sanctioned rollback is the `rollback.yml` workflow, dispatched via `make`:

```bash
make rollback env=production sha=<git-sha>   # re-deploys the whole stack at that SHA
```

It must be a full 40-char git SHA whose signed images already exist in GHCR for that environment — backend images as `<sha>`, frontend images as `<sha>-<environment>` (the workflow cosign-verifies them before touching the host, like `deploy.yml`, and fails clearly if the frontend image for that environment was never built) — never a `:latest` or a `sha-`/`vX.Y.Z` tag. `deploy.yml` also rolls back automatically, per image, on a failed health/smoke gate and persists the restored tags in `/opt/ads/<env>/.env`. The step-by-step incident procedure (single-service `SERVICE_<NAME>_TAG` overrides, break-glass on the host, auto-rollback behaviour) lives in [runbooks/deploy-rollback.md](../runbooks/deploy-rollback.md).

`rollback.yml` is at parity with `deploy.yml` (ADS-1311): it ships the same compose/nginx/observability config before `up -d`, clears any `SERVICE_*_TAG`/`APP_*_TAG` overrides before rewriting `DEPLOY_SHA`, materializes `secrets/nats_auth_token` (and the rest of `secrets/*`), layers in the observability/GlitchTip overlays when enabled, and gates on all 12 services' `/health/ready` (`service-ops` on `:4100`) — not the gateway alone. Rolling back to a SHA from before `service-ops` existed (it has no `service-ops` image) is handled by `scripts/deploy-release-images.sh`: that image is left out of signature verification, pull and the health gate, the newer `service-ops` container is stopped, and the rest of the stack comes up.

Break-glass single-service pin, on the host (`cd /opt/ads/production`) — not persisted, the next deploy overwrites `.env`:

```bash
# Pin one service to a known-good SHA (bare git SHA, not sha-/vX.Y.Z):
export SERVICE_PETS_TAG=<git-sha>
docker compose -f docker-compose.prod.yml pull service-pets
docker compose -f docker-compose.prod.yml up -d service-pets
```

There is **no `pnpm db:migrate:undo` script** — the runner is
`up`-only. If a migration introduced incompatible schema, you must
write a corrective migration that performs the reverse DDL, ship a
new image, and let the next boot apply it. Running a migration's
`down()` directly via `node-pg-migrate` from inside the container
is possible but bypasses the deploy pipeline; only do it with a DBA
on the line and a backup taken first. See
[`docs/runbooks/migration-failure.md`](../runbooks/migration-failure.md)
path E.

## Database TLS

In the bundled deployment, connections from the services to Postgres are
**plaintext**: the in-stack Postgres container has no TLS configured, and the
`database_url` secret that `scripts/deploy-secrets.sh` composes
(`postgresql://…@database:5432/…`) carries no SSL parameters. Nothing reads
`DB_SSL_MODE`, `DB_SSL_ROOT_CERT` or `ALLOW_INSECURE_DB`. This is acceptable
only because the database is reachable solely over the internal Docker bridge
network on the same host; it publishes no port.

### Managed Postgres (RDS / Neon / Supabase)

TLS is configured through the connection string. `pg` reads `sslmode` and
`sslrootcert` from `DATABASE_URL`, and `@adopt-dont-shop/db` passes the
connection string straight through, so no code change is needed:

1. Point `database_url` at the provider with
   `?sslmode=verify-full&sslrootcert=/etc/ssl/certs/<provider-ca>.pem`.
   `scripts/deploy-secrets.sh` currently hard-codes the in-stack `database`
   host, so it must be changed to emit that URL.
2. Mount the provider's CA bundle read-only at that path in every
   schema-owning `service-*` container.
3. Verify before go-live: a service whose CA or hostname doesn't match fails
   its `/health/ready` probe instead of connecting.

Use `verify-full`. `pg` currently treats `require` and `verify-ca` as aliases
for `verify-full` and logs a deprecation warning, so say what you mean.

## Data at rest

See [`docs/security/data-protection.md`](../security/data-protection.md) for
the full breakdown: which PII columns use application-layer encryption
(passwords, 2FA secrets, tokens) vs which rely on the database provider's
storage-layer encryption (`email`, `phone`, addresses, DOB, free-text
profile fields). Verify your production provider has at-rest encryption
enabled before going live. [ADS-665]

## Backup / snapshot

See [`snapshot-policy.md`](./snapshot-policy.md). [ADS-500]

## WebSocket sticky sessions (ADS-678)

The Socket.IO per-user connection cap is enforced per gateway
instance, not globally. Multi-replica gateway deploys MUST configure
load-balancer stickiness on the `/socket.io` route so a given user's
sockets land on one gateway. With nginx in front, add `ip_hash;` to
the gateway upstream block; with AWS ALB, enable `lb_cookie`
stickiness on the target group.

See [`../adr/0013-socket-sticky-sessions.md`](../adr/0013-socket-sticky-sessions.md)
for the full rationale, alternatives considered, and the explicit LB
settings the ops team must apply.

## Known limitations

- nginx hostname substitution is manual (placeholder string). A future
  iteration could ship a `docker-entrypoint` that runs `envsubst` over a
  template, but that would change the compose volume mount.
- Each service runs its own migrations on boot. Multi-replica deploys
  rely on the database-wide advisory lock around `pgmigrations` (built
  into `@adopt-dont-shop/db`) to serialise concurrent boots — see
  `packages/db/src/migrate.ts` for the retry policy.
