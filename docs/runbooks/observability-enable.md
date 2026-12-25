# Enabling the self-hosted observability stack (ADS-1041)

> **Audience:** operator provisioning the stack on a host (not a paged incident).
> **Last reviewed:** 2026-11-29
> **Related alerts:** none — this is a setup guide. Once the stack is up, the
> `infra/prometheus/rules/` alerts route via Alertmanager to the ideasquared-bot, which posts them to Discord (step 4).
> For the stack itself falling over later, see
> [`observability-stack-down.md`](./observability-stack-down.md).

Start with [`docs/operations/observability.md`](../operations/observability.md):
how logs, errors, alerts and analytics fit together, how developers read them,
and every gotcha hit while setting up staging.

Setup guide (not a firefighting runbook) for turning on the self-hosted
observability + error-tracking stacks in staging/production. Everything is
**opt-in and off by default** — the app stack is unchanged until you complete
these steps.

## What you get

| Overlay                            | Services                                                      | Signals                                          |
| ---------------------------------- | ------------------------------------------------------------- | ------------------------------------------------ |
| `docker-compose.observability.yml` | Prometheus, Loki, Tempo, Grafana, Alertmanager                | metrics, logs, traces, dashboards, alert routing |
| `docker-compose.glitchtip.yml`     | GlitchTip (one process: web + tasks) + its own Postgres/Redis | backend error tracking (Sentry-compatible)       |

The two are independent — enable either or both.

> ⚠️ **Capacity first.** These add ~5 (observability) + ~4 (GlitchTip)
> containers to a single host the production-readiness review already flags as
> near its memory/DB-connection ceiling (ADS-1039). Check `docker stats` and
> free RAM/disk headroom before enabling, and prefer enabling on **staging
> first**. If the host can't take it, the alternative is a dedicated monitoring
> VPS (move the overlay there and point the endpoints at it).

## 1. Provision files onto the host

Nothing to copy by hand: since ADS-1312, every deploy (`deploy.yml`'s "Copy
deploy config to server" step) ships the overlay compose files, `observability/`
and `infra/prometheus/rules/` to `/opt/ads/<env>/`, overwriting what is there.
The one exception is the git-ignored secret in step 4, which you create on the
host. For reference, the host ends up with:

```
/opt/ads/<env>/
├── docker-compose.observability.yml
├── docker-compose.glitchtip.yml          # only if enabling GlitchTip
├── infra/prometheus/rules/               # the SLO + host/datastore/burn-rate alert rules
└── observability/
    ├── prometheus/prometheus.yml
    ├── prometheus/targets/<env>.yml      # per-environment synthetic-probe targets — see step 2a
    ├── prometheus/targets/active.yml     # written by the deploy from <env>.yml, not shipped
    ├── blackbox/blackbox.yml             # synthetic-probe module config
    ├── loki/loki-config.yaml
    ├── tempo/tempo.yaml
    ├── alertmanager/alertmanager.yml
    ├── alertmanager/secrets/             # notifier secrets (see step 4)
    └── grafana/provisioning/             # datasources + dashboards
```

`docker-compose.observability.yml` also brings up `node-exporter`, `cadvisor`,
`postgres-exporter`, `redis-exporter`, `nats-exporter` and `blackbox-exporter` (ADS-1313 /
ADS-1307d) — no separate provisioning step for these; they start with the rest
of the overlay and reuse the `db_password` / `redis_password` secrets the base
compose file already provisions.

### 2a. Synthetic probe targets (nothing to do on the host)

The `blackbox-public-endpoints` job in `observability/prometheus/prometheus.yml`
probes each environment's public hostname. Prometheus config has no env-var
interpolation and every deploy overwrites `observability/` on the host, so
the targets live in the repo, one file per environment, and are never edited
on the host:

| File                                              | Probes                               | Blackbox module  | Passes on            |
| ------------------------------------------------- | ------------------------------------ | ---------------- | -------------------- |
| `observability/prometheus/targets/staging.yml`    | `https://staging.adoptdontshop.app/` | `http_reachable` | 200 or 401, over TLS |
| `observability/prometheus/targets/production.yml` | `https://adoptdontshop.app/`         | `http_2xx`       | 2xx                  |
| `observability/prometheus/targets/dev.yml`        | nothing (local dev stack)            | —                | —                    |

On every deploy and rollback, `scripts/deploy-probe-targets.sh <env>` copies
`targets/<env>.yml` to `targets/active.yml`, which
`docker-compose.observability.yml` mounts into Prometheus as a `file_sd`
file. Prometheus picks up a changed file on its own; the deploy's reload
(`scripts/deploy-reload-prometheus.sh`) covers a changed `prometheus.yml`.

Staging is behind Cloudflare Access, which answers an anonymous request with a
redirect to its sign-in page without reaching the server. So the staging probe
targets the one path Access lets through, the ops contract
(`https://staging-api.adoptdontshop.app/ops/v1/catalog`), where `service-ops`
answers a request without a GitHub token with 401. The probe gets no
credentials: a 401 proves DNS, TLS, the Cloudflare Tunnel, the edge nginx and
`service-ops` are up, which is what `PublicEndpointDown` is for. Whether the
rest of the app is healthy is covered by the `service-down` and error-rate
alerts. Staging also probes `https://adoptdontshop.app/` (the landing page) with
`http_2xx`. The staging hostnames show Cloudflare's certificate, so the apex is
the probe that feeds `TlsCertificateExpiringSoon` with the Let's Encrypt
certificate certbot renews on this server.

To change a target, edit the file by PR. Modules are defined in
`observability/blackbox/blackbox.yml`; `scripts/deploy-probe-targets.test.mjs`
checks that each target file names a module that exists.

## 2. Set host `.env` values

Add to `/opt/ads/<env>/.env` (see `docs/env-reference.md` for the full list):

```env
# Turn the overlay(s) on for this host
OBSERVABILITY_ENABLED=true
GLITCHTIP_ENABLED=true            # only if enabling GlitchTip

# Point services at the in-network backends
LOKI_URL=http://loki:3100
OTEL_EXPORTER_OTLP_ENDPOINT=http://tempo:4318
OTEL_TRACES_SAMPLER=parentbased_traceidratio
OTEL_TRACES_SAMPLER_ARG=0.1

# Grafana admin (required — Grafana refuses to start without it)
GF_SECURITY_ADMIN_PASSWORD=<random>

# GlitchTip (required when GLITCHTIP_ENABLED=true)
GLITCHTIP_SECRET_KEY=<random 50+ chars>
GLITCHTIP_DB_PASSWORD=<random>
GLITCHTIP_REDIS_PASSWORD=<random>
GLITCHTIP_DOMAIN=http://localhost:8000   # the URL GlitchTip serves itself on
                                          # (docker-compose.glitchtip.yml).
                                          # Once staff reach it through Cloudflare
                                          # Access, set the public URL instead:
                                          # https://ads-glitchtip.adoptdontshop.app
```

Each name must appear **once**. Appending with `echo … >> .env` twice leaves two
lines and Compose silently uses the last. Check with
`grep -c '^GLITCHTIP_DOMAIN=' .env` (expect `1`); to replace a value use
`sed -i '/^NAME=/d' .env && echo 'NAME=value' >> .env`.

A changed `.env` value only reaches a container when Compose **recreates** it.
`docker restart` keeps the old environment. Recreate with:

```bash
cd /opt/ads/<env> && docker compose -f docker-compose.<env>.yml $(bash scripts/deploy-overlay-args.sh) --env-file .env up -d [service]
```

These three secrets never reach the containers as plaintext env — `deploy.yml`
(via `scripts/deploy-glitchtip-secrets.sh`, only when `GLITCHTIP_ENABLED=true`)
materialises them into the file-mounted Docker secrets
`docker-compose.glitchtip.yml` mounts (`secrets/glitchtip_db_password`,
`secrets/glitchtip_secret_key`, `secrets/glitchtip_redis_password`), the same
pattern as the base stack's `db_password`/`redis_password` (see
`secrets/README.md`).

Leave `SENTRY_DSN` unset for now — you mint it from GlitchTip in step 6.

## 3. Deploy

> ⚠️ **One unhealthy overlay container takes the app down.** If any container
> in an overlay fails its healthcheck, `docker compose up -d` stops part-way,
> after it has already recreated the app containers, and leaves them stopped.
> The deploy's auto-rollback never runs. The first staging enable hit this four
> times. Before the first deploy with an overlay on, start the overlay alone
> with `--no-deps` and check every container comes up, as described in
> [`deploy-stack-down.md`](./deploy-stack-down.md#fix-and-re-enable) step 2.
> If a deploy does take the stack down, that runbook brings it back.

Re-run `.github/workflows/deploy.yml` for the environment. With the flags set,
the deploy layers the overlay(s) into `docker compose up -d` automatically.
(Manual equivalent on the host:
`docker compose -f docker-compose.<env>.yml -f docker-compose.observability.yml --env-file .env up -d`.)

Confirm containers are healthy: `docker compose -f docker-compose.<env>.yml -f docker-compose.observability.yml ps`.

## 4. Wire Alertmanager (webhook secrets)

`alertmanager.yml` ships with **active** receivers: `ads-bot` (both `critical`
and `warning`) and `deadman`. There is nothing to uncomment. Alertmanager no
longer posts to Discord itself: `ads-bot` is a webhook to the ideasquared-bot
Worker (`/alert/alertmanager/ads`), which posts to Discord (only a firing
`critical` alert pings `@everyone`; warnings and resolved alerts don't) and
reads the severity from each alert's `severity` label. Each alert also carries
an `env` label (`staging` / `production`), set from the Compose project name.

- **`ads-bot` auth** reuses `ALERT_SECRET`, the same value that signs
  service-ops' break-glass alerts. Nothing to create by hand: `deploy.yml`
  passes it as `SECRET_ALERT_SECRET`, `scripts/deploy-secrets.sh` writes
  `secrets/alert_secret`, and the observability overlay mounts it into the
  Alertmanager container as the `alert_secret` Docker secret
  (`/run/secrets/alert_secret`). If the GitHub secret is unset the file is
  empty and the bot rejects the alerts, so set `ALERT_SECRET` first
  ([`docs/SECRETS-MANAGEMENT.md`](../SECRETS-MANAGEMENT.md)).
- **`deadman`** needs a file you create by hand, and it **must exist before the
  container starts** or Alertmanager fails to load the config.

1. Create a check on a dead-man's-switch service (e.g.
   [Healthchecks.io](https://healthchecks.io) or [Cronitor](https://cronitor.io)):
   period matching the Watchdog route's `repeat_interval` (5m,
   `observability/alertmanager/alertmanager.yml`), grace period covering at
   least one missed cycle. Copy its ping URL.
2. Write it to the secret file on the host (git-ignored, mounted read-only at
   `/etc/alertmanager/secrets/`):

   ```bash
   cd /opt/ads/<env>
   printf '%s' '<deadman-switch-ping-url>' \
     > observability/alertmanager/secrets/deadman_webhook_url
   chmod 711 observability/alertmanager/secrets
   chmod 644 observability/alertmanager/secrets/deadman_webhook_url
   ```

   Not `600`: Alertmanager runs as `nobody` inside its container, with no
   capabilities, so it can't read a file only `deploy` can. The `711`
   directory lets it open the file by name without being able to list it.

3. Redeploy (or `up -d alertmanager`) so the container picks up the
   `alert_secret` mount, then reload after any later secret edit:

   ```bash
   docker compose -f docker-compose.<env>.yml -f docker-compose.observability.yml \
     up -d alertmanager
   ```

4. After changing a secret file later, reload Alertmanager so it re-reads it:

   ```bash
   docker compose -f docker-compose.<env>.yml -f docker-compose.observability.yml \
     kill -s HUP alertmanager
   ```

5. Validate the running config:

   ```bash
   docker compose -f docker-compose.<env>.yml -f docker-compose.observability.yml \
     exec alertmanager amtool check-config /etc/alertmanager/alertmanager.yml
   # Expected: "Checking '/etc/alertmanager/alertmanager.yml'  SUCCESS" and
   # both receivers (ads-bot, deadman) listed.
   ```

Escalation path and response SLAs for each severity: see
[`README.md`](./README.md#severity--routing) and
[`docs/slo.md`](../slo.md#severity--on-call).

## 5. Reach Grafana

Grafana has no public port. Tunnel to it:

```
ssh -L 3030:localhost:3030 deploy@$HOST   # then browse http://localhost:3030
```

Log in as `admin` / `GF_SECURITY_ADMIN_PASSWORD`. The Prometheus, Loki, and
Tempo datasources and the three dashboards (`service-overview`,
`domain-operations`, `audit-events`) are provisioned automatically.

## 6. GlitchTip project + DSN (if enabled)

1. Open GlitchTip and create an org + project in the UI (staging: org
   `ideasquared`, project `ads-staging`).
   - Before staff access is set up: SSH tunnel to the host loopback port,
     `ssh -L 8000:localhost:8000 deploy@$HOST`, then http://localhost:8000.
     Create the first admin with
     `docker exec -it <env>-glitchtip-web-1 ./manage.py createsuperuser`.
   - After staff access is set up (agent-idea `docs/ads-tunnel.md`, "Staff
     browser access to GlitchTip"): https://ads-glitchtip.adoptdontshop.app with
     a GitHub sign-in. The SSH tunnel may then fail with a CSRF error, because
     `GLITCHTIP_DOMAIN` names the public URL.
2. Copy the project DSN from Settings → Projects → `<project>` → Client Keys
   (DSN) and set it in the host `.env`, **rewriting the host and port**:
   `SENTRY_DSN=http://<publicKey>@glitchtip-web:8080/<projectId>`
   - GlitchTip shows `localhost:8000`, the _host_ port for the SSH tunnel.
     Inside Docker it listens on **8080**. With `:8000` nothing can send to it
     (the gateway tunnel answers `502 {"error":"error tracker unreachable"}`).
   - `<projectId>` is the **number** at the end of the DSN, not the slug.
3. Re-deploy (or recreate the services, see §2) so they pick it up.
   `initializeSentry` activates automatically (NODE_ENV is production/staging).
   Check: `docker logs <gateway container> 2>&1 | grep -i sentry` prints
   `Sentry initialized successfully` with a timestamp after your change.
4. Invite each developer. GlitchTip has no mail server here (`EMAIL_URL` is
   `consolemail://`, so emails go to its log) and open sign-up is off:
   - In GlitchTip: the org → Settings → Members → **Invite member**, role
     **Member**.
   - On the host:
     `docker logs <env>-glitchtip-web-1 2>&1 | grep -iE 'invit|accept' | tail -10`
     and send the `https://…` link to the developer privately.
   - To remove someone: delete them in Members and remove them from the
     `AdoptDontShop` GitHub team (Cloudflare refuses them at their next
     sign-in; Zero Trust → My Team → Users → Revoke session to cut access now).

### 6a. Frontend errors (the three SPAs)

GlitchTip is private, so browsers cannot send to it. The apps send their Sentry
envelopes to the gateway (`POST /api/v1/monitoring/errors` on the API host), and
the gateway forwards them to GlitchTip on the Docker network. It forwards only
envelopes for the configured key and project, up to 1 MB, 60 per minute per IP.

1. Pick the project for frontend errors: the backend one, or a separate one
   (for example `ads-staging-web`) to keep them apart. Copy its DSN. Staging
   uses the backend project, `ads-staging`. `idea errors ads` reads only that
   project, so a separate project's frontend errors would not appear there.
2. In the host `.env`, give the gateway that DSN, with the host rewritten to the
   Docker name and port **8080** (see §6):
   `SENTRY_TUNNEL_DSN=http://<publicKey>@glitchtip-web:8080/<projectId>`
   With the same project as the backend, copy the existing line:
   `grep '^SENTRY_DSN=' .env | sed 's/^SENTRY_DSN=/SENTRY_TUNNEL_DSN=/' >> .env`
3. In GitHub, Settings → Environments → `staging-vars` (or `production-vars`),
   set the variable `VITE_SENTRY_DSN` to the same key and project on the public
   site: `https://<publicKey>@staging.adoptdontshop.app/<projectId>`. The host
   is only a label (the SDK sends to the tunnel), and the DSN is public by
   design: it only names the project and grants no read access.
   - It must be an **Environment variable** in **`staging-vars`**. Not an
     environment secret (the build reads `vars.*` and never sees secrets) and
     not the `staging` environment (that is only the deploy approval gate).
   - The key and project number must match `SENTRY_TUNNEL_DSN`, or the gateway
     answers 400 to every report.
4. Deploy. An app image is reused only when its build values match, so
   `ship deploy ads staging` rebuilds the apps after a `staging-vars` change; no
   new `main` commit is needed (the `build-and-push` log shows `build app-client`
   rather than `reuse`). Check the route:

   ```bash
   # 400 "unknown project" means the route is on. 404 means SENTRY_TUNNEL_DSN is unset.
   curl -s -X POST https://staging.adoptdontshop.app/api/v1/monitoring/errors \
     -H 'content-type: text/plain' --data '{"dsn":"https://x@example.com/0"}'
   ```

5. Open the site in a fresh tab. The DevTools console must **not** show
   `[observability] VITE_SENTRY_DSN is not set`; if it does, the build didn't
   get the variable (check step 3, then rebuild as in step 4). Then run, in the
   console:

   ```js
   setTimeout(() => {
     throw new Error('glitchtip frontend test');
   });
   ```

   An error thrown directly in the console is not captured; `setTimeout` makes
   it a page error. In the Network tab, `POST /api/v1/monitoring/errors` should
   answer **200**:

   | Answer                          | Meaning                                                                                                                                                                                                                            |
   | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | 200                             | Forwarded. The issue appears in GlitchTip with the `app` tag (`client`, `admin` or `rescue`) and in `idea errors ads`.                                                                                                             |
   | 400 `unknown project`           | `VITE_SENTRY_DSN`'s key or project number differs from `SENTRY_TUNNEL_DSN`.                                                                                                                                                        |
   | 404                             | `SENTRY_TUNNEL_DSN` is unset in the gateway (recreate it after editing `.env`).                                                                                                                                                    |
   | 502 `error tracker unreachable` | The gateway can't reach GlitchTip: usually `:8000` instead of `:8080` in `SENTRY_TUNNEL_DSN`. Test from the gateway: `docker exec <gateway> node -e "fetch('http://glitchtip-web:8080/_health/').then(r=>console.log(r.status))"`. |
   | no request                      | The apps have no DSN (see the console warning above).                                                                                                                                                                              |

   Resolve the test issue in GlitchTip afterwards.

### 6b. Frontend source maps

Without source maps, frontend stack traces in GlitchTip are minified. Each
frontend image build (`Dockerfile.app`, `scripts/upload-sourcemaps.sh`) can
inject debug IDs into the bundle and upload its `.map` files to GlitchTip, then
deletes them from the image (nginx also answers 404 for any `*.map`). Matching
is by debug ID, so it works whatever `release` the SDK reports.

GlitchTip is private, so CI reaches it through the Cloudflare Tunnel hostname
`https://ads-glitchtip.adoptdontshop.app`, which Cloudflare Access protects
(set up in agent-idea's `docs/ads-tunnel.md`). The upload sends a service
token's `CF-Access-Client-Id` / `CF-Access-Client-Secret` headers. GlitchTip 7
accepts sentry-cli's debug-ID uploads (chunk upload + artifact bundle assemble).

Until every step is done, the build logs `WARNING: ... skipping the source map
upload` and the image is built as before. A failed upload (wrong token, Access
refusing, GlitchTip down) is also only a `WARNING` in the build log, never a
failed build: a deploy is not blocked by its error tracker. Look for the
`Uploaded the source maps in ...` line in the `publish-images` job's bake log
to confirm an upload.

1. **Relative chunk-upload URL.** `docker-compose.glitchtip.yml` sets
   `GLITCHTIP_CHUNK_UPLOAD_USE_RELATIVE_URL=true`, so GlitchTip tells sentry-cli
   to post chunks back to the host it called, not to `GLITCHTIP_DOMAIN`
   (`http://localhost:8000`, unreachable from CI). Deploy once with this change
   so the running GlitchTip has it.
2. **GlitchTip auth token.** Open GlitchTip
   (https://ads-glitchtip.adoptdontshop.app, or the SSH tunnel before staff
   access exists) as a member of the `ideasquared` organization. Profile → Auth Tokens →
   **Create**, label it `ads-ci-sourcemaps`, and tick `project:releases` (the
   scope GlitchTip's chunk-upload and artifact-bundle endpoints accept, along
   with the broader `project:write` / `project:admin`) and `project:read`.
   Nothing else. Copy the token.
3. **Cloudflare Access service token.** Zero Trust → Access controls → Service
   credentials → Service Tokens → **Create service token**. Name it
   `ads-ci-sourcemaps`, Duration **Non-expiring** (or set a reminder to rotate
   it before it expires: an expired token only turns into upload warnings).
   Copy the Client ID and Client Secret; the secret is shown once.
4. **Let it through Access.** Zero Trust → Access controls → Applications →
   the application that covers `ads-glitchtip.adoptdontshop.app` (on staging
   that is the GlitchTip-only app created for staff access, not
   `ads-staging-observability`, which now covers Loki only) → Policies → the
   **Service Auth** policy → Include → Service Token → add `ads-ci-sourcemaps`
   next to `agent-idea`. Save. If GlitchTip still shares an application with
   Loki, the CI token could read staging logs too; split them first (agent-idea
   `docs/ads-tunnel.md`, "Staff browser access to GlitchTip").
5. **Check the route** from any machine (expect JSON whose `url` starts with
   `/api/0/`, not `http://localhost`, and whose `accept` lists
   `artifact_bundles`):

   ```bash
   curl -s https://ads-glitchtip.adoptdontshop.app/api/0/organizations/ideasquared/chunk-upload/ \
     -H "CF-Access-Client-Id: <client id>" -H "CF-Access-Client-Secret: <client secret>" \
     -H "Authorization: Bearer <glitchtip token>"
   ```

6. **GitHub settings.** Settings → Environments → `staging-vars`:

   | Kind     | Name                          | Value                                      |
   | -------- | ----------------------------- | ------------------------------------------ |
   | Secret   | `SENTRY_AUTH_TOKEN`           | the GlitchTip token from step 2            |
   | Secret   | `SENTRY_ACCESS_CLIENT_ID`     | the service token's Client ID (step 3)     |
   | Secret   | `SENTRY_ACCESS_CLIENT_SECRET` | the service token's Client Secret (step 3) |
   | Variable | `SENTRY_URL`                  | `https://ads-glitchtip.adoptdontshop.app/` |
   | Variable | `SENTRY_ORG`                  | `ideasquared`                              |
   | Variable | `SENTRY_PROJECT_CLIENT`       | `ads-staging`                              |
   | Variable | `SENTRY_PROJECT_ADMIN`        | `ads-staging`                              |
   | Variable | `SENTRY_PROJECT_RESCUE`       | `ads-staging`                              |

   The project must be the one `VITE_SENTRY_DSN` names (6a). `docker.yml`'s
   `publish-images` job, which builds every staging frontend on `main`, reads
   these from `staging-vars`. `deploy.yml`'s build job has no environment and
   reads repository-level values; it builds a staging frontend only when
   `publish-images` did not publish one, and such a rebuild skips the upload
   unless the same names are also set at repository level.
   Until the fix for the "Expected 4 pushed images, got 5" failure of
   `publish-images` is merged, every staging frontend is built by `deploy.yml`,
   so set the same three secrets and five variables at repository level too:
   Settings → Secrets and variables → Actions. Once it is merged, `publish-images`
   signs and publishes the frontends and this is no longer needed.

7. **Merge to `main`** (or re-run `publish-images`). `SENTRY_URL`,
   `SENTRY_ORG` and the projects are part of each frontend's content key
   (`scripts/image-keys.mjs`), so the next build rebuilds and uploads all three
   frontends rather than reusing images built without an upload. Then deploy
   staging as usual.
8. **Verify.** Trigger a frontend error (6a step 5). The issue's stack trace
   shows original file names and lines (`src/...tsx`), not `assets/index-*.js`.

Rotating: create a new token (GlitchTip or Access), update the GitHub secret,
add a new Access token to the policy before removing the old one, then delete
the old one.

Check the route from Windows with `curl.exe` (PowerShell's `curl` is an alias
for `Invoke-WebRequest`, and `head`/`grep` don't exist; use `findstr`).

| Route check shows                         | Meaning                                                                                                                                |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Cloudflare HTML page or 403               | `ads-ci-sourcemaps` isn't in the app's Service Auth policy (step 4).                                                                   |
| 401 from GlitchTip                        | Wrong GlitchTip token or missing `project:releases` (step 2).                                                                          |
| `url` starts with `http://localhost:8000` | Step 1 hasn't been deployed. Check `docker exec <env>-glitchtip-web-1 printenv GLITCHTIP_CHUNK_UPLOAD_USE_RELATIVE_URL` prints `true`. |

### 6c. New GlitchTip issues in Discord

ideasquared-bot posts a GlitchTip alert to the product's Discord channel
(`ads-github`) as a `🐞 <error type>` embed with a link, **without** `@everyone`.
It keeps only the error type, never the message (it can contain personal data).
Full details: ideasquared-bot `README.md` → "GlitchTip alerts".

1. Make a secret on your machine: `openssl rand -hex 32`.
2. In a checkout of `ideasquared-bot`:
   `pnpm exec wrangler secret put GLITCHTIP_WEBHOOK_SECRET_ADS` and paste it.
3. In GlitchTip: the project → Settings → Alerts → **Create alert**, trigger
   "new issue" (for example 1 event in 1 minute). Then create a second alert
   for a rising error: 20 events in 5 minutes. GlitchTip counts per issue, so
   this posts when one known error starts happening a lot, which the first
   alert (already posted once) would not repeat.
4. On each alert, add a recipient of type **Generic webhook** (not GlitchTip's native
   "Discord" type; the bot only reads the generic shape), URL
   `https://ideasquared-bot.idea-squared.workers.dev/alert/glitchtip/ads?secret=<secret>`.
5. **Send test notification**: a `🐞 Error` post should appear in `ads-github`.

The secret travels in the URL (GlitchTip webhooks can't set headers), so it
appears in Cloudflare's request logs. It is a separate secret per product and
only lets a holder post a ping-free GlitchTip embed to one channel. Rotate it
by repeating steps 1, 2 and 4. Links in the posts use `GLITCHTIP_DOMAIN`, so set
it to the public URL first (§2).

### 6d. Statsig (product analytics)

Statsig receives `logEvent` events and, after analytics consent, autocapture and
session replay. Three gates are read, all in app.client: `adopter_check_in_page`,
which shows the adopter check-in page, `rescue_recruitment_forms`, which shows
the foster and volunteer forms on rescue pages, and `visit_self_booking`, which
lets adopters book their own visits; create each in each project and
turn it on when that feature should roll out. No app reads a dynamic config (settings live in code;
see the `feature-flags` skill).

1. Use a separate Statsig project per environment (staging: "AdoptDontShop
   Staging"). The SDK sets no environment tier, so one shared project would
   count staging traffic as production.
2. In the project: Project Settings → Keys & Environments → copy the **Client
   API Key** (`client-…`), not the server secret.
3. Set it as the **Environment variable** `VITE_STATSIG_CLIENT_KEY` in
   `staging-vars`, then get the apps rebuilt and deploy (§6a step 4).
4. Check: the browser console no longer shows `VITE_STATSIG_CLIENT_KEY is not
set` or `client-invalid-key` CORS/401 errors. (`ERR_BLOCKED_BY_CLIENT` on
   `statsigapi.net` is the visitor's ad blocker, not a fault.)

## 7. Verify signals

- **Metrics:** Grafana → `service-overview` populates; Prometheus → Status →
  Targets shows all 11 `service-*` jobs `UP` (incl. `service-chat`, `service-cms`),
  plus `node-exporter`, `cadvisor`, `postgres-exporter`, `redis-exporter`,
  `nats-exporter` and `blackbox-public-endpoints` `UP` (ADS-1313 / ADS-1307d). The blackbox job
  should list this environment's host from step 2a; `probe_success` for it
  should be `1`.
- **Logs:** Grafana → Explore → Loki → `{service="service.gateway"}` returns lines.
- **Traces:** Grafana → Explore → Tempo → recent traces appear (hit an endpoint first).
- **Alerts:** Prometheus → Alerts lists the SLO + host/datastore/burn-rate rules
  as `inactive`/`pending`, and `Watchdog` as permanently `firing` (that's
  correct — it always fires by design, see `infra/prometheus/rules/watchdog.yml`).
- **Errors:** trigger a handled error and confirm it lands in GlitchTip.

### End-to-end proof: does an alert actually reach someone?

Every step above confirms the stack is _collecting_ signals — none of them
prove Alertmanager can actually wake a human. Fire a synthetic alert straight
at Alertmanager's API and confirm the message lands in Discord:

```bash
ALERTMANAGER_URL=http://localhost:9093 \  # through the SSH tunnel from step 5
  scripts/observability-fire-test-alert.sh warning
ALERTMANAGER_URL=http://localhost:9093 \
  scripts/observability-fire-test-alert.sh critical
```

For each severity, confirm:

1. Prometheus → Alerts (or Alertmanager's own UI) shows `ObservabilityFireTest`
   firing within seconds of the `curl`.
2. The severity's Discord channel receives a `[FIRING:1] ObservabilityFireTest`
   message within its `group_wait` (10s critical / 30s warning).
3. ~5 minutes later, a `[RESOLVED]` message arrives for the same alert
   (`send_resolved: true` on both Discord receivers).

No message after a few minutes → the receiver's webhook secret file is
missing/wrong, or Alertmanager hasn't picked it up — re-check step 4.

Separately, confirm the dead-man's-switch is wired: watch the
Healthchecks.io/Cronitor check's dashboard for a ping within the `deadman`
route's `repeat_interval` (5m) of the stack coming up — that ping is the
`Watchdog` alert (always firing) reaching the `deadman` receiver, proving the
off-host detection path works _before_ you need it.

## 8. From an error to its logs

Every request has one id. The gateway takes the caller's `x-request-id` or mints
a UUID, returns it in the `x-request-id` response header, and forwards it to the
services in gRPC metadata. Every log line written while the request runs carries
it as `requestId`, and every error report from that request carries it as the
`request_id` tag:

- backend errors: a route that fails with a 5xx in the gateway, or an unexpected
  (non-`HandlerError`) error in a service handler;
- frontend errors: an error thrown by `apiService` for a failed response, and the
  `fetch` breadcrumbs before any error, carry the id from the response header.

To go from an error to its logs:

1. In GlitchTip, open the issue and copy the `request_id` tag from the event.
2. In Grafana → Explore → Loki, run:

   ```logql
   {service=~".+"} |= "<request_id>" | json | meta_requestId="<request_id>"
   ```

   The line filter (`|=`) keeps the query cheap; the `json` stage turns the
   `meta.requestId` field into `meta_requestId`. Add `env="staging"` to the
   selector to narrow it to one environment. The result is that request's lines
   from the gateway and from every service it called, in order.

`idea logs ads` (Agent Idea) cannot filter by request id: its `--search` only
matches the sanitised message, route, service and error type. Use Grafana.

Errors captured outside a request (boot, scheduled jobs, event consumers) have
no `request_id` tag.

## Disabling / rollback

Set `OBSERVABILITY_ENABLED=false` (and/or `GLITCHTIP_ENABLED=false`) in the host
`.env` and re-deploy — the overlay is dropped from `up -d`. Stop leftover
containers with
`docker compose -f docker-compose.<env>.yml -f docker-compose.observability.yml down`.
App services keep running; their shipping endpoints go inert. Named volumes
(metrics/logs/traces/GlitchTip data) persist unless you `down -v`.
