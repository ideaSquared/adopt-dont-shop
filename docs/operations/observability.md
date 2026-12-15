# Observability: logs, errors, alerts and analytics

The one page to read first. It says where each signal goes, how a developer reads it, how it was set up, and every
gotcha hit while setting it up on staging (November 2026). Step-by-step setup lives in the runbooks linked below;
this page explains how the pieces fit and what goes wrong.

Only **staging** exists today. Everything below says `staging`; production repeats it with `production-vars`,
`/opt/ads/production` and its own GlitchTip project and Statsig project.

## The picture

```
                       ┌──────────── staging server (Docker network ads-staging-network) ───────────┐
Browser (3 SPAs)       │                                                                             │
  Sentry SDK ──POST /api/v1/monitoring/errors──▶ gateway ──▶ glitchtip-web:8080 ◀── services (Sentry)│
  Statsig SDK ──▶ Statsig (events, replay)      │   │  logs ─▶ Loki ◀─ services' logs              │
                                                    │ metrics ─▶ Prometheus ─▶ Alertmanager ─┐     │
                       │                             │                                        │     │
                       │  cloudflared ── Cloudflare Tunnel ─┬─ ads-loki.adoptdontshop.app      │     │
                       │    (also carries the staging site: ├─ staging*.adoptdontshop.app      │     │
                       │     STAGING-SETUP.md step 7)       │                                  │     │
                       └────────────────────────────────────┼─ ads-glitchtip.adoptdontshop.app ┘     │
                                                            │                       │                 │
                            Cloudflare Access (service token / GitHub team)         ▼                 │
                                                            │          ideasquared-bot ─▶ Discord     │
                         Agent Idea: `idea logs ads`, `idea errors ads`   (ads-github channel)        │
```

| Signal            | Written by                                                     | Stored in                                                          | How a developer reads it                                                                             |
| ----------------- | -------------------------------------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| Backend logs      | every service, via `@ideasquared/log`                          | Loki (staging server)                                              | `idea logs ads` (sanitised, team-gated), or Grafana → Explore → Loki over an SSH tunnel              |
| Backend errors    | gateway (5xx) and services (unexpected errors), `@sentry/node` | GlitchTip, project `ads-staging`                                   | https://ads-glitchtip.adoptdontshop.app (GitHub sign-in, `AdoptDontShop` team), or `idea errors ads` |
| Frontend errors   | the three apps, `@sentry/react`, through the gateway tunnel    | GlitchTip, same project, tag `app` = `client` / `admin` / `rescue` | as above                                                                                             |
| New-issue alerts  | GlitchTip → ideasquared-bot                                    | Discord `ads-github`, **no** `@everyone`                           | Discord                                                                                              |
| Metric alerts     | Prometheus rules → Alertmanager → ideasquared-bot              | Discord `ads-github`; `@everyone` for **critical** only            | Discord                                                                                              |
| Product analytics | Statsig SDK (`logEvent`, consent-gated autocapture and replay) | Statsig project "AdoptDontShop Staging"                            | Statsig console                                                                                      |

## Errors (GlitchTip)

### What each error report carries

| Field            | Comes from                                                       | Notes                                                                                                                              |
| ---------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `release`        | `DEPLOY_SHA` in the host `.env`, read when each container starts | Same full 40-character SHA from the services and the apps for one deploy. Never baked into an image, so image reuse keeps working. |
| `environment`    | `DEPLOY_ENV`                                                     | `staging` / `production`. The apps used to report Vite `MODE` (always `production`).                                               |
| tag `request_id` | the gateway's `x-request-id`                                     | Same value as `requestId` on that request's log lines. See [From an error to its logs](#from-an-error-to-its-logs).                |
| tag `app`        | `initSentry`                                                     | Frontend only.                                                                                                                     |
| Stack frames     | source maps uploaded at image build, matched by debug ID         | Readable `src/…` frames only once source map upload is set up (runbook §6b).                                                       |

Personal data is scrubbed before sending: user email, username and IP are dropped; secret-looking keys are
redacted and PII-looking keys masked in `extra` and breadcrumbs (`packages/lib.observability/src/sentry.ts`,
`packages/observability/src/redact.ts`). Session replay is off by default.

### How frontend errors reach a private GlitchTip

GlitchTip only listens on the Docker network, so the browser SDK uses Sentry's `tunnel` option: it posts each
envelope to `POST /api/v1/monitoring/errors` on the site's own origin (staging serves `/api/` same-origin). The
gateway (`services/gateway/src/routes/monitoring-tunnel.ts`) forwards only envelopes whose DSN key and project
match `SENTRY_TUNNEL_DSN`, up to 1 MB and 60 per minute per IP, and passes GlitchTip's 429 back. The route is
public and CSRF-exempt because reports are sent before sign-in by the SDK's own `fetch`.

### Reading errors

- **Browser:** https://ads-glitchtip.adoptdontshop.app. Cloudflare asks for a GitHub sign-in and lets in members
  of `ideaSquared` / `AdoptDontShop`; then GlitchTip asks for your own GlitchTip account. Setup:
  agent-idea `docs/ads-tunnel.md` → "Staff browser access to GlitchTip".
- **Terminal:** `idea errors ads` lists the busiest unresolved issues; `--frames` adds `file:line` frames.
  It shows only the error **type** (`TypeError`), never the message, by design: messages are free text that can
  contain personal data. Read the message in GlitchTip.
- **Discord:** a `🐞 <type>` post per new issue (ideasquared-bot README → "GlitchTip alerts").

### From an error to its logs

Copy the issue's `request_id` tag, then in Grafana → Explore → Loki:

```
{service=~".+"} |= "<id>" | json | meta_requestId="<id>"
```

The id is at `meta.requestId` in each log line (Loki's `json` stage names it `meta_requestId`). From a terminal,
`idea logs ads --request-id <id>` returns the same request's lines, sanitised. The gateway reuses a caller's `x-request-id` only if it is 1–128 characters of
letters, digits and `. _ : -`; anything else is replaced by a fresh UUID, so a caller cannot put free text into
the logs.

## Alerts

- Rules: `infra/prometheus/rules/`, with promtool unit tests in `infra/prometheus/tests/` (CI runs them in
  "Validate Observability Config").
- **Every alert names its runbook** in the `runbook` annotation (a path under `docs/runbooks/`).
  `scripts/alert-runbooks.test.mjs` fails the build if an alert has none or points at a file that does not exist.
- **Every alert carries `env`** (`staging` / `production`): a Prometheus external label, set from the Compose
  project name by `docker-compose.observability.yml`. Staging and production post to the same Discord channel, so
  this label is what tells them apart.
- **Rising errors** (`rising-errors.yml`), all `warning`:
  - `ErrorLogsRising`: a service wrote more than 10 error-level log events in 15 minutes, at over 3x its own
    previous 24 hours (`log_events_total{level}`, counted by the shared logger). Catches failures that never
    return a 5xx: scheduled jobs, NATS subscribers. Runbook: [`rising-errors.md`](../runbooks/rising-errors.md).
  - `FailedLoginsRising`: more than 20 rejected logins in 15 minutes, at over 3x the previous 24 hours. Runbook:
    [`failed-login-spike.md`](../runbooks/failed-login-spike.md).
  - `PermissionDenialsRising`: more than 30 `PERMISSION_DENIED` handler calls in 15 minutes, at over 3x the
    previous 24 hours (`grpc_handler_duration_seconds_count{code="7",direction="in"}`). Runbook:
    [`suspicious-access.md`](../runbooks/suspicious-access.md).
  - `FailedTokenRefreshesRising`: more than 10 failed refreshes in 15 minutes
    (`auth_token_refreshes_total{outcome!="success"}`), at over 3x the previous 24 hours. Runbook:
    [`suspicious-access.md`](../runbooks/suspicious-access.md).
  - `FrontendErrorsRising`: more than 50 browser error reports forwarded to GlitchTip in 15 minutes, at over 3x
    the previous 24 hours (`gateway_frontend_error_reports_total{outcome="forwarded"}`, counted by the Sentry
    tunnel). Runbook: [`rising-errors.md`](../runbooks/rising-errors.md).
  - `CspViolationsRising` (`csp.yml`): more than 20 browser-reported Content-Security-Policy violations in 15
    minutes, at over 3x the previous 24 hours. Runbook: [`csp-violations.md`](../runbooks/csp-violations.md).
  - GlitchTip posts a new issue once, and again when one issue passes 20 events in 5 minutes (runbook §6c). This
    is the only rising-error alert that covers the three browser apps.
- Fixed-threshold error alerts: `HighErrorRate` (HTTP 5xx over 1%), `HighGrpcErrorRate`, and the `SLOBurnRate*`
  pairs (`critical` on the fast window).
- Routing: Alertmanager → ideasquared-bot `/alert/alertmanager/ads` → Discord. **Only `critical` firing alerts
  ping `@everyone`**; warnings and resolved alerts post without a ping. GlitchTip new-issue posts never ping.
- gRPC error-rate alerts (`HighGrpcErrorRate`, `SLOBurnRate*Grpc`) count only server faults: `UNKNOWN` 2,
  `DEADLINE_EXCEEDED` 4, `UNIMPLEMENTED` 12, `INTERNAL` 13, `UNAVAILABLE` 14, `DATA_LOSS` 15. Client answers such
  as `UNAUTHENTICATED` (a signed-out visitor) are not outages.
- `PublicEndpointDown` probes per-environment targets in `observability/prometheus/targets/<env>.yml`, copied to
  `active.yml` on every deploy and rollback. Staging probes `https://staging-api.adoptdontshop.app/ops/v1/catalog`
  with module `http_reachable` (200 **or 401**: the ops path is the only one Cloudflare Access lets through, and it
  answers 401 without a GitHub token), and `https://adoptdontshop.app/` with `http_2xx`, which is the probe that
  watches the server's own Let's Encrypt certificate.
- Silence noise during setup: Alertmanager UI over an SSH tunnel → **New silence**.

## From an alert to the cause

1. Discord post: the alert name, `env`, and the runbook path. Open the runbook.
2. `idea errors ads --env staging --frames` or GlitchTip: which error, in which release.
3. The GlitchTip issue's `request_id` tag → that request's log lines in Loki
   ([above](#from-an-error-to-its-logs)).
4. A log line's `meta.trace_id` → the request's spans in Tempo (Grafana → Explore → Tempo), across the gateway
   and every service it called.

Warnings are traceable the same way: `idea logs ads --level warn`, or `{level="warn"}` in Loki, each line with
its `requestId` and `trace_id`.

## Security signals

What is recorded today for running a safe platform, and what watches it.

| Signal                                             | Where                                                                                                                                           | Watched by                                                              |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Logins, registrations, token refreshes by outcome  | `auth_logins_total`, `auth_registrations_total`, `auth_token_refreshes_total`                                                                   | `FailedLoginsRising` (logins), `FailedTokenRefreshesRising` (refreshes) |
| Rate-limit hits and per-email login limiter trips  | `gateway_rate_limit_hits_total`, `gateway_login_email_ratelimit_trips_total`                                                                    | `GatewayRateLimitSpike`                                                 |
| Content-Security-Policy violations                 | `gateway_csp_violations_total{directive}` and a `csp violation reported` log line, from browser reports to `POST /api/v1/monitoring/csp-report` | `CspViolationsRising`                                                   |
| WebSocket handshake rejects, revoked-session drops | `gateway_ws_handshake_ratelimit_rejects_total`, `gateway_ws_revocation_disconnects_total`                                                       | nothing                                                                 |
| Every state change (`*.actionTaken`)               | `services/audit`, kept in Postgres                                                                                                              | admin app audit views; no alert                                         |
| Login history and active sessions per user         | admin app → Security Center                                                                                                                     | a person, during an incident                                            |
| GDPR erasure progress                              | `gdpr_sagas`                                                                                                                                    | `GdprSaga*` alerts                                                      |
| Permission denials                                 | `grpc_handler_duration_seconds_count{code="7"}`                                                                                                 | `PermissionDenialsRising`                                               |

Known gaps:

- Production does not exist yet. `idea logs ads --env production` and `idea errors ads --env production` fail
  until production's Loki and GlitchTip are behind the tunnel.
- The personal data breach runbook has two open TODOs for the owner: who decides whether to notify the ICO, and
  whether Adopt Don't Shop is controller or processor for each kind of data.
- Browsers report Content-Security-Policy violations with `report-uri` only; no `Reporting-Endpoints` header is
  sent, so a browser that drops `report-uri` in future would stop reporting.

## Analytics

Product analytics goes through one pipeline, **Statsig** (`logEvent`, consent-gated autocapture and session
replay). Needs `VITE_STATSIG_CLIENT_KEY` (a `client-…` key from the Statsig project's Keys & Environments) in
`staging-vars`. Staging has its own Statsig project, "AdoptDontShop Staging", because the SDK does not set an
environment tier and would otherwise count staging as production.

The earlier `lib.analytics` event tracking (`trackEvent` posting to the gateway's `/api/v1/analytics/events`,
which only wrote log lines) has been removed; every event it sent is now a Statsig event. `lib.analytics` still
exists, but only as the saved-report data layer behind the admin reports (see
[`ANALYTICS-REPORTS.md`](../ANALYTICS-REPORTS.md)).

No app reads a Statsig dynamic config any more (removed in #1856); settings belong in code. The gates read are `adopter_check_in_page` (app.client), the rollout of the adopter check-in page, and `rescue_recruitment_forms` (app.client), the rollout of the foster and volunteer forms on rescue pages.

## Setup checklist (staging)

Each item links to the step-by-step guide. Ticked items were done on 2026-11-29.

- [x] Loki and GlitchTip overlays on (`OBSERVABILITY_ENABLED`, `GLITCHTIP_ENABLED`): runbook §1–3.
- [x] GlitchTip org `ideasquared`, project `ads-staging`, admin user: runbook §6.
- [x] Backend errors: `SENTRY_DSN` in the host `.env`: runbook §6.
- [x] Frontend errors: `SENTRY_TUNNEL_DSN` (host `.env`) and `VITE_SENTRY_DSN` (`staging-vars`): runbook §6a.
- [x] Statsig staging project and `VITE_STATSIG_CLIENT_KEY`: runbook §6d.
- [x] Cloudflare Tunnel, Access service token for Agent Idea, `idea logs ads` / `idea errors ads`: agent-idea
      `docs/ads-tunnel.md` §1–6.
- [x] Staff browser access to GlitchTip (GitHub sign-in, `GLITCHTIP_DOMAIN`): agent-idea `docs/ads-tunnel.md`.
- [ ] Invite each developer to GlitchTip: runbook §6 step 4.
- [ ] GlitchTip alerts to Discord, new issue and 20 events in 5 minutes: runbook §6c.
- [ ] ideasquared-bot: show the `env` label in the Discord post. Today (`src/alert.ts`) it prints the alert
      name, summary, description and `Runbook: <path>` as plain text, and ignores `env`, so a post does not yet
      say which environment fired.
- [ ] Frontend source maps: runbook §6b.
- [ ] Production: repeat with `production-vars`, `/opt/ads/production`, a production GlitchTip project and Statsig
      project.

## Gotchas

Every one of these cost time on staging. Most are now also called out in the step they belong to.

### GlitchTip and DSNs

| Gotcha                   | What happens                                                                                                                                                                                                      | Do this                                                                                                                                                       |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DSN port                 | GlitchTip shows its DSN as `http://<key>@localhost:8000/<id>`. Port 8000 is only the **host** port for the SSH tunnel. With `glitchtip-web:8000` the gateway answers `502 {"error":"error tracker unreachable"}`. | Inside Docker use `glitchtip-web:**8080**`: `SENTRY_DSN=http://<key>@glitchtip-web:8080/<id>`, and the same for `SENTRY_TUNNEL_DSN`.                          |
| Project id               | The DSN ends in a **number** (for example `/1`), not the slug `ads-staging`. A slug makes the gateway refuse every report.                                                                                        | Copy the number from the DSN. `VITE_SENTRY_DSN` must use the same key and number; its host is only a label (`staging.adoptdontshop.app`).                     |
| Same project             | Frontend and backend share `ads-staging`, so `SENTRY_TUNNEL_DSN` = `SENTRY_DSN`.                                                                                                                                  | Copy it: `grep '^SENTRY_DSN=' .env \| sed 's/^SENTRY_DSN=/SENTRY_TUNNEL_DSN=/' >> .env`.                                                                      |
| `GLITCHTIP_DOMAIN`       | Defaults to `http://localhost:8000`. Links (Discord posts, invites) point there, and the login's CSRF check rejects other hosts.                                                                                  | Set `GLITCHTIP_DOMAIN=https://ads-glitchtip.adoptdontshop.app`. After that, logging in through the SSH tunnel may fail with a CSRF error: use the public URL. |
| Duplicate `.env` lines   | Appending with `echo >>` twice left two `GLITCHTIP_DOMAIN` lines. Compose uses the last one, which hides mistakes.                                                                                                | Check with `grep -c '^NAME=' .env`; replace with `sed -i '/^NAME=/d' .env && echo 'NAME=value' >> .env`.                                                      |
| No email                 | `EMAIL_URL` is `consolemail://`: GlitchTip prints emails to its log. Open sign-up is off.                                                                                                                         | Invite in Members, then `docker logs staging-glitchtip-web-1 2>&1 \| grep -iE 'invit\|accept' \| tail` for the link.                                          |
| Testing from the console | An error thrown directly in the DevTools console is not captured.                                                                                                                                                 | `setTimeout(() => { throw new Error('test') })`.                                                                                                              |
| Terse `idea errors ads`  | Shows `Error` and no message.                                                                                                                                                                                     | By design (see above); open the issue in GlitchTip.                                                                                                           |

### Host `.env` and containers

| Gotcha                            | What happens                                                    | Do this                                                                                                                                                 |
| --------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docker restart`                  | Keeps the old environment. A changed `.env` value does nothing. | Recreate: `cd /opt/ads/staging && docker compose -f docker-compose.staging.yml $(bash scripts/deploy-overlay-args.sh) --env-file .env up -d [service]`. |
| Check what a container really has |                                                                 | `docker exec <container> printenv NAME`; hide secrets with `\| sed -E 's#//[^@]+@#//<key>@#'`.                                                          |
| Backend Sentry on                 |                                                                 | `docker logs <gateway> 2>&1 \| grep -i sentry` shows `Sentry initialized successfully`; check its timestamp is after your change.                       |

### GitHub build variables (`VITE_*`, `SENTRY_*`)

| Gotcha                                  | What happens                                                                                                                                                  | Do this                                                                                                                                                                                                                                                                                                                  |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Which environment                       | Build values are read from the **`staging-vars`** environment. `staging` is only the deploy approval gate and is never read by a build.                       | Put them in `staging-vars`.                                                                                                                                                                                                                                                                                              |
| Variables vs secrets                    | A `VITE_*` value saved as an **environment secret** is invisible to the build (it reads `vars.*`).                                                            | `VITE_*`, `SENTRY_URL`, `SENTRY_ORG`, `SENTRY_PROJECT_*` are **variables**. `SENTRY_AUTH_TOKEN` and `SENTRY_ACCESS_CLIENT_*` are **secrets**.                                                                                                                                                                            |
| Changing a value doesn't reach the site | An app image is reused only when its content key, which hashes the build values, matches, so a changed `staging-vars` value makes the next deploy rebuild it. | After changing a value, run `ship deploy ads staging`; the `build-and-push` log shows `build app-client`, not `reuse`. (Before the image-reuse fix, a new `main` commit was needed.) Check the browser console: `VITE_SENTRY_DSN is not set` / `VITE_STATSIG_CLIENT_KEY is not set` mean the build didn't get the value. |
| Old page in the browser                 | A tab opened before the deploy keeps the old bundle (`index-<hash>.js`).                                                                                      | Reload in a fresh tab; compare the bundle hash in the console.                                                                                                                                                                                                                                                           |
| Did the build get the value?            |                                                                                                                                                               | The build log prints each `VITE_*` build arg; an empty value means it wasn't found where the build looked.                                                                                                                                                                                                               |

### Cloudflare Access

| Gotcha                                            | What happens                                                                                                                                                                                        | Do this                                                                                                                                                                                                                                                 |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wrong hostname on the app                         | The new GlitchTip app was saved with subdomain `ads-staging`, so it protected a hostname that doesn't exist and GlitchTip was public.                                                               | After any Access change: `curl.exe -sI https://ads-glitchtip.adoptdontshop.app/ \| findstr /i "HTTP location"` (Windows) or `curl -sI … \| grep -iE '^(HTTP\|location)'`. Expect `302` to `ideasquared.cloudflareaccess.com`; `200` means it is public. |
| Moving a hostname between apps                    | Between removing it from one app and saving the other, it is unprotected.                                                                                                                           | Do both edits back to back and run the curl check straight after.                                                                                                                                                                                       |
| Team name case                                    | Cloudflare matches the team's **display name**, `AdoptDontShop`, not the slug.                                                                                                                      | Type it exactly in the Allow policy.                                                                                                                                                                                                                    |
| "Your browser did something unexpected"           | Access lost the login cookie, typically in a private window or with a privacy extension.                                                                                                            | Use a normal window, or allow extensions/cookies for `cloudflareaccess.com` and `github.com`. Not a setup fault if a normal window works.                                                                                                               |
| Service token vs API token                        | A Cloudflare **API token** (`cfat_…`) sent as an Access header gets the Access login page back.                                                                                                     | Access needs a **service token** (Client ID ending `.access` + Client Secret).                                                                                                                                                                          |
| Windows                                           | `head` and `grep` don't exist in PowerShell/cmd.                                                                                                                                                    | Use `curl.exe` and `findstr`.                                                                                                                                                                                                                           |
| Wrong domain on a hostname                        | The Domain dropdown starts on another domain of the account. `staging-api` was saved on it in both staging applications, so no application covered the real hostname and it was public until fixed. | Check the full hostname on every entry before saving, then run the checks in STAGING-SETUP.md step 7c. The edge nginx now answers such a request with 403.                                                                                              |
| 403 on a staging hostname                         | The request reached the server without the header Access adds: the hostname has a tunnel route but no Access application covers it.                                                                 | Fix the application's hostname (STAGING-SETUP.md step 7a).                                                                                                                                                                                              |
| 404 from the ops path with `curl -I`              | `-I` sends HEAD, and `/ops/v1/catalog` answers GET only.                                                                                                                                            | Use `curl -s -o /dev/null -w '%{http_code}'` (Windows: `-o NUL`). Expect 401.                                                                                                                                                                           |
| No output from `curl -s` right after the cut-over | The PC still has the old DNS record, which points at the server, where a staging hostname is now refused.                                                                                           | `ipconfig /flushdns` (Windows), then run it without `-s` to see the error.                                                                                                                                                                              |
| "Protect with Access" on `staging-api`            | cloudflared refuses the ops path, which carries no Access signature: `eng ops ads` and the uptime probe fail.                                                                                       | Turn it on for `staging`, `staging-admin` and `staging-rescue` only.                                                                                                                                                                                    |

### Deploys and observability overlays

See [`deploy-stack-down.md`](../runbooks/deploy-stack-down.md) for the full history. In short: a container whose
healthcheck can never pass aborts `docker compose up -d` after the app containers were recreated, leaving the
stack down. Distroless and minimal images (Loki 3.x, Tempo, GlitchTip 7) have no `wget`/`curl`; busybox `wget`
doesn't fall back from `localhost` to IPv4 (use `127.0.0.1`); Compose clears an image's `CMD` when a service sets
`entrypoint:`; postgres with `cap_drop: ALL` needs `cap_add` for `CHOWN`, `DAC_OVERRIDE`, `FOWNER`, `SETGID`,
`SETUID`.

## Known issues

| Issue                                      | Effect                                                                                                                                                                                                                                                                                                                                                                                                                              | Status                                                                                                                            |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Image reuse ignores `staging-vars` changes | Fixed: an app image is reused only when its content key (which includes the build values) matches.                                                                                                                                                                                                                                                                                                                                  | Fixed by the image-reuse content-key PR; no action.                                                                               |
| `publish-images` fails on `main`           | "Expected 4 pushed images, got 5" in the sign step, so no signed `<sha>-staging` app images are published and `ship deploy` builds the apps itself. That build reads **repository-level** variables, so `SENTRY_*` must also be set at repository level for source map upload. Cause: the "Choose what to build" jq filter did not drop the promoted service, so the bake built and pushed it again and the sign step saw it twice. | Fixed by the PR "count promoted images when signing release images".                                                              |
| Flaky `services/pets` integration tests    | "pet views (real Postgres)" tests rebuilt the schema per test inside a 10 s timeout and sometimes timed out on CI, cascading into `schema "pets" already exists`.                                                                                                                                                                                                                                                                   | Fixed: the schema is migrated once per file (#1860) and a failed setup drops its own schema; the setup hook has a 120 s timeout.  |
| CSP blocks inline styles on the client     | sonner (toasts, bundled in `legal-lib-*.js`) injected a `<style>` element that `style-src 'self'` blocks, so toasts were unstyled.                                                                                                                                                                                                                                                                                                  | Fixed: sonner was replaced by an in-house `Toaster` / `toast` in `lib.components`, styled by vanilla-extract (a static CSS file). |
| Release Please fails on `main`             | With no `v1.0.0` tag or release, each run pages through 500 commits of GraphQL calls; GitHub intermittently returns an HTML 5xx page and release-please does not retry. Doesn't block deploys.                                                                                                                                                                                                                                      | Fixed by this PR: the workflow retries the action once after 60 s.                                                                |
| Source maps on GlitchTip 7                 | One third-party report of sentry-cli storing empty files in GlitchTip.                                                                                                                                                                                                                                                                                                                                                              | Verify on the first upload (runbook §6b step 8).                                                                                  |

## Where everything is

| Topic                                                              | Document                                                                                                                           |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| Turning the stack on, DSNs, source maps, alerts                    | [`runbooks/observability-enable.md`](../runbooks/observability-enable.md)                                                          |
| Errors rising, failed logins rising                                | [`runbooks/rising-errors.md`](../runbooks/rising-errors.md), [`runbooks/failed-login-spike.md`](../runbooks/failed-login-spike.md) |
| A deploy took the stack down                                       | [`runbooks/deploy-stack-down.md`](../runbooks/deploy-stack-down.md)                                                                |
| Prometheus/Grafana/Loki down                                       | [`runbooks/observability-stack-down.md`](../runbooks/observability-stack-down.md)                                                  |
| Maintenance mode (gateway file switch; there is no Statsig switch) | [`runbooks/maintenance-mode.md`](../runbooks/maintenance-mode.md)                                                                  |
| Personal data breach (who decides, the ICO 72-hour report)         | [`runbooks/personal-data-breach.md`](../runbooks/personal-data-breach.md)                                                          |
| SLOs and alert severities                                          | [`slo.md`](../slo.md), [`runbooks/README.md`](../runbooks/README.md)                                                               |
| Tunnel, Access, `idea logs/errors ads`, staff access to GlitchTip  | agent-idea [`docs/ads-tunnel.md`](https://github.com/ideaSquared/agent-idea/blob/main/docs/ads-tunnel.md)                          |
| Alertmanager and GlitchTip → Discord                               | ideasquared-bot [`README.md`](https://github.com/ideaSquared/ideasquared-bot/blob/master/README.md)                                |
| Feature flags (Statsig)                                            | [`apps/client/src/docs/STATSIG_FEATURE_FLAGS.md`](../../apps/client/src/docs/STATSIG_FEATURE_FLAGS.md), `feature-flags` skill      |
| Environment variables                                              | [`env-reference.md`](../env-reference.md)                                                                                          |
