# Errors rising

> **Audience:** on-call, shell access on the host, no context.
> **Last reviewed:** 2026-12-25
> **Related alerts:** `ErrorLogsRising`, `FrontendErrorsRising` (`warning`,
> `infra/prometheus/rules/rising-errors.yml`); a GlitchTip `🐞` post in Discord
> (new issue, or an issue passing its event threshold).

## Symptoms

- Discord (`ads-github`): `ErrorLogsRising — service-<name> is logging errors at over 3x its usual rate`.
- Or a `🐞 <error type>` post from GlitchTip.
- Or `FrontendErrorsRising — Browser error reports at over 3x the usual rate`:
  the browser apps are reporting errors, not a service. See
  [Browser errors](#browser-errors).
- Users may see nothing: errors in scheduled jobs and NATS subscribers never
  reach a browser, which is why this alert exists beside `HighErrorRate`.

## Preconditions

See [`README.md`](./README.md#preconditions). The alert's `env` label says
which environment fired: use `/opt/ads/staging` and `docker-compose.staging.yml`
for `staging`. Reading logs and errors needs no SSH: `idea logs ads` and
`idea errors ads` (Agent Idea), or GlitchTip in the browser.

## Triage in 60 seconds

```bash
# 1. What is the service logging? Sanitised, newest errors, this environment.
idea logs ads --level error --env staging --since 1

# 2. Is it one error or many? Busiest unresolved issues, with file:line.
idea errors ads --env staging --frames
```

`Unknown option` means your `idea` is out of date. Update it with
`pnpm add -g github:ideaSquared/agent-idea`.

If HTTP responses are failing too (`HighErrorRate`, `SLOBurnRate*` firing),
this is an outage: switch to [`5xx-spike.md`](./5xx-spike.md).

## Diagnosis

1. Open the busiest issue in GlitchTip. Read the message and stack there
   (`idea errors` shows only the error type, by design).
2. Check the issue's `release` tag. If it is the commit deployed just before
   the alert, suspect the release: [`deploy-rollback.md`](./deploy-rollback.md).
3. Copy the issue's `request_id` tag and read that request's log lines in
   Grafana → Explore → Loki:

   ```
   {service=~".+"} |= "<id>" | json | meta_requestId="<id>"
   ```

   A log line's `meta.trace_id` opens the same request in Tempo.

4. No GlitchTip issue (the error was logged, not thrown)? Find the message
   that is repeating:

   ```
   sum by (message) (count_over_time({service="<name>", level="error"} | json [15m]))
   ```

5. Match the message to a cause:

   | Signal                                                                                      | Open                                                                                                                                                                                                   |
   | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
   | `acquire timeout`, pool errors                                                              | [`db-pool-exhaustion.md`](./db-pool-exhaustion.md)                                                                                                                                                     |
   | Redis connection errors                                                                     | [`redis-outage.md`](./redis-outage.md)                                                                                                                                                                 |
   | NATS publish or subscribe errors                                                            | [`nats-down.md`](./nats-down.md)                                                                                                                                                                       |
   | Outbox relay or dead-letter errors                                                          | [`outbox-backlog.md`](./outbox-backlog.md)                                                                                                                                                             |
   | `outbox relay tick failed` from several services at once, for a few seconds during a deploy | The deploy replaced the database container (a new Postgres image or setting). Each service logs one a second while it is down. Nothing to do if they stopped; the alert clears about 15 minutes later. |
   | Started right after a deploy with a migration                                               | [`migration-failure.md`](./migration-failure.md)                                                                                                                                                       |

## Browser errors

`FrontendErrorsRising` counts reports the gateway forwarded to GlitchTip
(`gateway_frontend_error_reports_total{outcome="forwarded"}`), not service
logs, so skip `idea logs`. Open GlitchTip: the busiest issue names the app and
its `release`. A release that shipped just before the alert: roll the frontend
back ([`deploy-rollback.md`](./deploy-rollback.md)). Compare the outcomes in
Prometheus; `rejected` or `upstream_error` climbing means the tunnel or
GlitchTip is the problem, not the apps:

```promql
sum by (outcome) (increase(gateway_frontend_error_reports_total[15m]))
```

## Mitigation

1. A bad release: roll back ([`deploy-rollback.md`](./deploy-rollback.md)).
2. A failing dependency: follow its runbook from the table above.
3. A code bug with no user impact: open a ticket with the GlitchTip link and
   resolve the issue in GlitchTip once the fix is deployed.

## Verify recovery

`ErrorLogsRising` resolves by itself once the 15-minute error rate falls back
under three times the previous day's. In Prometheus:

```promql
sum by (job) (increase(log_events_total{level="error"}[15m]))
```

## Escalation

See the severity table in [`README.md`](./README.md). A `warning` does not
page; escalate if it turns into `HighErrorRate` or a `critical`.
