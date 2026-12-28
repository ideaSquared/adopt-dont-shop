# Maintenance Mode

> **Audience:** on-call, shell access on the prod host, no context.
> **Last reviewed:** 2026-11-29
> **Related alerts:** none fires this directly — it's an action, not an alarm.
> `GatewayRateLimitSpike` (`warning`, `infra/prometheus/rules/gateway-resilience.yml`)
> annotates this runbook as one response to a rate-limit surge. Use it to shed
> traffic during another incident, a planned outage, or a controlled brownout.

## One switch: the gateway's file

Maintenance mode is a file inside the gateway container (ADS-1325). While the
file exists, the gateway answers every `/api/*` call with `503`. It is enforced
server-side and depends on nothing outside the stack.

> **There is no Statsig maintenance flag.** Earlier versions of this runbook
> said to set `application_settings.maintenance_mode` in Statsig to show a
> banner. No app ever read that value and no banner exists, so flipping it
> did nothing. It was removed with the rest of the unused Statsig configs.

> **Server switched off?** This switch lives on the server, so it goes down with it. Visitors then get
> the [offline page](../operations/offline-page.md), wherever that is set up.

## Preconditions

- Prod SSH, `cd /opt/ads/production`, `docker compose -f docker-compose.prod.yml`
  — for the file switch and the hard-offline fallback.

## In-stack file switch (ADS-1325)

Two independent file checks, one per layer — flip either or both:

**Gateway (blocks the API itself).** `services/gateway/src/middleware/
maintenance.ts` runs as the first `onRequest` hook. When the file at
`MAINTENANCE_MODE_FILE` (default `/run/maintenance`) exists, every `/api/*`
request gets `503` + `Retry-After: 60` + a JSON body
(`{ success: false, error: 'maintenance_mode', ... }`). `/health/*` is always
exempt (container healthcheck / readiness probe keep passing). An operator
IP in `MAINTENANCE_ALLOWLIST_IPS` or a request carrying the
`x-maintenance-bypass` header matching `MAINTENANCE_BYPASS_TOKEN` also
bypasses it — useful for verifying the fix before lifting maintenance mode
for everyone.

```bash
# Turn ON — any replica; MAINTENANCE_MODE_FILE is per-container, so touch it
# on every gateway replica (or bake the check into a shared/mounted path).
docker compose -f docker-compose.prod.yml exec service-gateway \
  sh -c 'touch "${MAINTENANCE_MODE_FILE:-/run/maintenance}"'

# Turn OFF
docker compose -f docker-compose.prod.yml exec service-gateway \
  sh -c 'rm -f "${MAINTENANCE_MODE_FILE:-/run/maintenance}"'
```

**nginx (serves a static page instead of the SPA).** `nginx/maintenance.conf`
(included by every SPA vhost in `nginx/nginx.prod.conf`) checks for
`/srv/maintenance.flag` and, when present, serves `nginx/maintenance.html`
with a `503` instead of proxying to the app container.

> **Not yet wired end-to-end**: this needs two mounts in
> `docker-compose.prod.yml`'s `nginx` service that don't exist yet — a
> read-only mount of `nginx/maintenance.html` at `/srv/maintenance.html`,
> and a **writable** path for `/srv/maintenance.flag` (the existing
> `uploads` volume is mounted `:ro`, so it can't host the flag as-is). Until
> that compose change lands, use the gateway-side switch above. It blocks the
> API, so the SPAs still load but every API call fails with a 503.

Once wired, flipping it is the same shape as the gateway switch: `touch` /
`rm` on `/srv/maintenance.flag` from inside the `nginx` container.

## When to use it

| Situation                                          | Action                                |
| -------------------------------------------------- | ------------------------------------- |
| Another incident is in flight, error rate climbing | Gateway file switch on                |
| Planned migration with destructive cutover         | Gateway file switch on for the window |
| You want to take the site fully offline            | Stop nginx (hard offline, below)      |

There is no per-feature kill switch. To stop one misbehaving feature, deploy a
fix or revert it.

## Verify maintenance mode is active

- `curl -s -o /dev/null -w '%{http_code}\n' https://adoptdontshop.app/api/v1/pets`
  returns `503` (use the staging host on staging).
- `/health/simple` still returns `200`.
- Backend error logs quieten: requests stop at the gateway.

## Lifting maintenance mode

Run the "Turn OFF" command on every gateway replica. Then confirm:

- The `curl` above returns `200` again.
- A test write path (e.g. submit a saved-pet) succeeds end-to-end.
- Watch request volume and error rate on the Grafana **service-overview**
  dashboard for 5 min after lifting (the gateway exposes the
  `http_request_duration_seconds` histogram — its `_count` series is the request
  counter, e.g. `sum(rate(http_request_duration_seconds_count[5m]))`; there is
  no `http_requests_total`). Surfacing a still-broken dependency immediately
  after lifting is a common pattern.

## Hard offline (when maintenance mode isn't enough)

If determined direct-API traffic is making the underlying incident
worse:

```bash
# Take nginx down — returns connection-refused, not 5xx.
docker compose -f docker-compose.prod.yml stop nginx
# ...incident work...
docker compose -f docker-compose.prod.yml start nginx
```

This is louder than maintenance mode (no 503 answer, just a
connection failure) but it's the cleanest way to guarantee zero
traffic reaches the gateway / backing services.

## Escalate

Maintenance mode is a stopgap, not a fix. If the underlying incident isn't
resolving and you've been in maintenance mode for **30 minutes**, DM the
secondary on-call — an extended brownout is a business decision, not just an
engineering one.

## Capture

In the post-incident write-up, record:

- Time maintenance mode was enabled and lifted.
- Who flipped the switch, and on which gateway replicas.

A maintenance file left in place after the incident is the most common
follow-up bug — check the API answers `200` on the morning after.
