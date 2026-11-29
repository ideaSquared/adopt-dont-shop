# ADR 0018 — Build, deploy and roll back each image independently

- Status: Accepted — implemented
- Date: 2026-11-29
- Scope: `.github/workflows/docker.yml`, `.github/workflows/deploy.yml`, `.github/workflows/ci.yml`,
  `docker-bake.hcl`, `scripts/image-keys.mjs`, `scripts/deploy-keep-tags.sh`,
  `scripts/deploy-plan.mjs`, `scripts/deploy-rollout.sh`, `scripts/deploy-rollback-lib.sh`,
  `scripts/deploy-watchdog.sh`, `packages/proto/buf.yaml`
- Linear: —
- Supersedes / Superseded by: amends [ADR 0011](./0011-interim-availability-posture.md)'s
  implemented auto-rollback (whole stack → per image)

## Context

The stack is twelve services and three frontends, but it shipped as one unit:

- Every image was tagged with the commit SHA, so each commit was a new tag for all fifteen, and
  `deploy.yml` built every image it could not find for that SHA, one at a time with a plain
  `docker build` and no layer cache.
- The host wrote one `DEPLOY_SHA` and ran one `docker compose up -d`. Compose recreates a container
  whenever its `image:` string changes, so every container restarted on every deploy.
- The automatic rollback from [ADR 0011](./0011-interim-availability-posture.md) (`rollback_and_fail`)
  reverted the whole stack to `.last_sha` when any one service failed its health check, discarding
  healthy changes with it.

Services call each other over gRPC as well as from the gateway (notifications calls auth, rescue and
applications; pets and rescue call each other). Shipping them all at once hid ordering problems.
Shipping them separately makes old callers talk to new servers while a deploy is in progress.

## Decision

1. **Content keys.** Each release image has a key: a hash of the git object ids of everything its
   Dockerfile reads (the Dockerfile, the root build files, every workspace package in its
   dependency closure), the frontend build args, and the ISO week (so base-image patches still land
   weekly). A signed image is also tagged `ck-<key>`. An image whose key matches an earlier signed
   image is copied to the new commit's tag by digest, not rebuilt (`scripts/image-keys.mjs`).
2. **Build only what changed, in parallel.** `docker.yml` and `deploy.yml` build only the images they
   cannot reuse, through `docker-bake.hcl`, with the per-image GHA layer cache.
3. **Restart only what changed.** Before pinning `.env`, the host keeps the running tag of every
   image whose new tag has the same image id (`scripts/deploy-keep-tags.sh`), so compose leaves that
   container alone.
4. **Roll out in gRPC call order.** The call graph is read from source: a service calls another when
   its non-test code reads that service's `<NAME>_GRPC_URL`; frontends call the gateway
   (`scripts/deploy-plan.mjs`). Images ship in tiers, servers before callers; services that call
   each other share a tier. Each tier must pass its health check before the next starts
   (`scripts/deploy-rollout.sh`).
5. **Roll back per image.** When an image this deploy changed fails its health check, it rolls back
   to its previous tag together with every image that calls it, directly or not, and changed in the
   same deploy. Callers in later tiers start on their previous tag, so a new caller never runs
   against an old server. Healthy changes that do not call the failed image stay deployed.
6. **Backward-compatible protos only.** CI runs `buf breaking` against the base branch
   (`pnpm check:proto-breaking`). Removing, renaming or retyping a field or RPC ships as
   expand/contract over two deploys.

Out of scope: rollback after a deploy has finished (since added, see Follow-on work), `rollback.yml` (a manual
rollback still pins the whole environment to one commit), and database rollback (images only, as
before; migrations stay expand/contract per [ADR 0008](./0008-pre-deploy-migration-strategy.md)).

## Consequences

### Positive

- A change to one service builds, signs, ships and restarts one image.
- A failed service no longer takes healthy, unrelated changes down with it.
- The deploy order follows the real call graph and cannot drift from it.

### Negative / accepted costs

- Services run on different commits. `docker compose images` no longer shows one SHA; the images on
  the newest SHA are the ones the last deploy changed.
- A change to a widely shared package (`proto`, `lib.types`, `db`, `events`) or to `pnpm-lock.yaml`
  still rebuilds most or all images.
- A rollout takes up to six health-gated tiers instead of one gate. Unchanged tiers pass at once.
- A frontend that changed in the same deploy rolls back with any failed service, because every
  service sits behind the gateway it calls.

### Follow-on work

- ~~Roll back an image that goes unhealthy _after_ a deploy has finished, within a set window.~~
  Done: `scripts/deploy-watchdog.sh`, run every minute by a host systemd timer, rolls back a changed
  image (with its changed callers) that stays unhealthy for 2 minutes within 30 minutes of the
  deploy, reusing the rollout's rollback (`scripts/deploy-rollback-lib.sh`). It alerts instead when
  a shared dependency looks down, and acts at most once per deploy. See
  [deploy.md](../operations/deploy.md#post-deploy-watchdog). A host timer was chosen over
  Alertmanager driving a workflow dispatch: no GitHub token or relay to run, and no wait for a
  runner during an incident.
- Let `rollback.yml` restore individual images, not only a whole-environment SHA.

## Alternatives considered

**Separate pipelines or repositories per service.** Gives independence, but loses the single
lockfile, shared packages and atomic cross-service changes the monorepo is built on. Content keys
give the same build-only-what-changed result inside one pipeline.

**Turbo's task hash as the key.** Accurate, but needs turbo and an install on every runner step that
resolves keys, and does not cover the Dockerfiles or root files the images read. Git object ids are
available on a shallow checkout with nothing installed.

**Roll back only the failed image.** The narrowest option, but a caller deployed in the same release
may depend on the new server's contract and break against the rolled-back one.

**Roll back everything the deploy changed.** Safe, but throws away healthy independent changes:
the problem this ADR set out to fix.

## Compliance

- `pnpm test:scripts` covers the key, keep-tag, planning, rollout and rollback behaviour
  (`scripts/image-keys.test.mjs`, `deploy-keep-tags.test.mjs`, `deploy-plan.test.mjs`,
  `deploy-rollout.test.mjs`); `deploy-plan.test.mjs` also checks the real call graph places every
  image exactly once.
- CI's "Verify proto changes are backward compatible" step fails breaking `.proto` changes.
