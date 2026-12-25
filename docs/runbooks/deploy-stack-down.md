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

   An empty or normal-looking log means the process is fine and only its healthcheck fails. Go to
   step 2.

2. Read the healthcheck's own output, which `docker logs` does not show:

   ```bash
   docker inspect <failing container> --format '{{json .State.Health.Log}}' | tail -c 800
   ```

   | Healthcheck output says                                                          | Cause                                                                                                                                           | Fix                                                                                                                                         |
   | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
   | `exec: "/bin/sh": stat /bin/sh: no such file or directory`, `wget: not found`    | The image is distroless (no shell, no `wget`), so a `CMD-SHELL wget …` probe can never pass. Loki 3.x and Tempo 3.x are.                        | Use the binary's own probe (Tempo: `/tempo -health`), or drop the healthcheck and make dependents wait for `service_started` (Loki, #1847). |
   | `wget: can't connect to remote host: Connection refused` while the service is up | busybox `wget` resolves `localhost` to `::1` first and does not fall back to IPv4, and the service listens on IPv4 only (nginx `listen 2375;`). | Probe `127.0.0.1`, not `localhost` (docker-socket-proxy, #1849).                                                                            |
   | Nothing: the log is empty and the container exits within a second                | The container never got far enough to run its healthcheck. Back to step 1.                                                                      | Postgres under `cap_drop: ALL` without `cap_add` (glitchtip-postgres, #1844).                                                               |

   Lines that look alarming but are not the cause:
   - docker-socket-proxy logs `[emerg] initgroups(root, 0) failed (1: Operation not permitted)`. Its
     nginx workers run as root without `CAP_SETGID`; the worker logs this and serves requests anyway.

3. If a container is `Restarting (0)`, exit code 0, it is exiting cleanly in a loop. It does not fail
   the deploy if nothing waits on it, so you may only notice afterwards:

   ```bash
   docker inspect <name> --format '{{json .Config.Cmd}} exit={{.State.ExitCode}}'
   ```

   `null exit=0` means it has no command. Compose clears an image's default CMD whenever a service
   sets `entrypoint:`, so a wrapper entrypoint that ends in `exec "$@"` runs nothing. Set `command:`
   explicitly to the image's own CMD (glitchtip-web, #1850).

   `Restarting (127)` means the command does not exist in the image. Usually the image was upgraded
   and the script was renamed or removed. Read the image's own scripts before guessing
   (glitchtip-worker: GlitchTip 7 has no separate worker, #1851).

   A container that is up but never turns `healthy`, with `exec: "wget": executable file not found`
   in its health log, has no `wget` in its image. Probe with a tool the image has, for example
   `python -c "import urllib.request; …"` (glitchtip-web, #1851).

4. Check which overlays this host has turned on:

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

1. Fix the cause from Diagnosis in the repo (compose file, secret mode) by PR, or on the host (`.env`
   value, file mode).
2. **Test the overlay before deploying it.** A deploy finds one broken container at a time and takes
   the app down each time. This starts only the overlay's containers and leaves the app alone
   (`--no-deps`), so every remaining failure shows at once. Copy the fixed compose file to the host
   first, or make the same one-line edit there; the next deploy overwrites it either way.

   ```bash
   docker compose -f $COMPOSE -f docker-compose.observability.yml --env-file .env up -d --no-deps \
     loki tempo prometheus alertmanager grafana node-exporter docker-socket-proxy cadvisor \
     postgres-exporter redis-exporter nats-exporter blackbox-exporter
   ```

   For GlitchTip, use `-f docker-compose.glitchtip.yml` and `glitchtip-postgres glitchtip-redis
glitchtip-migrate glitchtip-web`. After about 3 minutes every one should be `Up` or `Up (healthy)`
   (`glitchtip-migrate` shows `Exited (0)`, which is correct), and none `Restarting`:

   ```bash
   docker ps -a --format 'table {{.Names}}\t{{.Status}}' | grep -E "$ENV-|${ENV}_"
   ```

3. Set the overlay flag back to `true` in `/opt/ads/$ENV/.env`.
4. Deploy again with `ship deploy ads <env>`, and check that the run passes its health gate.

## History

Enabling both overlays on staging for the first time (2026-11-29) failed three deploys in a row, one
container each, and left two GlitchTip containers broken after the deploy passed. All of them were
config bugs that had never run on a host:

| Container           | Symptom                                  | Cause                                | Fixed by |
| ------------------- | ---------------------------------------- | ------------------------------------ | -------- |
| glitchtip-postgres  | unhealthy within 1s, deploy aborted      | `cap_drop: ALL` with no `cap_add`    | #1844    |
| loki                | unhealthy after ~2.5 min, deploy aborted | distroless image, `wget` healthcheck | #1847    |
| docker-socket-proxy | unhealthy after ~2.5 min, deploy aborted | `localhost` probe, IPv4-only nginx   | #1849    |
| glitchtip-web       | `Restarting (0)`, deploy passed          | `entrypoint:` cleared the image CMD  | #1850    |
| glitchtip-worker    | `Restarting (127)`, deploy passed        | GlitchTip 7 has no separate worker   | #1851    |
| glitchtip-web       | never `healthy`, deploy passed           | image has no `wget`                  | #1851    |

After a removed service is gone from the compose file, delete its old container once by hand
(`docker rm -f <name>`): `up -d` leaves orphans running.

## Escalate

Production: if the app stack does not come back after Mitigation step 3, DM the secondary on-call.
Hand over the failing container's name and its `docker logs`, plus the deploy run URL.

## Capture

```bash
OUT=/tmp/deploy-up-failed-$(date +%s).txt
docker ps -a --format 'table {{.Names}}\t{{.Status}}' > "$OUT"
docker logs <failing container> --tail 200 >> "$OUT" 2>&1
docker inspect <failing container> --format '{{json .State.Health.Log}}' >> "$OUT"
```

## Related

- [`deploy-rollback.md`](./deploy-rollback.md): the release is live but bad.
- [`observability-enable.md`](./observability-enable.md): turning the overlays on.
- [`observability-stack-down.md`](./observability-stack-down.md): an overlay fails later, while the
  app keeps running.
- [`host-reboot.md`](./host-reboot.md): bringing the stack back after a reboot.
