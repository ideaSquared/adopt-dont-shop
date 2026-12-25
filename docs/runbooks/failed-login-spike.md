# Failed logins rising

> **Audience:** on-call, shell access on the host, no context.
> **Last reviewed:** 2026-11-29
> **Related alerts:** `FailedLoginsRising` (`warning`,
> `infra/prometheus/rules/rising-errors.yml`); often with
> `GatewayRateLimitSpike` (`gateway-resilience.yml`).

## Symptoms

- Discord (`ads-github`): `FailedLoginsRising — Failed logins at over 3x the usual rate`.
- Users reporting they are locked out, or password-reset emails they did not ask for.

A rejected login is a correct answer, so no error-rate alert fires. A burst of
them usually means credential stuffing (leaked email and password pairs) or
password spraying (one password tried on many accounts).

## Preconditions

See [`README.md`](./README.md#preconditions), plus an SSH tunnel to Prometheus
(`ssh -L 9090:127.0.0.1:9090 deploy@$PROD_HOST`) or Grafana → Explore. The
alert's `env` label says which environment fired.

## Triage in 60 seconds

In Prometheus or Grafana → Explore:

```promql
# 1. Logins by outcome. A real attack shows invalid_credentials far above success.
sum by (outcome) (increase(auth_logins_total[15m]))

# 2. Are the limiters holding? Per-email and per-route rate-limit trips.
increase(gateway_login_email_ratelimit_trips_total[15m])
sum by (route) (increase(gateway_rate_limit_hits_total[15m]))
```

A small bump right after a deploy that signed everyone out, or after a
password-policy change, is people mistyping: watch it and stop here.

## Diagnosis

1. `success` rising with `invalid_credentials`? Some guesses are working.
   Treat as an account-takeover incident: go to Mitigation step 3 now.
2. `account_locked` rising? Lockout is doing its job; real users may be locked
   out as a side effect.
3. Limiter trips flat while failures climb? The attempts are spread across
   many emails and addresses, under each limit.
4. Check which accounts were signed in to: admin app → Security Center →
   **Login History**.

Logs never hold emails or IP addresses (see the `logging` skill), so the
source addresses are only in the edge (nginx / Cloudflare) logs.

## Mitigation

Least disruptive first.

1. Block the source at the edge (Cloudflare firewall rule or rate-limiting
   rule on the login path) if the attempts come from few addresses or one ASN.
2. If the site is being overwhelmed, switch on maintenance mode:
   [`maintenance-mode.md`](./maintenance-mode.md).
3. If any guessed login succeeded: admin app → Security Center → **Active
   Sessions** → filter by the user → **Revoke all for user**, and have them
   reset their password with the "Forgot your password?" link. The reset also
   deletes the account's passkeys; changing the password in settings does not.
   Treat it as a possible personal data breach: under
   UK GDPR a reportable breach must reach the ICO within 72 hours of being
   found. Open [`personal-data-breach.md`](./personal-data-breach.md) and note
   the time you found out.

## Verify recovery

The alert resolves once failed logins fall back under three times the
previous day's rate:

```promql
sum(increase(auth_logins_total{outcome="invalid_credentials"}[15m]))
```

## Escalation

See the severity table in [`README.md`](./README.md). Tell whoever
owns data protection about any confirmed account takeover the same day, and
follow [`personal-data-breach.md`](./personal-data-breach.md): the 72-hour
ICO clock runs from when the team becomes aware.
