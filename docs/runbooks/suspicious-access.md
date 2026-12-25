# Permission denials or failed token refreshes rising

> **Audience:** on-call, shell access on the host, no context.
> **Last reviewed:** 2026-11-29
> **Related alerts:** `PermissionDenialsRising`, `FailedTokenRefreshesRising`
> (`warning`, `infra/prometheus/rules/rising-errors.yml`); may follow
> `FailedLoginsRising` ([`failed-login-spike.md`](./failed-login-spike.md)).

## Symptoms

- Discord (`ads-github`): `PermissionDenialsRising — Permission denials at over 3x the usual rate`.
- Or `FailedTokenRefreshesRising — Failed token refreshes at over 3x the usual rate`.
- Users usually notice nothing.

Both are correct answers, so no error-rate alert fires:

- A burst of `PERMISSION_DENIED` (gRPC code 7) is what probing with a stolen or
  low-privilege account looks like: someone trying calls they may not make.
- A burst of rejected refresh tokens is what a replayed or stolen refresh token
  looks like. Reusing a token that was already rotated also makes the auth
  service revoke that whole token family and sign the user out everywhere.

## Preconditions

See [`README.md`](./README.md#preconditions), plus an SSH tunnel to Prometheus
(`ssh -L 9090:127.0.0.1:9090 deploy@$PROD_HOST`) or Grafana → Explore, and an
admin-app account that can open Security Center. The alert's `env` label says
which environment fired.

## Triage in 60 seconds

In Prometheus or Grafana → Explore:

```promql
# 1. Which handlers are denying? One method far above the rest is probing.
topk(10, sum by (service, method) (increase(grpc_handler_duration_seconds_count{direction="in",code="7"}[15m])))

# 2. Refresh attempts by outcome. invalid_token, token_revoked, concurrent_reuse
#    and family_revoked_on_reuse are the failures.
sum by (outcome) (increase(auth_token_refreshes_total[15m]))
```

A bump that starts right after a deploy that changed permissions, or one that
signed everyone out (expired refresh tokens show as `invalid_token`), is
clients retrying: watch it for 15 minutes and stop here.

## Diagnosis

1. Denials on one `method`, for example an admin or rescue-staff call? Someone
   is using an account without the rights. Find the account: admin app →
   Security Center → **Suspicious Activity**, then **Login History** and
   **Active Sessions** for the user. Logs hold ids, not emails or IP
   addresses (see the `logging` skill), so source addresses are only in the
   edge (nginx / Cloudflare) logs.
2. Denials spread across many methods from one session? A scanner. Treat as
   step 1.
3. `family_revoked_on_reuse` rising? A refresh token was replayed after it was
   rotated: the owner's session was revoked on purpose, but the token has
   been copied by someone. Treat as an account-takeover incident.
4. Only `invalid_token`, spread thin? Old clients retrying, or someone
   guessing tokens (they cannot be guessed; it is noise). Watch it.
5. `FailedLoginsRising` fired too? One attack: follow
   [`failed-login-spike.md`](./failed-login-spike.md) as well.

## Mitigation

Least disruptive first.

1. Block the source at the edge (Cloudflare firewall rule) if the requests
   come from few addresses or one ASN.
2. For a compromised or probing account: admin app → Security Center →
   **Account Recovery** → enter the user ID and a reason → **Force-lock &
   revoke**. Or **Active Sessions** → filter by the user → **Revoke all for
   user**. The user must reset their password afterwards, with the
   "Forgot your password?" link: that also deletes any passkey an attacker
   added. Changing it in settings keeps passkeys, and revoking sessions alone
   does not stop a passkey signing in again.
3. A confirmed takeover is a possible personal data breach: under UK GDPR a
   reportable breach must reach the ICO within 72 hours of being found.

## Verify

Each alert resolves once its 15-minute rate falls back under three times the
previous day's:

```promql
sum(increase(grpc_handler_duration_seconds_count{direction="in",code="7"}[15m]))
sum(increase(auth_token_refreshes_total{outcome!="success"}[15m]))
```

## Escalation

See the severity table in [`README.md`](./README.md). Tell whoever owns data
protection about any confirmed account takeover the same day.
