# Production Runbooks (ADS-661)

One-page playbooks for the Adopt Don't Shop backend, written for the on-call
engineer who has shell access on the prod host but no context. Each runbook is
symptom → diagnosis → mitigation, ordered so you can decide quickly whether to
escalate. New runbooks follow [`../templates/RUNBOOK.md`](../templates/RUNBOOK.md).

Not looking for prod on-call help? See
[`dev-stack-troubleshooting.md`](./dev-stack-troubleshooting.md) for local
Docker dev stack failures instead — different audience, same symptom →
diagnosis → fix format.

## Preconditions

Every prod runbook assumes you already have all of this. If you don't, get it
before step 1 or escalate.

```bash
# 1. SSH to the single prod host.
ssh deploy@$PROD_HOST

# 2. Everything runs from the deploy directory.
cd /opt/ads/production

# 3. The runbooks curl the public edge by hostname — export it once.
export PROD_HOSTNAME=<the production hostname, e.g. adoptdontshop.example>
```

Tools the runbooks call, and where each comes from:

| Tool                                        | Where                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `docker compose -f docker-compose.prod.yml` | On the host; works without `sudo`. All compose commands pass `-f docker-compose.prod.yml` explicitly — the host holds no `.env`-selected default.                                                                                                                                                                                                                  |
| `psql`                                      | Via the DB container: `docker compose -f docker-compose.prod.yml exec database psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"`.                                                                                                                                                                                                                                        |
| `nats` CLI                                  | **Not installed in any prod container** — the `nats` service runs `nats:2.15-alpine` (server only, no CLI). Use the JetStream monitoring endpoint instead: `docker compose -f docker-compose.prod.yml exec nats wget -qO- 'http://localhost:8222/jsz?consumers=true'`. If you need the CLI, run a throwaway `natsio/nats-box` container on the `ads-prod-network`. |
| `aws` CLI                                   | On the host, with the host's own S3 credentials (backups). Needed for restore / backup runbooks.                                                                                                                                                                                                                                                                   |
| `amtool`                                    | Ships in the Alertmanager image: `docker compose -f docker-compose.prod.yml exec alertmanager amtool ...` (observability overlay only).                                                                                                                                                                                                                            |
| `gh`                                        | On your workstation, for `gh workflow run` (deploy / rollback). Not on the prod host.                                                                                                                                                                                                                                                                              |

## Index

### In this directory

| Runbook                                                                      | When to open it                                                                                             |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| [`dev-stack-troubleshooting.md`](./dev-stack-troubleshooting.md)             | Local `pnpm docker:dev` failures (not prod on-call)                                                         |
| [`5xx-spike.md`](./5xx-spike.md)                                             | `HighErrorRate` / `HighGrpcErrorRate` / `ServiceDown` / `GatewayCircuitOpen`; HTTP 5xx ratio up             |
| [`rising-errors.md`](./rising-errors.md)                                     | `ErrorLogsRising`, `FrontendErrorsRising`; a GlitchTip post in Discord; errors climbing without a 5xx spike |
| [`failed-login-spike.md`](./failed-login-spike.md)                           | `FailedLoginsRising`; possible credential stuffing or password spraying                                     |
| [`csp-violations.md`](./csp-violations.md)                                   | `CspViolationsRising`; broken Content-Security-Policy after a deploy, or a blocked injection attempt        |
| [`suspicious-access.md`](./suspicious-access.md)                             | `PermissionDenialsRising`, `FailedTokenRefreshesRising`; probing or a replayed refresh token                |
| [`redis-outage.md`](./redis-outage.md)                                       | `redis` container unhealthy; rate-limiters misbehaving                                                      |
| [`db-pool-exhaustion.md`](./db-pool-exhaustion.md)                           | `HttpP95LatencyHigh` / `GrpcP95LatencyHigh`; `acquire timeout` errors                                       |
| [`deploy-rollback.md`](./deploy-rollback.md)                                 | Bad deploy: image is live but error rate is up                                                              |
| [`deploy-stack-down.md`](./deploy-stack-down.md)                             | Deploy failed during `up -d` (`dependency failed to start`) and left the stack down                         |
| [`migration-failure.md`](./migration-failure.md)                             | A schema-owning service stuck in `restarting` after a deploy ran a migration                                |
| [`maintenance-mode.md`](./maintenance-mode.md)                               | Planned outage, controlled brownout, or kill-switch needed (`GatewayRateLimitSpike`)                        |
| [`jetstream-backlog.md`](./jetstream-backlog.md)                             | NATS JetStream consumer lag / DLQ growth                                                                    |
| [`jetstream-consumer-limit.md`](./jetstream-consumer-limit.md)               | `JetStreamConsumersNearLimit`; gateway logs `maximum consumers limit reached`                               |
| [`outbox-backlog.md`](./outbox-backlog.md)                                   | `events_outbox_pending` climbs — events staged but not reaching JetStream                                   |
| [`nats-down.md`](./nats-down.md)                                             | `nats` container down; every service depends on it                                                          |
| [`gdpr-erasure-incident.md`](./gdpr-erasure-incident.md)                     | GDPR erasure saga failed / timed out                                                                        |
| [`personal-data-breach.md`](./personal-data-breach.md)                       | Personal data exposed, altered or lost; UK GDPR 72-hour ICO clock (manual trigger, no alert)                |
| [`postgres-disk-full.md`](./postgres-disk-full.md)                           | Postgres out of disk on the single host                                                                     |
| [`tls-cert-renewal.md`](./tls-cert-renewal.md)                               | Let's Encrypt cert expiring / certbot renew failing                                                         |
| [`ghcr-pull-failure.md`](./ghcr-pull-failure.md)                             | Deploy or rollback fails pulling images from GHCR                                                           |
| [`host-reboot.md`](./host-reboot.md)                                         | Host rebooted / cold start; bringing the stack back                                                         |
| [`server-power-cycle.md`](./server-power-cycle.md)                           | netcup shows a KVM update, or the server must be fully off and on again                                     |
| [`secret-rotation-emergency.md`](./secret-rotation-emergency.md)             | Rotate a leaked signing key / secret under compromise                                                       |
| [`billing-webhook-secret-rotation.md`](./billing-webhook-secret-rotation.md) | Rotate the billing webhook secret (leaked, or scheduled); only once billing is on                           |
| [`observability-stack-down.md`](./observability-stack-down.md)               | Prometheus / Grafana / Alertmanager / Loki / Tempo down (flying blind)                                      |
| [`observability-enable.md`](./observability-enable.md)                       | Setup guide — turn on the self-hosted metrics/logs/traces/alerting + GlitchTip stack                        |
| [`ops-cli.md`](./ops-cli.md)                                                 | Admin guide for `pnpm ops`: onboard/offboard a developer, OAuth app, alerting, unlock alerts, access log    |
| [`screen-reader-smoke.md`](./screen-reader-smoke.md)                         | Accessibility screen-reader smoke check for the apps                                                        |

### Elsewhere in the docs

| Doc                                                                        | When to open it                                                   |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| [`../db-backup-runbook.md`](../db-backup-runbook.md)                       | Back up or restore Postgres / the `uploads` volume; drill cadence |
| [`../operations/deploy.md`](../operations/deploy.md)                       | The normal deploy procedure (not an incident)                     |
| [`../operations/connection-budget.md`](../operations/connection-budget.md) | The per-service DB connection budget arithmetic                   |

## On-call principles

These are deliberately short. The whole point of paging at 03:00 is that the
rules are simple enough to follow when you're half-awake.

### Mitigate before you debug

The order is always:

1. **Stop the bleeding** — roll back, flip maintenance mode, restart the bad
   container. Pick the fastest reversible action.
2. **Confirm the bleeding stopped** — refresh the dashboard, re-curl
   `/health/simple`, watch error rate fall.
3. **Capture evidence** — `docker compose -f docker-compose.prod.yml logs --since 30m`,
   screenshot the Grafana panel, copy the offending SQL. The post-incident
   review needs this and the data ages out fast.
4. **Then debug** — root cause can wait until business hours if the bleeding has
   stopped.

### Severity / routing

Prometheus rules (`infra/prometheus/rules/`) carry three severities.
Alertmanager (`observability/alertmanager/alertmanager.yml`) routes `critical`
and `warning` to one receiver, `ads-bot`, which posts to the ideasquared-bot
Worker; the bot relays them to Discord using each alert's `severity` label:
only a firing `critical` alert pings `@everyone`; firing warnings and resolved
alerts post without a ping. GlitchTip new-issue posts never ping (see
[`observability-enable.md`](./observability-enable.md) §6c). The always-firing
`Watchdog` alert (`none`) goes to an external dead-man's switch instead. There is no PagerDuty, no `#oncall-page` tool, and
no `info` tier. See [`docs/slo.md`](../slo.md#severity--on-call) for the
authoritative table.

| Severity   | Alertmanager receiver | Destination                                                                                | Response                                                                                                            |
| ---------- | --------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `critical` | `ads-bot`             | ideasquared-bot, then Discord (fast group, 1h repeat)                                      | Ack in 5 min, open the runbook in the alert's `runbook` annotation, start mitigating                                |
| `warning`  | `ads-bot`             | ideasquared-bot, then Discord (4h repeat)                                                  | Review within 30 min; investigate, don't necessarily escalate                                                       |
| `none`     | `deadman`             | External dead-man's-switch service (Healthchecks.io/Cronitor-style, `repeat_interval: 5m`) | Not actioned directly — the external service pages if the ping _stops_, meaning the pipeline or host itself is down |

**Escalation path** for a `critical` that isn't acked in 5 minutes: DM the
secondary on-call directly (Discord/Slack — there is no separate pager
system); if they don't ack within a further 15 minutes, DM the team lead.
Both are named in the on-call handoff doc, not in this repo. If you lack
authority for a destructive action (DB restore, schema rollback, secret
rotation), that same DM is the escalation.

Prove the whole pipeline (not just that the rule evaluates) actually reaches a
human with `scripts/observability-fire-test-alert.sh` — see
[`observability-enable.md`](./observability-enable.md) §7.

### Post-incident

1. File a follow-up ticket in Linear linking the alert.
2. Update the relevant runbook if the steps were wrong or missing.
3. Bring it to the next on-call handoff.

Runbooks are living docs — if you found a gap at 03:00, fix it at 10:00 so the
next person doesn't hit the same wall.
