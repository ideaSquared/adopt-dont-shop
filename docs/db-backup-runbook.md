# Database Backup & Restore Runbook (ADS-443, ADS-811, ADS-1240)

Authoritative runbook for backing up and restoring the production data stores (audience: operators). Covers how the Adopt Don't Shop production PostgreSQL database is backed up, how to restore it, how to restore the `uploads` volume, and the drill cadence required to keep that restore path trustworthy. Retention/cadence policy lives in [snapshot-policy.md](./operations/snapshot-policy.md).

The two scripts that implement this runbook live under `scripts/`:

- [`scripts/snapshot-postgres.sh`](../scripts/snapshot-postgres.sh) —
  date-stamped `pg_dump` piped through `gzip -9`, uploaded to S3.
- [`scripts/restore-postgres.sh`](../scripts/restore-postgres.sh) — pulls a
  snapshot from S3 (or a local file) and replays it with `psql`, gated by a
  destructive-action confirmation. Reused unmodified, nightly, by the
  automated restore drill below — it isn't only an operator's manual tool
  anymore.

> The old `service.backend/scripts/db-backup.sh` / `db-restore.sh` referenced
> by earlier revisions of this runbook **no longer exist** — that backend was
> deleted in the microservices migration. The live scripts above replace them.
> Note the format difference: the snapshot is a **plain-SQL** dump
> (`dump.sql.gz`), so restore uses `psql`, **not** `pg_restore`.

## Why this exists

Migration `05` notes that its rollback path is "not recoverable" — and several
later migrations are similarly forward-only. Without a known-good backup +
rehearsed restore, every prod schema change is a one-way door. This runbook
closes that gap.

## Recovery objectives (RTO / RPO)

| Target                    | Value         | Basis                                                                                                                                   |
| ------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| **RPO** (max data loss)   | **24 hours**  | Daily 02:00 UTC snapshot; anything written since the last snapshot is lost on a full restore.                                           |
| **RTO** (time to restore) | **≤ 2 hours** | Download dump from S3 + `psql` replay into a scratch DB + verify + repoint. Dominated by `psql` replay time, which scales with DB size. |

These are the targets for a logical-dump strategy. Tighter RPO (minutes) needs
streaming replication / PITR — out of scope here, tracked under ADS-443.

**Open decision**: whether to invest in PITR (continuous WAL archiving via
pgBackRest, per [ADR 0007](./adr/0007-postgres-backups-pitr-restore.md)) or
accept the ~24h RPO above as the standing target is not yet decided — this is
documentation of the tradeoff, not an implementation. ADR 0007 lays out the
options; nothing in this repo currently archives WAL.

## What gets backed up

- **In scope**: the application database (schema + data) — the `database`
  service in `docker-compose.prod.yml`, named by `POSTGRES_DB`.
- **Out of scope (handled separately)**: object storage / uploads (see
  [`scripts/snapshot-uploads.sh`](../scripts/snapshot-uploads.sh)), NATS
  JetStream (see [`scripts/snapshot-nats.sh`](../scripts/snapshot-nats.sh),
  ADS-1325), Redis (deliberately not backed up — transient cache + rate-limit
  state only), application secrets (file-mounted Docker secrets, not in the
  DB), and `letsencrypt` TLS state (regenerable). Cadence and retention for
  all of these live in the [snapshot policy](./operations/snapshot-policy.md).

## Schedule

> **Off until production launches.** `/opt/ads/production` has no stack yet, so the backup
> and restore-drill jobs only run when the repo variable `BACKUPS_ENABLED` is `true`; otherwise
> the nightly runs skip quietly. At launch: `gh variable set BACKUPS_ENABLED --body true`.

| Job                                          | Cadence                     | Retention                       |
| -------------------------------------------- | --------------------------- | ------------------------------- |
| Nightly automated dump                       | Daily 02:00 UTC             | 30 days off-site (S3 lifecycle) |
| Pre-migration manual dump                    | Before every prod migration | 30 days off-site                |
| Automated restore drill (Postgres + uploads) | Daily 03:30 UTC             | N/A — a CI job, not a snapshot  |
| Quarterly restore drill                      | Quarterly (staging)         | Drill log retained 1 year       |

Nightly dumps run via the [`backup.yml`](../.github/workflows/backup.yml)
scheduled workflow (cron `0 2 * * *`) in the `backups` GitHub environment
(ADS-1305 — a schedule can never satisfy a required-reviewer environment, so
scheduled backups no longer route through `production`), which SSHes to the
prod host and runs `snapshot-postgres.sh`. The S3 bucket's lifecycle rule
sets the 30-day off-site retention — **not** the script — once an operator
has run [`scripts/apply-backup-bucket-policy.sh`](../scripts/apply-backup-bucket-policy.sh)
against the bucket (ADS-1306; see
["Bucket immutability & lifecycle enforcement"](./operations/snapshot-policy.md#bucket-immutability--lifecycle-enforcement)
in the snapshot policy). The host's own backup-writer credentials are scoped
to [`docs/operations/backup-writer-iam-policy.json`](./operations/backup-writer-iam-policy.json)
— write + list only, no delete — so a host compromise cannot remove an
existing snapshot. A host cron entry is documented as an alternative in the
[snapshot policy](./operations/snapshot-policy.md).

The automated restore drill runs via
[`backup-restore-drill.yml`](../.github/workflows/backup-restore-drill.yml)
(cron `30 3 * * *`) — see "Automated nightly restore verification" below. It
proves every night's dump actually restores; it does not replace the
quarterly staging drill, which additionally exercises repointing the app and
records a measured RTO.

## S3 layout

`snapshot-postgres.sh` writes to:

```
s3://${BACKUP_BUCKET}/postgres/$(date -u +%Y/%m/%d/%H%M%S)/dump.sql.gz
```

tagged `Class=tier1,Retention=30d`. To find the latest:

```bash
aws s3 ls "s3://${BACKUP_BUCKET}/postgres/" --recursive --region "$AWS_REGION" \
  | sort | tail -n1
```

## Required environment

Both scripts run `docker compose exec database …` against the prod stack, so
they need docker access to the production host.

Backup (`snapshot-postgres.sh`):

- `BACKUP_BUCKET` — S3 bucket (no `s3://` prefix).
- `AWS_REGION` — bucket region (`auto` for Cloudflare R2).
- `BACKUP_ENDPOINT_URL` — optional repo variable for S3-compatible storage other
  than AWS (see [Using Cloudflare R2](#using-cloudflare-r2)). `backup.yml` and
  `backup-restore-drill.yml` export it as `AWS_ENDPOINT_URL` for the AWS CLI.
- `POSTGRES_USER`, `POSTGRES_DB` — superuser + database name (from `.env`).
- `COMPOSE_FILE` — on the prod host this must be
  `/opt/ads/production/docker-compose.prod.yml` (the value `backup.yml`
  exports before invoking the script). Note: the script's built-in default
  still reads the stale monolith-era `/opt/adopt-dont-shop/…` path
  (`scripts/snapshot-postgres.sh:21`), so always pass `COMPOSE_FILE`
  explicitly on the host until that default is corrected.

Restore (`restore-postgres.sh`):

- `POSTGRES_USER` — superuser for `psql`.
- `TARGET_DB` — database to restore **into** (must already exist).
- Source — exactly one of `S3_KEY` (with `BACKUP_BUCKET` + `AWS_REGION`) or
  `DUMP_FILE` (a local `*.sql.gz`).
- `CONFIRM_RESTORE=I_UNDERSTAND` — required only if `TARGET_DB` equals the live
  `POSTGRES_DB` (the script refuses otherwise).

## Running a backup

```bash
# On the prod host
BACKUP_BUCKET=adopt-dont-shop-prod-backups \
AWS_REGION=eu-west-2 \
POSTGRES_USER=app POSTGRES_DB=adopt_prod \
./scripts/snapshot-postgres.sh
```

Successful output looks like:

```
[snapshot-postgres] dumping adopt_prod -> /tmp/pg-dump-XXXXXX.sql.gz
[snapshot-postgres] uploading 84231244 bytes -> s3://adopt-dont-shop-prod-backups/postgres/2026/06/16/020000/dump.sql.gz
[snapshot-postgres] done
```

The script aborts if the dump is under 1 KiB (a cheap guard against an empty /
failed dump being uploaded).

## Using Cloudflare R2

The scripts speak the S3 API through the AWS CLI (v2.13 or later reads
`AWS_ENDPOINT_URL`), so a Cloudflare R2 bucket works with them. With an endpoint
set they skip `--sse AES256` (SSE-S3 is AWS-only; R2 encrypts at rest itself),
and every run writes to its own `YYYY/MM/DD/HHMMSS/` prefix, so the bucket lock
never meets an overwrite:

1. Create the bucket in Cloudflare (R2 > Create bucket), location hint Europe.
2. Add an R2 **lifecycle rule** to delete objects after the retention in
   [`operations/snapshot-policy.md`](./operations/snapshot-policy.md), and a
   **bucket lock rule** so objects can't be deleted or overwritten before then.
   `scripts/apply-backup-bucket-policy.sh` uses AWS-only APIs (object lock,
   versioning); skip it for R2.
3. Create an R2 API token with **Object Read & Write**, scoped to that bucket.
   R2 has no write-only permission, so the bucket lock rule is what stops a
   leaked host key from deleting backups.
4. On the prod host, as `deploy`: `aws configure` with the token's access key
   id and secret, region `auto`.
5. Repo variables: `BACKUP_BUCKET` (bucket name), `AWS_REGION=auto`,
   `BACKUP_ENDPOINT_URL=https://<account id>.r2.cloudflarestorage.com`. For the
   restore drill, the same key pair as the `AWS_ACCESS_KEY_ID` /
   `AWS_SECRET_ACCESS_KEY` repo secrets (or a read-only token).

**EU jurisdiction buckets.** A bucket created with the EU jurisdiction (which
the ADS bucket is) only answers on the EU endpoint. The default endpoint above
fails for it, so use
`https://<account id>.eu.r2.cloudflarestorage.com` everywhere this runbook
says `<account id>.r2.cloudflarestorage.com`: the `BACKUP_ENDPOINT_URL` repo
variable and the manual `AWS_ENDPOINT_URL` export below. The bucket's
S3 API URL in the Cloudflare dashboard (R2 > bucket > Settings) shows which
one it needs.

**Manual sessions.** The workflows export the endpoint for their own runs only.
In any shell where you run `aws`, `restore-postgres.sh` or the snapshot scripts
by hand against R2 (on the prod host, a staging recovery drill, or your
laptop), export it first:

```bash
export AWS_ENDPOINT_URL=https://<account id>.r2.cloudflarestorage.com
```

## Pre-migration backup checklist

Before running any production migration:

1. Verify the last nightly backup completed (check the `backup.yml` run / S3).
2. Run an ad-hoc backup:
   ```bash
   ./scripts/snapshot-postgres.sh
   ```
3. Confirm the new object exists and is non-trivial in size (`aws s3 ls`).
4. Note the S3 key in the migration change ticket.
5. Only then trigger the migration (each service migrates its own schema on
   container start).

If the migration fails or produces unexpected results, restore from the
ad-hoc backup using the procedure below before any further writes occur.

## Restoring

Restore into a **scratch DB** first, verify, then repoint the application.

```bash
# 1. Provision a scratch DB inside the prod stack's Postgres
docker compose -f /opt/ads/production/docker-compose.prod.yml exec -T database \
  createdb -U "$POSTGRES_USER" adopt_restore_check

# 2. Restore the chosen snapshot into it
POSTGRES_USER=app \
TARGET_DB=adopt_restore_check \
BACKUP_BUCKET=adopt-dont-shop-prod-backups \
AWS_REGION=eu-west-2 \
S3_KEY=postgres/2026/06/16/020000/dump.sql.gz \
./scripts/restore-postgres.sh

# 3. Verify row counts on critical tables (schemas are per-service)
docker compose -f /opt/ads/production/docker-compose.prod.yml exec -T database \
  psql -U "$POSTGRES_USER" -d adopt_restore_check -c \
  'select count(*) from auth.users; select count(*) from rescue.rescues; select count(*) from pets.pets;'

# 4. Repoint the app only after verification passes: update the
#    database_url secret / POSTGRES_DB and restart, or promote the scratch DB.
```

For an in-place restore after a migration disaster, **stop the writing
services first** (otherwise concurrent writes collide with the restore), then
run with `TARGET_DB=$POSTGRES_DB CONFIRM_RESTORE=I_UNDERSTAND`.

## Uploads restore

The `uploads` volume (pet photos + adoption documents) is snapshotted nightly
to S3 by `scripts/snapshot-uploads.sh` (`backup.yml`, `snapshot-uploads` job).
To restore a day's snapshot back onto the volume:

**Preconditions:** SSH to the prod host; `$BACKUP_BUCKET` / `$AWS_REGION` set.

```bash
# Sync the chosen day's snapshot back onto the volume (adjust the date).
# The real host path is production_uploads — Compose prefixes the volume
# name with the project name (the basename of /opt/ads/production), so it is
# NOT the generic "uploads" the script's default assumes.
aws s3 sync "s3://${BACKUP_BUCKET}/uploads/2026/07/18/020013/" \
  /var/lib/docker/volumes/production_uploads/_data/
```

Expected: `aws s3 sync` prints one `download:` line per restored object and
exits 0. `letsencrypt` TLS state is intentionally excluded — it regenerates on
its own. Once uploads move to S3-native storage (see the snapshot policy), the
bucket becomes the system of record and this step is no longer needed.

This manual, onto-the-volume restore is no longer the only proof the uploads
snapshot is restorable — see "Automated nightly restore verification" below,
which drills the mechanical restore (into a scratch directory, not the live
volume) every night.

## Automated nightly restore verification

A backup you have never restored is a backup you do not have. Restoring is no
longer only a manual, quarterly exercise: the
[`backup-restore-drill.yml`](../.github/workflows/backup-restore-drill.yml)
workflow runs every night (`30 3 * * *`, shortly after the 02:00 snapshot has
had time to upload), in the same `backups` GitHub environment as `backup.yml`
(ADS-1305), and, unattended, runs two independent drills:

**Postgres** (`restore-drill` job):

1. Starts a disposable scratch Postgres (the same `database` service
   `docker-compose.yml` already defines).
2. Finds the newest object under `s3://${BACKUP_BUCKET}/postgres/` (the same
   `aws s3 ls | sort | tail -n1` lookup documented above).
3. Restores it into a scratch database with `restore-postgres.sh` — reused
   as-is, the same script an operator runs by hand.
4. Asserts the restore actually loaded data (`select count(*) from
auth.users` must return at least one row) and fails the run loudly
   (`::error::`) if it doesn't.
5. Tears the scratch DB down.

**Uploads** (`restore-drill-uploads` job, ADS-1325):

1. Finds the newest day-level prefix under `s3://${BACKUP_BUCKET}/uploads/`
   (same "sort the recursive listing, take the last object" lookup as
   Postgres above, then take that object's `uploads/YYYY/MM/DD/HHMMSS` prefix).
2. `aws s3 sync`s that prefix down into a fresh temp directory — **not** onto
   the live `uploads` volume, so the drill cannot corrupt production data.
3. Asserts a non-trivial file count (`find … -type f | wc -l` must be ≥ 1) and
   fails loudly (`::error::`) if it isn't.
4. Deletes the temp directory.

This replaces the old "dump is > 1 KiB" size heuristic
(`scripts/snapshot-postgres.sh`) as the real restorability signal, and means
every snapshot is proven to restore within hours of being taken instead of
only once a quarter. Both jobs require the same `AWS_ACCESS_KEY_ID` /
`AWS_SECRET_ACCESS_KEY` `backups`-environment secrets (read-only S3 access is
enough) because, unlike `backup.yml`, they run directly on a GitHub-hosted
runner rather than SSHing to the prod host to borrow the host's own
credentials; each job no-ops (skips, doesn't fail) when those secrets aren't
configured, e.g. on a fork.

If either job fails (or `backup.yml` does), a `notify-failure` job sends an alert
through ideasquared-bot's `/alert` endpoint (signed with the `ALERT_SECRET` secret,
if configured — skipped quietly otherwise) and opens or updates a `backup-failure`-labelled GitHub issue
(ADS-1324), so a broken nightly backup or drill doesn't go unnoticed until
someone needs the backup.

What none of this replaces: repointing a real app at the restored data,
measuring RTO against the target above in a prod-like environment, and a
recorded drill log. That remains the quarterly staging drill below.

## Quarterly restore drill (staging)

The automated nightly job above proves the mechanical restore path; it
cannot prove the full disaster-recovery story end-to-end. We **cannot** prove
that against production live either — instead we rehearse it in **staging**
each quarter:

1. Pick a snapshot at random from the last 30 days of production backups.
2. On the **staging** host, provision a scratch DB in the staging Postgres:
   ```bash
   docker compose -f /opt/ads/staging/docker-compose.staging.yml exec -T database \
     createdb -U "$POSTGRES_USER" adopt_drill_$(date +%Y%m%d)
   ```
3. Restore the production snapshot into it with `restore-postgres.sh`
   (`COMPOSE_FILE=…docker-compose.staging.yml`, `S3_KEY=<the chosen key>`,
   `TARGET_DB=adopt_drill_…`). No `CONFIRM_RESTORE` needed — the target is a
   scratch DB.
4. Run the smoke-test query set (row counts on `auth.users`,
   `rescue.rescues`, `pets.pets`, `applications.applications`,
   `audit.audit_events`).
5. Record:
   - Snapshot S3 key used.
   - Restore wall-clock time (this is your measured RTO — compare to the 2h
     target above).
   - Any errors encountered + remediation.
6. File the drill log in the ops channel; archive it for at least one year
   (e.g. `docs/operations/restore-drills.md`).

A drill that fails to complete cleanly is itself the highest-priority finding
— fix the failure before the next scheduled migration.

> "Restore tested against the live production environment" is intentionally out
> of scope: there is no spare production environment to restore into safely.
> The staging drill above is the substitute and must run quarterly, starting
> once production backups are on (see
> [restore-drills.md](./operations/restore-drills.md#when-the-first-drill-is-due)).

## Troubleshooting

- **`pg_dump: error: connection to server`** — the prod stack isn't up, or the
  `database` container name / compose file is wrong. Check
  `docker compose -f $COMPOSE_FILE ps database`.
- **`psql: … ON_ERROR_STOP`** — the restore hit a failing statement and
  stopped (by design). Almost always a role / extension mismatch: ensure the
  target DB has the same extensions (`pg_trgm`, `citext`, `postgis`) and that
  the per-service schemas exist. A scratch DB created fresh in the same
  Postgres instance inherits the cluster's extensions.
- **Dump is suspiciously small** — both scripts abort below 1 KiB. Verify the
  source `POSTGRES_DB` is correct and the dump actually contains data.
