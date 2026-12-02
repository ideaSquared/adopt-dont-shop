# Staging setup

Step-by-step guide to put staging and the public landing page on the server (audience: whoever sets up the host). This is the second of three guides:

1. [Server setup](./SERVER-SETUP.md): must be finished first.
2. **Staging setup** (this guide).
3. [Production setup](./PRODUCTION-SETUP.md): once staging works.

Read it top to bottom and do each step in order. When you finish, the server runs:

| Address                                                         | What it shows                                              |
| --------------------------------------------------------------- | ---------------------------------------------------------- |
| `adoptdontshop.app`, `www.`                                     | The public landing page with the waiting list              |
| `staging.`, `staging-api.`, `staging-admin.`, `staging-rescue.` | The staging site, only for the `AdoptDontShop` GitHub team |

Every command block starts with a **Where:** line:

| Where                 | What it is                                                                               | Prompt looks like             |
| --------------------- | ---------------------------------------------------------------------------------------- | ----------------------------- |
| **laptop terminal**   | A terminal on your own computer (Git Bash on Windows), not logged in to the server       | your usual one, ending in `$` |
| **deploy SSH window** | A laptop terminal where you ran `ssh -i ~/.ssh/ads-deploy deploy@<vps-ip>` (from step 4) | `deploy@<server-name>:~$`     |
| **website — …**       | A website, named on the line (GitHub)                                                    | —                             |

## Before you start

You need:

- The [server setup](./SERVER-SETUP.md) finished, including the DNS records for `adoptdontshop.app`, `www` and the four `staging-*` names.

Staging sends no real email, so it needs no Resend account. Production does; see [PRODUCTION-SETUP.md](./PRODUCTION-SETUP.md).

## Step 1. Application secrets

**Where: laptop terminal**, in the repository folder. Generate the application secrets. This needs only Node; it does not need Docker or the server, and it writes no files, it only prints random values:

```bash
pnpm secrets:generate
# or, if pnpm is not set up:  node scripts/generate-secrets.mjs
```

Ignore its "Copy these into your .env file" header: these values go into GitHub, not into any `.env`. Use only the lines named in the table below; `SESSION_SECRET`, `REDIS_PASSWORD` and `GF_SECURITY_ADMIN_PASSWORD` are not needed here.

**Where: website — GitHub, repository → Settings → Secrets and variables → Actions → Secrets.** Add these as repository secrets:

| Secret                  | Value                                                      |
| ----------------------- | ---------------------------------------------------------- |
| `JWT_SECRET`            | From `pnpm secrets:generate`                               |
| `JWT_REFRESH_SECRET`    | From `pnpm secrets:generate`                               |
| `ENCRYPTION_KEY`        | From `pnpm secrets:generate`                               |
| `UPLOAD_SIGNING_SECRET` | From `pnpm secrets:generate`                               |
| `DB_PASSWORD`           | The `POSTGRES_PASSWORD` value from `pnpm secrets:generate` |
| `PRINCIPAL_SIGNING_KEY` | From `pnpm secrets:generate`                               |
| `NATS_AUTH_TOKEN`       | From `pnpm secrets:generate`                               |

These are staging's values. Production gets its own set later, on its own GitHub environments, which take priority over these.

## Step 2. GitHub environments

**Where: website — GitHub, repository → Settings → Environments.**

- Create `staging` with no protection rules.
- Create `staging-vars` with no protection rules. Leave `VITE_API_BASE_URL` and `VITE_WS_BASE_URL` unset, so the staging apps call their own address.

## Step 3. GitHub app for the ops CLI

**Where: website — GitHub, the ideaSquared organisation → Settings.** The staging deploy will not start without these values.

1. Settings → Developer settings → OAuth Apps → **New OAuth App**. Name it `ads-ops`, set the homepage to the repository URL, and put any URL in the callback field.
2. Open the app, tick **Enable Device Flow**, and save.
3. Copy the **Client ID**. You need it in step 4. There is no client secret. Production reuses the same app.
4. Use the `adoptdontshop` team in the organisation. Developers in this team can use the ops CLI on staging and production.

Background: [ops-cli runbook](../runbooks/ops-cli.md).

## Step 4. Staging settings file (`.env`)

**Where: laptop terminal.** Log in as `deploy`. This window is now your **deploy SSH window**:

```bash
ssh -i ~/.ssh/ads-deploy deploy@<vps-ip>
```

**Where: deploy SSH window.** Paste this whole block. It creates a Docker network the gateway needs, then writes the file with a new random Redis password:

```bash
docker network create ads-prod-network

umask 077
cat > /opt/ads/staging/.env <<EOF
POSTGRES_USER=ads_staging
POSTGRES_DB=adopt_dont_shop_staging
REDIS_PASSWORD=$(openssl rand -hex 32)
CORS_ORIGIN=https://staging.adoptdontshop.app,https://staging-admin.adoptdontshop.app,https://staging-rescue.adoptdontshop.app
FRONTEND_URL=https://staging.adoptdontshop.app
RESCUE_FRONTEND_URL=https://staging-rescue.adoptdontshop.app
DEFAULT_FROM_EMAIL=noreply@adoptdontshop.app
OPS_GITHUB_CLIENT_ID=FILL_IN
OPS_GITHUB_ORG=ideaSquared
OPS_GITHUB_TEAM=adoptdontshop
OPS_SESSION_TTL_HOURS=8
EOF
```

The gateway always joins `ads-prod-network`, which the production stack normally creates. Until production exists, you create it by hand; the production setup removes it again.

Open the file and replace the `FILL_IN` value with the Client ID from step 3. Save with Ctrl+O then Enter, and exit with Ctrl+X:

```bash
nano /opt/ads/staging/.env
```

Check:

```bash
grep -c FILL_IN /opt/ads/staging/.env   # expected: 0
ls -l /opt/ads/staging/.env             # expected: -rw------- ... deploy deploy
```

## Step 5. First staging deploy

The deploy only runs for a commit on `main` whose CI has passed, including **Production Image Smoke** (about 25 minutes after a merge).

**Where: laptop terminal**, in the repository folder:

```bash
gh workflow run deploy.yml -f environment=staging
```

Wait about 10 seconds for the run to appear, then follow it:

```bash
gh run watch $(gh run list --workflow=deploy.yml -L 1 --json databaseId -q '.[0].databaseId')
```

These are what `make staging` and `make watch` run; Git Bash on Windows has no `make`. Without the GitHub CLI, use **website — GitHub, repository → Actions → Deploy → Run workflow**, pick `staging`, and watch the run there.

Wait until it finishes. It pulls the images, writes `/opt/ads/staging/`, starts every service, waits for them to report healthy, and copies the gateway files to `/opt/ads/gateway/`.

## Step 6. TLS certificate

**Where: laptop terminal.** Check the DNS records from the server setup have spread. This must print `<vps-ip>`:

```bash
dig +short adoptdontshop.app
```

**Where: deploy SSH window.** Get the certificate. Nothing is on port 80 yet, so certbot runs its own temporary web server. Put an email address you read in place of `<your email>`; expiry warnings go there.

```bash
cd /opt/ads/gateway
docker compose -f docker-compose.gateway.yml run --rm --no-deps -p 80:80 \
  --entrypoint certbot certbot certonly --standalone \
  -d adoptdontshop.app -d www.adoptdontshop.app \
  --email <your email> --agree-tos --no-eff-email
```

Keep `adoptdontshop.app` as the first `-d`: the gateway looks for the certificate under that name. The staging hostnames are not on this certificate: Cloudflare serves their HTTPS (step 7), and a name that points at Cloudflare would make every renewal fail.

## Step 7. Who can see staging

Staging is not reachable from the internet directly. The edge nginx serves the six staging hostnames only on port 8080, which the server does not publish. A Cloudflare Tunnel (`cloudflared`, on the staging Docker network) is the only way in, and Cloudflare Access lets through only members of the `ideaSquared` / `AdoptDontShop` GitHub team. The tunnel (`ads-staging`), the `cloudflared-agent-idea` container and the GitHub login method are set up in agent-idea [`docs/ads-tunnel.md`](https://github.com/ideaSquared/agent-idea/blob/main/docs/ads-tunnel.md) (steps 1, 3 and 7.1); do those first.

Do 7a before 7b: a hostname with a tunnel route and no Access application is public.

### 7a. Access applications

**Where: website — Cloudflare, Zero Trust → Access controls → Applications.** For each, **Add an application** → **Self-hosted and private** → **Public DNS**.

| Application       | Public hostnames (domain `adoptdontshop.app`)                                                                         | Policy                                                                                           |
| ----------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `ads-staging-ops` | subdomain `staging-api`, path `ops/v1`                                                                                | Action **Bypass**, Include → selector **Everyone**                                               |
| `ads-staging`     | `staging`, `staging-api`, `staging-admin`, `staging-rescue`, `staging-mail`, `staging-simulator`, path empty for each | Action **Allow**, Include → selector **GitHub organization** `ideaSquared`, team `AdoptDontShop` |

- `ads-staging`: session duration 24 hours. Login methods: untick "Accept all available identity providers", tick **GitHub** only, turn on **Instant Auth**.
- On every hostname, check the **Domain** dropdown reads `adoptdontshop.app` and the full hostname is right before you save. The dropdown starts on another domain of the account; a hostname saved on the wrong domain protects nothing, and nothing warns you.
- Type the team's display name `AdoptDontShop`, not the slug `adoptdontshop`. With the team left empty, the whole organisation gets in.
- `ads-staging-ops` exists so `eng ops ads` works without a browser sign-in: `service-ops` checks every request against the GitHub team itself ([ADR 0017](../adr/0017-ops-contract-over-https.md)). Attach the Bypass policy to that application only; on `ads-staging` it would make staging public.

### 7b. Tunnel routes

**Where: website — Cloudflare, Networking → Tunnels → `ads-staging` → Routes.** **Add route** → **Published application**, once per hostname: subdomain `staging`, `staging-api`, `staging-admin`, `staging-rescue`, `staging-mail`, `staging-simulator`; domain `adoptdontshop.app`; path empty; Service URL `http://ads_gateway:8080`.

Saving creates the DNS record. If the form says the record already exists, delete that hostname's A record first (Cloudflare → `adoptdontshop.app` → DNS → Records).

### 7c. Refuse what Access did not sign

Two checks make a mistake in 7a fail closed (refused) instead of open (public):

- **nginx, already on:** the edge refuses with `403` any staging request that lacks the header Access adds (`Cf-Access-Jwt-Assertion`), except the ops path. It checks that the header is there, not its signature (`deploy/gateway/snippets/staging-tunnel.conf`).
- **cloudflared, set per route:** it verifies the signature. **Where: website — Cloudflare.** First copy the tag: Zero Trust → Access controls → Applications → `ads-staging` → Edit → Additional settings → **Application Audience (AUD) Tag**. Then Networking → Tunnels → `ads-staging` → Routes → **Edit route** on `staging`, `staging-admin`, `staging-rescue`, `staging-mail` and `staging-simulator` → **Additional application settings** → turn on **Protect with Access** and give it the team name `ideasquared` and that tag. Do not turn it on for `staging-api`: its ops path goes through Access without a signature, so `eng ops ads` and the uptime probe would be refused.

After 7a–7c, check from a machine that is not signed in (on Windows use `curl.exe … | findstr /i "HTTP location"`):

```bash
# Every staging hostname, and a path under staging-api, must answer 302 to ideasquared.cloudflareaccess.com.
# 200 or 401 means that hostname is public; 403 means it has a tunnel route but no Access application. Fix 7a.
for u in staging staging-api staging-admin staging-rescue staging-mail staging-simulator; do
  curl -sI "https://$u.adoptdontshop.app/health" | grep -iE '^(HTTP|location)'
done
# The ops path is the one exception: 401.
curl -s -o /dev/null -w '%{http_code}\n' https://staging-api.adoptdontshop.app/ops/v1/catalog
```

### 7d. The simulator

`https://staging-simulator.adoptdontshop.app` serves `apps/dev`, which runs the demo recipes from a browser ([ADR 0017](../adr/0017-ops-contract-over-https.md), amendment 2026-12-02). Its `/ops/v1` calls reach `service-ops` with the visitor's Access token instead of a GitHub token, so `service-ops` must know which Access application to trust:

**Where: deploy SSH window.** Add the `ads-staging` AUD tag (the one copied in 7c) to `/opt/ads/staging/.env`, then redeploy staging:

```bash
echo 'OPS_ACCESS_AUD=<the ads-staging AUD tag>' >> /opt/ads/staging/.env
```

Without it, the simulator's recipe list fails with `unauthenticated`; nothing else changes. `docker-compose.staging.yml` sets `OPS_ACCESS_TEAM_DOMAIN` from it.

When a check gives something else, see the Cloudflare Access gotchas in [observability.md](../operations/observability.md#cloudflare-access).

### Removing someone

Remove them from the `AdoptDontShop` GitHub team: Cloudflare refuses them at their next sign-in, within the 24-hour session. To cut access at once: Zero Trust → My Team → Users → the user → **Revoke session**.

## Step 8. Start the gateway

**Where: deploy SSH window.**

```bash
cd /opt/ads/gateway
docker compose -f docker-compose.gateway.yml -f docker-compose.gateway.staging.yml up -d
```

## Step 9. Check it works

**Where: laptop terminal.**

```bash
curl -sI https://adoptdontshop.app | head -1                                 # HTTP/2 200
# Each staging hostname must answer 302 to ideasquared.cloudflareaccess.com. 200 means it is public: fix 7a at once.
for h in staging staging-api staging-admin staging-rescue; do
  curl -sI "https://$h.adoptdontshop.app/" | grep -iE '^(HTTP|location)'
done
# The server itself must refuse a staging hostname (a TLS error, no HTTP status):
curl -sI --resolve staging.adoptdontshop.app:443:<vps-ip> https://staging.adoptdontshop.app/
```

Then open `https://staging.adoptdontshop.app` in a browser: a GitHub sign-in, then the site.

**Where: deploy SSH window.** After a few minutes, check memory:

```bash
free -h
docker stats --no-stream
vmstat 1 5    # the si/so columns should be 0 after the first line
```

Some swap in use is fine as long as `si`/`so` stay at 0: that is left over from start-up, not ongoing pressure.

Staging is done. When you are ready to launch, continue with [PRODUCTION-SETUP.md](./PRODUCTION-SETUP.md).

## Afterwards

- **Redeploy staging:** the `gh workflow run` command from step 5 (or `make staging`, where `make` is installed) deploys the latest `main`.
- **Test accounts:** staging has no seeded users. Run `pnpm ops demo create-kit -e staging` to get an adopter, a rescue owner, an admin and a moderator login to hand to testers. See [the ops CLI README](../../packages/ops-cli/README.md#test-data-dev-and-staging-only).
- **Emails:** staging sends no real email (`EMAIL_PROVIDER=mailpit` in `docker-compose.staging.yml`). Every email is captured by the `mailpit` container; open its inbox at `https://staging-mail.adoptdontshop.app` (the same GitHub sign-in as the rest of staging) to see the rendered email, or run `pnpm ops demo latest-email <address> -e staging` for just the links. See [Read an email on staging](../runbooks/ops-cli.md#read-an-email-on-staging).
- **Change who can see staging:** add people to, or remove them from, the `AdoptDontShop` GitHub team (step 7, "Removing someone").
- **Gateway config changes** arrive with every deploy and go live within 12 hours, or straight away with the reload above. A change to the gateway's compose file needs step 8 again.
- **Check which IP nginx sees for you:** `docker logs ads_gateway --tail 20`.

### Switching on the waiting list

The signup form in `deploy/gateway/landing/index.html` is hidden until an email provider is chosen. The comment above the form lists the three changes: set the provider's form URL, unhide the form, and add the provider's origin to `form-action` in the apex vhost's CSP. Use the provider's double opt-in so consent is recorded.
