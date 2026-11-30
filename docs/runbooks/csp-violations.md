# Content-Security-Policy violations rising

> **Audience:** on-call, shell access on the host, no context.
> **Last reviewed:** 2026-11-29
> **Related alerts:** `CspViolationsRising` (`warning`,
> `infra/prometheus/rules/csp.yml`).

## Symptoms

- Discord (`ads-github`): `CspViolationsRising — Content-Security-Policy violations at over 3x the usual rate`.
- Users reporting broken styling, missing fonts or images, a blank page, or a feature that silently does nothing.
- Browser console: `Refused to apply inline style because it violates the following Content Security Policy directive`.

The policy (`default-src 'self'`, no `unsafe-inline`, no `unsafe-eval`) makes
the browser block anything it did not expect and send a report to
`POST /api/v1/monitoring/csp-report` on the gateway. A burst of reports means
the page started loading something new, or something tried to run code or load
content it should not.

## Preconditions

See [`README.md`](./README.md#preconditions), plus an SSH tunnel to Prometheus
(`ssh -L 9090:127.0.0.1:9090 deploy@$PROD_HOST`) or Grafana → Explore. The
alert's `env` label says which environment fired.

## Triage in 60 seconds

In Prometheus or Grafana → Explore:

```promql
# 1. Which directive is firing? Reports carry only the directive name.
sum by (directive) (increase(gateway_csp_violations_total[15m]))

# 2. When did it start? Compare with the last deploy time.
sum(rate(gateway_csp_violations_total[5m]))
```

Then read the log lines, one per report, in Grafana → Explore → Loki:

```logql
{service="service.gateway"} |= "csp violation reported"
```

Each line has two fields, `directive` and `blocked`. `blocked` is `inline`,
`eval`, `data`, `blob`, `self`, `extension`, `unknown` or a bare host; never a
URL, a path, a query string or the page it happened on.

## Diagnosis

Decide between a deploy that broke the policy and an attack.

1. Did the rise start within a few minutes of a deploy (the `deploy` workflow
   run, or `docker compose ps` showing new container ages)?
   **Yes, and `blocked` is `inline` or `self` or one of our own hosts:** a
   broken policy or a new inline style or script. Go to Mitigation step 1.
2. `blocked` is a third-party host (a CDN, an analytics or font host)? A new
   dependency was shipped without adding its origin to the policy. Check that
   host against `REQUIRED_ORIGINS` in `scripts/check-csp-headers.mjs` and the
   `connect-src`, `style-src` and `font-src` lists in
   `deploy/gateway/nginx.conf`.
3. `blocked` is `extension`, or `unknown`, spread over a long period at a low
   level? Browser extensions injecting into pages. Not an incident: stop here.
4. `directive` is `script-src`, `script-src-elem` or `script-src-attr` with
   `blocked` `inline` or `eval`, and no deploy happened? Something tried to run
   script on a page: possible injection (stored XSS in user content, a tampered
   dependency). The policy blocked it, but treat it as a security incident:
   go to Mitigation step 3.
5. Check which app: the page URL is deliberately not collected, so ask the
   people affected, or reproduce in a browser with the console open on the
   client, admin and rescue apps.

## Mitigation

Least disruptive first.

1. Broken policy or new inline code after a deploy: roll back
   ([`deploy-rollback.md`](./deploy-rollback.md)), then fix the policy or the
   code. Never add `unsafe-inline` or `unsafe-eval`: `pnpm check:csp` rejects it.
   Add only the exact origin the app needs, in every copy of the policy
   (`deploy/gateway/nginx.conf`, `deploy/gateway/snippets/`, `nginx/`,
   `Dockerfile.app`).
2. New third-party origin: add it to the right directive and to
   `REQUIRED_ORIGINS` if every SPA needs it; ship through the normal deploy.
3. Suspected injection: find what could have put script on a page (recent
   user-generated content such as pet descriptions, chat messages, rescue
   profile text, or a dependency bump). Remove the content, and if a stored
   payload reached other users, treat it as a possible personal data breach:
   under UK GDPR a reportable breach must reach the ICO within 72 hours of
   being found.

## Verify recovery

The alert resolves once the rate falls back under three times the previous
day's:

```promql
sum(increase(gateway_csp_violations_total[15m]))
```

## Rollback

Steps 1 and 2 are code changes shipped through the normal deploy; revert the
commit to undo them.

## Escalation

See the severity table in [`README.md`](./README.md). Tell whoever owns data
protection the same day about any suspected injection that reached users.

## Capture

The `sum by (directive)` graph, the `blocked` values from the log lines, the
deploy time, and the browser console message from a reproduction.

## Related

- [`rising-errors.md`](./rising-errors.md) — frontend errors from the same bad deploy
- [`../operations/observability.md`](../operations/observability.md) — Security signals table
- `services/gateway/src/routes/csp-report.ts` — what is counted and logged
