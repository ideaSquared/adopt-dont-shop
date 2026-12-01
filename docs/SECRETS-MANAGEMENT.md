# Secrets Management Guide

How secrets are generated, stored, and delivered to the services in the Adopt Don't Shop platform (audience: developers and operators). The authoritative list of what `deploy.yml` materialises is `docker-compose.prod.yml`'s `secrets:` block; the generator is `scripts/generate-secrets.mjs`.

## Table of Contents

- [Overview](#overview)
- [Quick Start](#quick-start)
- [Environment Variables](#environment-variables)
- [Docker Secrets](#docker-secrets)
- [External Secrets Management](#external-secrets-management)
- [Security Best Practices](#security-best-practices)
- [Production Deployment](#production-deployment)

## Overview

**Never commit secrets to version control!** All sensitive configuration should be:

- Stored in `.env` files (which are gitignored)
- Managed via Docker secrets for production
- Or managed via external secrets management tools (AWS Secrets Manager, HashiCorp Vault, etc.)

## Quick Start

### 1. Copy Environment Template

```bash
cp .env.example .env
```

### 2. Generate Strong Secrets

```bash
# Generate all required secrets (cross-platform — uses Node's crypto module)
pnpm secrets:generate

# Append directly to your .env:
pnpm secrets:generate >> .env

# If you need ad-hoc generation, Node works on any platform:
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"   # base64
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"      # hex (for ENCRYPTION_KEY, POSTGRES_PASSWORD, REDIS_PASSWORD — URL-safe)
```

### 3. Update .env File

Edit `.env` and replace all `CHANGE_THIS_*` placeholders with the generated secrets.

**Critical secrets to change:**

- `POSTGRES_PASSWORD` - Database password
- `JWT_SECRET` - JWT token signing key
- `JWT_REFRESH_SECRET` - Refresh token signing key
- `SESSION_SECRET` - Session encryption key
- `ENCRYPTION_KEY` - Data encryption key

## Environment Variables

### Development Setup

```bash
# .env (Development)
NODE_ENV=development
POSTGRES_USER=adopt_user
POSTGRES_PASSWORD=dev_password_change_me
POSTGRES_DB=adopt_dont_shop_dev

# Backend DB connection. DB_HOST=database is the Docker Compose hostname; use localhost for native `pnpm dev`.
DB_HOST=database
DB_PORT=5432
DB_USERNAME=${POSTGRES_USER}
DB_PASSWORD=${POSTGRES_PASSWORD}
DEV_DB_NAME=${POSTGRES_DB}

JWT_SECRET=dev_jwt_secret_minimum_32_characters_long
JWT_REFRESH_SECRET=dev_refresh_secret_different_from_jwt
SESSION_SECRET=dev_session_secret_also_32_plus_chars
# ENCRYPTION_KEY must be exactly 64 hex characters (placeholder below — use `pnpm secrets:generate`)
ENCRYPTION_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
NATS_AUTH_TOKEN=dev_nats_auth_token_minimum_32_characters
REDIS_PASSWORD=dev_redis_password_minimum_32_characters
```

### Production Setup

```bash
# .env (Production)
NODE_ENV=production
POSTGRES_USER=adopt_prod_user
POSTGRES_PASSWORD=STRONG_RANDOM_PASSWORD_HERE
POSTGRES_DB=adopt_dont_shop_prod

JWT_SECRET=GENERATED_SECURE_RANDOM_STRING_32_CHARS_MIN
JWT_REFRESH_SECRET=ANOTHER_SECURE_RANDOM_STRING_DIFFERENT
SESSION_SECRET=YET_ANOTHER_SECURE_RANDOM_STRING_HERE
ENCRYPTION_KEY=64_CHAR_HEX_STRING_FOR_ENCRYPTION
```

### Required vs Optional Secrets

#### Required for All Environments

| Secret               | Purpose                                             | How to Generate           |
| -------------------- | --------------------------------------------------- | ------------------------- |
| `POSTGRES_PASSWORD`  | Database access                                     | `openssl rand -hex 24`    |
| `JWT_SECRET`         | Sign JWT tokens                                     | `openssl rand -base64 32` |
| `JWT_REFRESH_SECRET` | Sign refresh tokens                                 | `openssl rand -base64 32` |
| `SESSION_SECRET`     | Encrypt sessions                                    | `openssl rand -base64 32` |
| `ENCRYPTION_KEY`     | Encrypt sensitive data (exactly 64 hex characters)  | `openssl rand -hex 32`    |
| `NATS_AUTH_TOKEN`    | Authenticate every service's NATS client (ADS-1273) | `openssl rand -base64 32` |
| `REDIS_PASSWORD`     | Redis authentication (required by Docker Compose)   | `openssl rand -hex 24`    |

`POSTGRES_PASSWORD` and `REDIS_PASSWORD` are interpolated raw into connection URLs (`DATABASE_URL` / `REDIS_URL`), so they must be URL-safe — hex only. Base64 output contains `+`, `/`, `=` the large majority of the time, which breaks URL parsing. Prefer `pnpm secrets:generate` (or `pnpm bootstrap` for a fresh `.env`) over the manual `openssl` commands below — both already generate these two secrets as hex for exactly this reason (`scripts/generate-secrets.mjs`).

#### Required for Production

On top of everything in the table above:

| Secret                  | Purpose                                       | How to Generate           |
| ----------------------- | --------------------------------------------- | ------------------------- |
| `UPLOAD_SIGNING_SECRET` | Sign short-lived `/uploads-signed/*` URLs     | `openssl rand -base64 32` |
| `PRINCIPAL_SIGNING_KEY` | Sign internal gRPC principal tokens (ADS-800) | `openssl rand -base64 32` |

#### Required for Staging and Production (Notification Providers)

The production compose file runs `service-notifications` with `EMAIL_PROVIDER=resend`, and it refuses to boot without `RESEND_API_KEY` and the non-secret `DEFAULT_FROM_EMAIL` (a Resend-verified sender). Staging runs `EMAIL_PROVIDER=mailpit` (a self-hosted capture inbox), sends no email and needs no Resend key. Push defaults to `PUSH_PROVIDER=none` (off). `FCM_SERVICE_ACCOUNT_JSON` and the non-secret `FCM_PROJECT_ID` are needed only when the host `.env` sets `PUSH_PROVIDER=fcm`. None of these are generated by `pnpm secrets:generate`. Set them in the host `.env`; the deploy workflow writes them to `secrets/resend_api_key` and `secrets/fcm_service_account_json`, which the service reads through `RESEND_API_KEY_FILE` / `FCM_SERVICE_ACCOUNT_JSON_FILE`.

| Secret                     | Purpose                 | Where to Get                        |
| -------------------------- | ----------------------- | ----------------------------------- |
| `RESEND_API_KEY`           | Email sending           | Resend Dashboard                    |
| `FCM_SERVICE_ACCOUNT_JSON` | Push via FCM (optional) | Firebase Console → Service accounts |

#### Optional for Staging and Production (Ops CLI)

`service-ops` (the developer ops CLI backend, [ADR 0016](adr/0016-developer-ops-cli.md)) reuses `PRINCIPAL_SIGNING_KEY` and adds one optional secret, `ALERT_SECRET`: the HMAC key shared with ideasquared-bot that signs break-glass unlock alerts sent to its `/alert` endpoint (`ALERT_URL`, not a secret, is set in the compose files). Set it as a GitHub repository secret (the same one signs the workflows' failure alerts); `deploy.yml` and `rollback.yml` pass it as `SECRET_ALERT_SECRET` and `scripts/deploy-secrets.sh` writes `secrets/alert_secret`. When it is unset the file is empty and `service-ops` refuses every unlock (fail closed). The deploy still succeeds, except that with the observability stack on a production deploy fails (staging warns), because Alertmanager would send every alert with an empty bearer token and the bot would drop them all (`scripts/deploy-check-alert-secret.sh`). It is not generated by `pnpm secrets:generate`. Its non-secret companions (`OPS_GITHUB_CLIENT_ID`, `OPS_GITHUB_ORG`, `OPS_GITHUB_TEAM`) live in the host `.env`; see [`docs/runbooks/ops-cli.md`](runbooks/ops-cli.md).

| Secret         | Purpose                                    | Where to Get                                                   |
| -------------- | ------------------------------------------ | -------------------------------------------------------------- |
| `ALERT_SECRET` | Signs alerts to ideasquared-bot (optional) | The same value as `ALERT_SECRET` on the ideasquared-bot Worker |

#### Optional (Third-Party Services)

| Secret              | Purpose        | Where to Get            |
| ------------------- | -------------- | ----------------------- |
| `AWS_ACCESS_KEY_ID` | File storage   | AWS IAM                 |
| `SENTRY_DSN`        | Error tracking | Sentry Project Settings |

## Docker Secrets

Production deployments use file-based Docker secrets (plain Compose v2, not Swarm). Each secret is a small file written to `./secrets/<name>` on the host by the deploy workflow immediately before `docker compose up -d`. Compose reads the file path from the `file:` key in `docker-compose.prod.yml` and mounts the content at `/run/secrets/<name>` inside the container.

### Why File-Based Secrets?

- ✅ Never stored in container images
- ✅ Not visible in `docker inspect`
- ✅ Automatically mounted at `/run/secrets/<name>` — same path as Swarm secrets
- ✅ Compatible with plain `docker compose up -d` (no Swarm infrastructure required)
- ✅ Secret files **persist** on the host at `./secrets/<name>` (dir-700 / file-644, owned by `deploy` — the 700 directory keeps other host users out, and the files must be readable because each service reads its bind-mounted copy as its own container user, e.g. `svcuser` UID 1001; a 600 file is `Permission denied` inside the container) — they are bind-mounted, not copied, into `restart: always` containers, so they must survive a host reboot / container recreate (ADS-1247). They are overwritten by the next deploy, never deleted.

### How the Deploy Workflow Materializes Secrets

The `deploy.yml` and `rollback.yml` workflows pass the rotating secrets via the `env:` block of the `appleboy/ssh-action` step (never interpolated into the script text) and run for **both staging and production**. On the server, before `docker compose up -d`, the script writes each file the compose `secrets:` block mounts, using `printf '%s'` (no trailing newline). `database_url` / `redis_url` are composed from the DB password plus the non-rotating identifiers already in the host `.env` (so the URLs always match what the database / redis containers use):

```bash
mkdir -p secrets
PG_USER="$(read_env POSTGRES_USER)"; PG_DB="$(read_env POSTGRES_DB)"; REDIS_PW="$(read_env REDIS_PASSWORD)"
printf '%s' "postgresql://${PG_USER}:${SECRET_DB_PASSWORD}@database:5432/${PG_DB}" > secrets/database_url
printf '%s' "redis://:${REDIS_PW}@redis:6379"      > secrets/redis_url
printf '%s' "$REDIS_PW"                             > secrets/redis_password
printf '%s' "$SECRET_JWT_SECRET"                    > secrets/jwt_secret
printf '%s' "$SECRET_JWT_REFRESH_SECRET"            > secrets/jwt_refresh_secret
printf '%s' "$SECRET_ENCRYPTION_KEY"                > secrets/encryption_key
printf '%s' "$SECRET_UPLOAD_SIGNING_SECRET"         > secrets/upload_signing_secret
printf '%s' "$SECRET_PRINCIPAL_SIGNING_KEY"         > secrets/principal_signing_key
printf '%s' "$SECRET_DB_PASSWORD"                   > secrets/db_password
chmod 644 secrets/*   # the 700 dir keeps host users out; containers read these as their own UID
# ... docker compose up -d ... (the files are LEFT on disk — see the note above)
```

The `secrets/` directory is gitignored and must never be committed. `database_url` / `redis_url` / `redis_password` are composed on the host from `DB_PASSWORD` + the non-rotating identifiers in the host `.env`; the six rotating application secrets (`jwt_secret`, `jwt_refresh_secret`, `encryption_key`, `upload_signing_secret`, `principal_signing_key`, `db_password`) come from the GitHub repo secrets `deploy.yml` validates.

### Compose Configuration (`docker-compose.prod.yml`)

```yaml
secrets:
  db_password:
    file: ./secrets/db_password
  database_url:
    file: ./secrets/database_url
  redis_url:
    file: ./secrets/redis_url
  redis_password:
    file: ./secrets/redis_password
  jwt_secret:
    file: ./secrets/jwt_secret
  jwt_refresh_secret:
    file: ./secrets/jwt_refresh_secret
  encryption_key:
    file: ./secrets/encryption_key
  upload_signing_secret:
    file: ./secrets/upload_signing_secret
  principal_signing_key:
    file: ./secrets/principal_signing_key
```

Each service that needs a secret lists it under its own `secrets:` key; Compose mounts the file content at `/run/secrets/<name>`.

### Application Code for Docker Secrets

Each service reads secrets via the `@adopt-dont-shop/config-secrets` loader, which checks `<NAME>_FILE` (a path, e.g. `/run/secrets/database_url`) first and falls back to the plain `<NAME>` env var:

```typescript
import { readSecret, requireSecret } from '@adopt-dont-shop/config-secrets';

// Prefers DATABASE_URL_FILE (the mounted secret), falls back to DATABASE_URL.
const databaseUrl = requireSecret('DATABASE_URL');
const uploadSigningSecret = readSecret('UPLOAD_SIGNING_SECRET');
```

### Manual Provisioning (without the deploy workflow)

```bash
mkdir -p secrets && chmod 700 secrets
# Connection URLs — use the same POSTGRES_USER / POSTGRES_DB / passwords as .env.
# DB_PASSWORD / REDIS_PASSWORD must be hex (openssl rand -hex 24) — they're
# interpolated raw into these URLs, and base64's + / = break URL parsing.
printf '%s' "postgresql://USER:DB_PASSWORD@database:5432/DB_NAME" > secrets/database_url
printf '%s' "redis://:REDIS_PASSWORD@redis:6379"                  > secrets/redis_url
printf '%s' "REDIS_PASSWORD"               > secrets/redis_password  # same value used in redis_url
printf '%s' "$(openssl rand -base64 32)"  > secrets/jwt_secret
printf '%s' "$(openssl rand -base64 32)"  > secrets/jwt_refresh_secret
printf '%s' "$(openssl rand -hex 32)"     > secrets/encryption_key   # 64 hex chars
printf '%s' "$(openssl rand -base64 32)"  > secrets/upload_signing_secret
printf '%s' "$(openssl rand -base64 32)"  > secrets/principal_signing_key
printf '%s' "DB_PASSWORD"                  > secrets/db_password   # same value used in database_url
chmod 644 secrets/*   # the 700 dir keeps host users out; containers read these as their own UID
```

## External Secrets Management

For enterprise deployments, consider external secrets management tools.

### AWS Secrets Manager

```bash
# Install AWS CLI
aws configure

# Store secrets
aws secretsmanager create-secret \
  --name adopt-dont-shop/prod/db-password \
  --secret-string "your-secure-password"

# Retrieve secrets in application
aws secretsmanager get-secret-value \
  --secret-id adopt-dont-shop/prod/db-password \
  --query SecretString --output text
```

### HashiCorp Vault

```bash
# Install Vault
vault kv put secret/adopt-dont-shop/prod \
  db_password="your-secure-password" \
  jwt_secret="your-jwt-secret"

# Retrieve secrets
vault kv get -field=db_password secret/adopt-dont-shop/prod
```

### Kubernetes Secrets

If deploying to Kubernetes:

```yaml
apiVersion: v1
kind: Secret
metadata:
  name: adopt-dont-shop-secrets
type: Opaque
stringData:
  postgres-password: 'your-secure-password'
  jwt-secret: 'your-jwt-secret'
```

## Security Best Practices

### Secret Generation

**DO:**

- ✅ Use cryptographically secure random generators
- ✅ Minimum 32 characters for passwords and keys
- ✅ Use different secrets for different purposes
- ✅ Rotate secrets regularly (90 days recommended)
- ✅ Use hex encoding for encryption keys

**DON'T:**

- ❌ Use dictionary words or common passwords
- ❌ Reuse secrets across environments
- ❌ Share secrets via email or Slack
- ❌ Commit secrets to version control

### Secret Storage

**DO:**

- ✅ Use `.env` files for local development
- ✅ Use Docker secrets or external managers for production
- ✅ Encrypt secrets at rest
- ✅ Limit access to secrets (principle of least privilege)
- ✅ Audit secret access

**DON'T:**

- ❌ Store secrets in plain text files committed to git
- ❌ Store secrets in container images
- ❌ Log secrets in application logs
- ❌ Expose secrets via API responses

### Secret Rotation

```bash
# 1. Generate new secret
NEW_SECRET=$(openssl rand -base64 32)

# 2. Add new secret alongside old one
echo "JWT_SECRET_NEW=${NEW_SECRET}" >> .env

# 3. Update application to accept both old and new
# (Verify tokens with both secrets during transition)

# 4. After transition period, remove old secret
sed -i '/JWT_SECRET_OLD/d' .env

# 5. Rename new secret to primary
sed -i 's/JWT_SECRET_NEW/JWT_SECRET/' .env
```

## Production Deployment

### Pre-Deployment Checklist

Before deploying to production:

- [ ] Generated strong, unique secrets for all required variables
- [ ] No default/example values remain in `.env`
- [ ] Secrets are different from development environment
- [ ] All required secrets are set (check with `pnpm validate:env`)
- [ ] Secrets are stored in secure location (secrets manager)
- [ ] Access to secrets is logged and audited
- [ ] Team members understand secrets management procedures

### Environment Validation

```bash
# Validate all required secrets are set
pnpm validate:env
```

### CI/CD Integration

#### GitHub Actions repository secrets

The deploy and rollback workflows require the following secret stored under **Settings → Secrets and variables → Actions**:

| Secret       | Required scope           | Purpose                                             |
| ------------ | ------------------------ | --------------------------------------------------- |
| `GHCR_TOKEN` | `read:packages` **only** | `docker pull` images from GHCR on the deploy server |

`GHCR_TOKEN` must be a Personal Access Token (classic or fine-grained) with **only** `read:packages` permission. Never grant `write:packages` or `repo` scope — a compromised token with those scopes would allow an attacker to push malicious container images or read/modify source code (supply-chain attack). See [ADS-671](https://linear.app/ideasquared/issue/ADS-671).

To rotate this token:

1. Create a new PAT at **GitHub → Settings → Developer settings → Personal access tokens** with `read:packages` only.
2. Update the `GHCR_TOKEN` repository secret under **Settings → Secrets and variables → Actions**.
3. Trigger a staging deploy or rollback to verify the new token works.

**GitHub Actions:**

```yaml
# .github/workflows/deploy.yml
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Configure AWS credentials
        uses: aws-actions/configure-aws-credentials@v4
        with:
          aws-access-key-id: ${{ secrets.AWS_ACCESS_KEY_ID }}
          aws-secret-access-key: ${{ secrets.AWS_SECRET_ACCESS_KEY }}
          aws-region: us-east-1

      - name: Retrieve secrets from AWS Secrets Manager
        run: |
          aws secretsmanager get-secret-value \
            --secret-id adopt-dont-shop/prod \
            --query SecretString \
            --output text > .env
```

### Secrets Injection Methods

**Method 1: Environment Variables (Simplest)**

```bash
POSTGRES_PASSWORD=xxx JWT_SECRET=xxx docker compose up -d
```

**Method 2: .env File (Recommended for Development)**

```bash
docker compose --env-file .env.prod up -d
```

**Method 3: File-Based Docker Secrets (Used in Production)**

```bash
# Write secret files, then bring up the stack (deploy workflow does this automatically)
mkdir -p secrets && chmod 700 secrets
printf '%s' "$JWT_SECRET" > secrets/jwt_secret
# ... (repeat for every file in the compose secrets: block) ...
chmod 644 secrets/*   # the 700 dir keeps host users out; containers read these as their own UID
docker compose -f docker-compose.prod.yml --env-file .env up -d
# Leave the files in place — they are bind-mounted into restart:always containers (ADS-1247).
```

**Method 4: External Secrets Manager (Enterprise)**

- AWS Secrets Manager with ECS/EKS
- HashiCorp Vault with Kubernetes
- Azure Key Vault
- Google Secret Manager

## Troubleshooting

### "POSTGRES_PASSWORD must be set" Error

**Cause:** Required environment variable is not set.

**Solution:**

```bash
# Check if .env file exists
ls -la .env

# Copy from example if missing
cp .env.example .env

# Edit and set all CHANGE_THIS_* values
vim .env

# Verify variables are exported
docker compose config | grep POSTGRES_PASSWORD
```

### Secrets Not Loading in Container

**Cause:** Environment variables not passed to container.

**Solution:**

```bash
# Verify .env file is in project root
ls -la .env

# Check docker compose reads the file
docker compose config

# Restart containers to pick up changes
docker compose down
docker compose up -d
```

### Docker Secrets Not Found

**Cause:** Secret file missing from `./secrets/<name>` on the host before `docker compose up -d` was called.

**Solution:**

```bash
# Check whether the secrets directory exists and contains the expected files
ls -la secrets/

# Re-materialize the missing file (replace with actual secret value)
printf '%s' "actual-secret-value" > secrets/jwt_secret
chmod 644 secrets/jwt_secret

# Restart the affected service (substitute the service that consumes the secret)
docker compose -f docker-compose.prod.yml --env-file .env up -d service-auth
```

## Additional Resources

- [OWASP Secrets Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html)
- [Docker Secrets Documentation](https://docs.docker.com/engine/swarm/secrets/)
- [AWS Secrets Manager Best Practices](https://docs.aws.amazon.com/secretsmanager/latest/userguide/best-practices.html)
- [HashiCorp Vault Documentation](https://www.vaultproject.io/docs)
- [12-Factor App - Config](https://12factor.net/config)
