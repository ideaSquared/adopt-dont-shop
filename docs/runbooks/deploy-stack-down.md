# Deploy failed during `up -d` and left the stack down

> **Audience:** on-call, shell access on the host, no context. Works for staging and production.
> **Last reviewed:** 2026-11-29
> **Related alerts:** `ServiceDown` (`critical`, `infra/prometheus/rules/service-down.yml`) for every
> `service-*` job, if the observability overlay was running before the deploy.

## Symptoms

- A deploy (`ship deploy ads <env>`, `deploy.yml` or `rollback.yml`) failed in its "Deploy" step
  with one of:
  - `dependency failed to start: container <name> is unhealthy`
  - `Container <name> Error dependency <service> failed to start`
  - `... interrupted by the unmet condition "service_healthy" of service "<service>"`
- The deploy status says `Deploy failed before the health check. See the logs.`
- The site, or staging, is down: the edge gateway answers 502 or 503.

Why the stack is down: `docker compose up -d` had already **recreated** the app containers when one
container failed its healthcheck. Compose then abandoned the rest of the `up -d`, so the recreated
containers were never **started**. The auto-rollback (ADS-1252) only runs after the health gate,
which this deploy never reached. One failing container in an opt-in overlay (GlitchTip,
observability) takes the whole app stack down with it.

## Preconditions

See [`README.md`](./README.md#preconditions). Set the environment once; every command below uses
these:

```bash
ENV=staging            # or: production
COMPOSE=docker-compose.staging.yml   # or: docker-compose.prod.yml
cd /opt/ads/$ENV
```

## Triage in 60 seconds

1. Find the container that failed. It is named in the deploy log line
   `dependency failed to start: container <name> is unhealthy`.
2. List what is not running:

   ```bash
   docker ps -a --format 'table {{.Names}}\t{{.Status}}' | grep -v '(healthy)'
   ```

   Expected for this runbook: app containers (`ads_<env>_*`) in `Created` or `Exited`, and the
   failing container `Exited` or `unhealthy`. If every app container is `Up (healthy)` and only
   error rates are up, this is not your runbook: open [`deploy-rollback.md`](./deploy-rollback.md).

## Diagnosis

1. Read the failing container's own log:

   ```bash
   docker logs <failing container> --tail 50
   ```

   | Log says                                                                               | Cause                                                                                                                            |
   | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
   | `failed switching to "postgres": operation not permitted`, `setpriv: setresuid failed` | The container drops all capabilities and its entrypoint needs a few back. Fix in the compose file (see `cap_add` on `database`). |
   | `permission denied` on `/run/secrets/...` or a mounted file                            | A secret file or config file has the wrong mode.                                                                                 |
   | `ERROR: <VAR> missing from .env`, empty password                                       | A host `.env` value is missing.                                                                                                  |
   | `OOMKilled` (`docker inspect <name> -f '{{.State.OOMKilled}}'`)                        | The host ran out of memory.                                                                                                      |

2. Check which overlays this host has turned on:

   ```bash
   grep -E '^(OBSERVABILITY|GLITCHTIP)_ENABLED=' .env
   ```

   If the failing container belongs to an overlay (`glitchtip-*`, `loki`, `grafana`, `prometheus`,
   `tempo`, `alertmanager`, exporters), the app itself is fine. Turn that overlay off to recover
   (Mitigation step 1).

## Mitigation

1. **If the failing container is in an overlay, turn that overlay off.** Do only the line you need:

   ```bash
   sed -i 's/^GLITCHTIP_ENABLED=true/GLITCHTIP_ENABLED=false/' .env
   sed -i 's/^OBSERVABILITY_ENABLED=true/OBSERVABILITY_ENABLED=false/' .env
   ```

   Production deploys refuse to run with `OBSERVABILITY_ENABLED` off (ADS-1307). The next
   production deploy needs `allow_blind_deploy=true` and a `bypass_reason` until it is back on.

2. **Start the stack with the overlays that are still on.** `deploy-overlay-args.sh` prints the
   same `-f` arguments the deploy uses, read from `.env`:

   ```bash
   docker compose -f $COMPOSE $(bash scripts/deploy-overlay-args.sh) --env-file .env up -d
   ```

   Expected: every container `Started` or `Running`, no `Error dependency ... failed to start`.
   `.env` already points `DEPLOY_SHA` at the release that was being deployed, and its images are
   already pulled, so this starts the new release.

3. **If step 2 fails again, start the app stack alone:**

   ```bash
   docker compose -f $COMPOSE --env-file .env up -d
   ```

4. **If the new release itself is bad** (the app containers start but are not healthy), go back to
   the previous release with `ship rollback ads <env>` (`rollback.yml`). See
   [`deploy-rollback.md`](./deploy-rollback.md). Do Mitigation step 1 first: the rollback applies
   the same overlays and fails the same way while the broken overlay is on.

## Verify

- Every app container is `Up (healthy)` within about 2 minutes (services have a 90s
  `start_period`):

  ```bash
  docker ps --format 'table {{.Names}}\t{{.Status}}' | grep ads_$ENV
  ```

- The public edge answers. Production: `curl -sf https://${PROD_HOSTNAME}/health/simple`. Staging:
  `curl -sf https://staging.adoptdontshop.app/health/simple`. Both should return 200.
- `ServiceDown` alerts resolve on their own.

## Rollback

Nothing above is destructive: `up -d` only converges on the compose files, and the `.env` edits
switch overlays off without deleting their volumes. To undo step 1, set the flag back to `true`.

## Fix and re-enable

1. Fix the cause from Diagnosis step 1 in the repo (compose file, secret mode) by PR, or on the host
   (`.env` value, file mode).
2. Set the overlay flag back to `true` in `/opt/ads/$ENV/.env`.
3. Deploy again with `ship deploy ads <env>`, and check that the run passes its health gate.

## Escalate

Production: if the app stack does not come back after Mitigation step 3, DM the secondary on-call.
Hand over the failing container's name and its `docker logs`, plus the deploy run URL.

## Capture

```bash
docker ps -a --format 'table {{.Names}}\t{{.Status}}' > /tmp/deploy-up-failed-$(date +%s).txt
docker logs <failing container> --tail 200 >> /tmp/deploy-up-failed-$(date +%s).txt 2>&1
```

## Related

- [`deploy-rollback.md`](./deploy-rollback.md): the release is live but bad.
- [`observability-enable.md`](./observability-enable.md): turning the overlays on.
- [`observability-stack-down.md`](./observability-stack-down.md): an overlay fails later, while the
  app keeps running.
- [`host-reboot.md`](./host-reboot.md): bringing the stack back after a reboot.
