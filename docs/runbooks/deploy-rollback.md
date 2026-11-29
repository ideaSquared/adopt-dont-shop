# Deploy Rollback

> **Note:** there is no production environment yet. `production` is not offered by `ship.yaml`, `ship.yml`, `deploy.yml`
> or `rollback.yml` until it exists; the production steps below apply once it is added back.
>
> **Audience:** on-call, shell access on the prod host, no context.
> **Last reviewed:** 2026-11-29
> **Related alerts:** usually accompanies `HighErrorRate` / `HighGrpcErrorRate`
> (`warning`, `infra/prometheus/rules/high-error-rate.yml`) or a manual decision
> after a bad release. The post-deploy watchdog alerts from
> `ads-deploy-watchdog` when it rolls back (`warning`) or cannot (`critical`).

## Symptoms

- Error rate spiked immediately after the new image went live (time-aligns with
  the deploy timestamp — check Grafana annotations).
- A user-visible feature regressed (functional bug, not a perf blip).
- A new error class in logs that didn't exist on the previous SHA.
- The post-deploy health/smoke check in `.github/workflows/deploy.yml` failed —
  in which case the deploy **already rolled back the failed images** (see below).

## Preconditions

- `gh` authenticated on your workstation with access to the `deploy.yml` /
  `rollback.yml` workflows. **The sanctioned rollback runs through GitHub
  Actions, not by hand on the host.**
- Prod SSH only if you need to read `.last_sha` or inspect running images.
- You know the previous good 40-character SHA (see step 0).

## How prod image tags work

Production pulls each service from GHCR by the **full 40-character git SHA** of
the commit that built it, pushed by `.github/workflows/deploy.yml`:

```
ghcr.io/ideasquared/adopt-dont-shop/<service>:<40-char git SHA>
```

Every image line in `docker-compose.prod.yml` resolves as
`${SERVICE_<NAME>_TAG:-${DEPLOY_SHA}}` — a fleet-wide `DEPLOY_SHA` unless a
per-service `SERVICE_*_TAG` override is set. Production also pushes `:latest` to
the same digest, but **rollback always targets an immutable SHA**, never
`:latest`. The three `app-*` frontend images are baked per environment, so
their tag is `<40-char git SHA>-production` (`-staging` on staging); the
compose file appends the suffix, `APP_*_TAG` overrides stay a bare SHA. A SHA
never deployed to this environment with that scheme has no frontend image, and
`rollback.yml` fails up front saying so. (The `sha-…` / `vX.Y.Z` tags on Docker Hub come from
`release.yml` and are **not** what prod pulls — ignore them here.)

```bash
# What's running across the whole stack right now?
docker compose -f docker-compose.prod.yml images
# Expected: services on different SHAs. A deploy only restarts images whose
# content changed; every other image keeps the tag it was running (pinned as
# a SERVICE_*_TAG / APP_*_TAG override in .env). The images on the newest SHA
# are the ones the last deploy changed: your regression suspects.
```

## Triage in 60 seconds

1. Did the deploy's own health/smoke check fail? Then the deploy **already
   rolled back** the image that failed, plus every image that calls it and
   changed in the same deploy (`scripts/deploy-rollout.sh`). Healthy,
   independent changes from that deploy stayed. The run's deployment status
   (and Discord) names the rolled-back images, and so does the host:

   ```bash
   cat /opt/ads/production/.deploy_outcome   # <run> rolled_back service-pets,service-gateway
   ```

   `rolled_back`: those images are back on their previous tags and the stack
   is healthy. Investigate the failed build, don't roll again.
   `rollback_failed`: those images could not be restored (unhealthy on their
   previous tag, unchanged by the deploy, or new with no previous tag). Act on
   them using the steps below.

2. Did an image go unhealthy in the 30 minutes after a deploy that passed its
   checks? The post-deploy watchdog (`scripts/deploy-watchdog.sh`, see
   [deploy.md](../operations/deploy.md#post-deploy-watchdog)) rolls back an
   image that stays unhealthy for 2 minutes, with the callers that changed
   with it, and alerts in Discord (`ads-deploy-watchdog`). On the host:

   ```bash
   cat /opt/ads/production/.deploy_watchdog     # OUTCOME=rolled_back service-auth
   journalctl -u ads-deploy-watchdog@production -n 50
   ```

   `rolled_back`: those images are back on their previous tags (pinned in
   `.env`); the rest of the deploy stays. Fix forward; the next deploy ships
   them again. `rollback_failed`: act on the named images using the steps
   below. `rolling_back` with no alert: the pass died part-way; check the
   journal and the images by hand, the watchdog will not retry.
   A "shared dependency trouble, no rollback" alert means the database, Redis
   or NATS was unhealthy, or images this deploy did not change were too: open
   that dependency's runbook ([`redis-outage.md`](./redis-outage.md),
   [`nats-down.md`](./nats-down.md),
   [`db-pool-exhaustion.md`](./db-pool-exhaustion.md)) before rolling anything
   back.

3. Did the spike start >30 min after the last deploy, with no deploy in between?
   Then this is probably not a release regression (the watchdog has stopped
   watching too) → open [`5xx-spike.md`](./5xx-spike.md).

## Diagnosis

Match the symptom to a cause before rolling back:

| Signal                                                  | Likely cause                 | Action                                                                                      |
| ------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------- |
| Error rate change time-aligns with the deploy timestamp | Bad release                  | Roll back (below)                                                                           |
| A new error class only on the new SHA                   | Bad release                  | Roll back (below)                                                                           |
| One service regressed, others fine                      | Bad single-service image     | Roll back one service                                                                       |
| Deploy ran a migration the old binary can't tolerate    | Forward-only schema conflict | **Do not** roll the image back alone — see [migration caveat](#schema-compatibility-caveat) |

## Mitigation

### 0. Sanctioned path — roll the whole environment back (preferred)

Use the workflow. It ships the compose/nginx/observability config fresh
(ADS-1312), clears any per-service `SERVICE_*_TAG`/`APP_*_TAG` overrides,
rewrites `DEPLOY_SHA` in `/opt/ads/production/.env`, runs
`docker compose up -d` (with the observability/GlitchTip overlays applied if
enabled), gates on all 12 services' `/health/ready` — not the gateway alone
(ADS-1308/ADS-1311) — and records `.last_sha` — so the change **persists
across reboots and the next deploy** in a way that a hand-edit does not.

```bash
# From your workstation. sha = the previous good 40-char SHA.
make rollback env=production sha=<40-char SHA>
# equivalent to: gh workflow run rollback.yml -f environment=production -f sha=<sha>
```

Find the previous good SHA from `cat /opt/ads/production/.last_sha` on the host,
the last successful deploy run log, or `git log --oneline main` (the tag is the
commit SHA). Watch the workflow run to confirm health checks pass.

### Rolling back one service

When only one service regressed and you don't want a full-stack redeploy,
dispatch `deploy.yml` with a per-service tag override. The workflow validates
the key (`^(SERVICE|APP)_[A-Z_]+_TAG$`) and value (a full 40-char git SHA —
images are only tagged that way), cosign-verifies the override image like
every other image, and writes it to the host `.env` via
`scripts/deploy-pin-env.sh`.

```bash
gh workflow run deploy.yml \
  -f environment=production \
  -f tag_overrides="SERVICE_PETS_TAG=<previous-good-40-char-sha>"
```

Multiple overrides are comma-separated: `"SERVICE_AUTH_TAG=<sha1>,SERVICE_PETS_TAG=<sha2>"`.
Overrides last for that deploy only: the next deploy (or rollback) clears every
`SERVICE_*_TAG` / `APP_*_TAG` line and returns all services to `DEPLOY_SHA`.
Re-pass the override on each deploy for as long as you need the pin.

| Variable                    | Compose service         | Internal port |
| --------------------------- | ----------------------- | ------------- |
| `SERVICE_GATEWAY_TAG`       | `service-gateway`       | 4000          |
| `SERVICE_AUTH_TAG`          | `service-auth`          | 5002          |
| `SERVICE_NOTIFICATIONS_TAG` | `service-notifications` | 5001          |
| `SERVICE_PETS_TAG`          | `service-pets`          | 5003          |
| `SERVICE_RESCUE_TAG`        | `service-rescue`        | 5004          |
| `SERVICE_APPLICATIONS_TAG`  | `service-applications`  | 5005          |
| `SERVICE_CHAT_TAG`          | `service-chat`          | 5006          |
| `SERVICE_MODERATION_TAG`    | `service-moderation`    | 5007          |
| `SERVICE_MATCHING_TAG`      | `service-matching`      | 5008          |
| `SERVICE_AUDIT_TAG`         | `service-audit`         | 5009          |
| `SERVICE_CMS_TAG`           | `service-cms`           | 5010          |
| `SERVICE_OPS_TAG`           | `service-ops`           | 4100          |
| `APP_CLIENT_TAG`            | `app-client`            | 8080          |
| `APP_ADMIN_TAG`             | `app-admin`             | 8080          |
| `APP_RESCUE_TAG`            | `app-rescue`            | 8080          |

### Break-glass — manual host rollback (last resort)

Only if GitHub Actions is unavailable. Editing the host directly works, **but
the next deploy overwrites `/opt/ads/production/.env`** — so this is temporary
and you must follow up with the sanctioned path.

```bash
cd /opt/ads/production
# 1. Persist the SHA in .env — an `export` in your shell alone does NOT survive
#    a container recreate.
sed -i 's/^DEPLOY_SHA=.*/DEPLOY_SHA=<previous-good-sha>/' .env
# 2. Pull + restart.
docker compose -f docker-compose.prod.yml pull
docker compose -f docker-compose.prod.yml up -d
```

## Schema-compatibility caveat

The deploy contract is **forward-only schemas**: a deploy may add columns but
the previous binary must still run against the new schema. If the failed deploy
ran a migration the previous binary cannot tolerate (dropped a column it reads,
added a `NOT NULL` it doesn't populate), an image rollback alone won't help.

There is **no `pnpm db:migrate:undo`** — the runner (`packages/db/src/migrate.ts`)
is `up`-only. To reverse a schema change, ship a corrective forward migration in
a new image. See [`migration-failure.md`](./migration-failure.md) path E for the
"schema is ahead of binary" recovery sequence — do it with a DBA on the line and
a backup taken first.

## Verify

- Error rate drops to the pre-deploy baseline within 5 min and stays there.
  Expected: `HighErrorRate` / latency alerts resolve.
- `curl -sf https://${PROD_HOSTNAME}/health/simple` returns 200.
  Expected: HTTP 200 body `ok`. The rollback's own gate additionally checks
  `/health/ready` (DB/Redis/NATS) on every service, not just liveness
  (ADS-1308).
- `docker compose -f docker-compose.prod.yml images` shows the rolled-back SHA
  on the affected services.

## Rollback

Rolling forward again is symmetric: `make rollback env=production sha=<newer SHA>`
targets any SHA, so an over-eager rollback is itself reversible the same way. A
manual host edit is undone by the next `deploy.yml` run (it rewrites `.env`).

## Escalate

If error rate has not returned to baseline **15 minutes** after the rollback
completed, or you cannot identify the previous good SHA, DM the secondary
on-call. Hand over: the bad SHA, the SHA you rolled to, the spike window, and
the failing CI run link. If a migration is involved, escalate to the DBA before
touching the schema.

## Capture

```bash
docker compose -f docker-compose.prod.yml logs --since 2h --no-color \
  service-gateway service-<name> > /tmp/rollback-incident-$(date +%s).log
```

Open a Linear ticket on the offending release, link the original PR, note the
bad tag, the previous good tag, the spike window, and which services were rolled
back. If a corrective migration was needed, link that PR too.

## Related

- [`5xx-spike.md`](./5xx-spike.md) — when the spike isn't deploy-aligned.
- [`migration-failure.md`](./migration-failure.md) — schema-ahead-of-binary.
- [`ghcr-pull-failure.md`](./ghcr-pull-failure.md) — when the rollback can't pull
  the old image.
- [`../operations/deploy.md`](../operations/deploy.md) — the normal deploy
  procedure and the forward-only contract.
