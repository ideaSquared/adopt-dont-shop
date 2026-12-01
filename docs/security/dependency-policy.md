# Dependency update & vulnerability policy

How CI treats dependency risk vs. staleness, and how Dependabot keeps updates
moving. Audience: anyone triaging a red dependency check or an update PR.

`Last reviewed: 2026-11-30`

Four CI surfaces watch the dependency graph. Two block merges on real risk
(one on the npm advisory data, one on the built image), one fails when a
security override in `pnpm.overrides` is no longer needed, and one surfaces
staleness without blocking anything.

## Blocking: `security.yml` (Dependency Audit)

`node scripts/audit-bulk.mjs` runs on every push/PR touching a workspace
package plus a weekly scheduled run. **`high` and `critical` severity
vulnerabilities fail the job** — no `continue-on-error`. A red
`security-audit` check must be resolved (patch, upgrade, or an explicit
accepted-risk note in the PR) before merge.

`low` and `moderate` findings do not fail the job. They are still written to
the run's job summary (`GITHUB_STEP_SUMMARY`) so they're visible on the
workflow run page for anyone who looks.

> **Why not `pnpm audit`?** npm retired the quick-audit endpoint `pnpm audit`
> calls (it now returns HTTP 410), so the command fails on every run
> regardless of the dependency tree. `scripts/audit-bulk.mjs` queries npm's
> supported _bulk advisory_ endpoint directly against the versions resolved in
> `pnpm-lock.yaml` — same npm advisory data, same `high`/`critical` gate.

## Blocking: `docker.yml` (Trivy image scan)

`docker.yml` builds each service's production image on every PR and push, then
runs the Trivy scanner against it (`aquasec/trivy image --severity CRITICAL,HIGH
--exit-code 1`, ADS-833). A `CRITICAL` or `HIGH` finding in the built image
fails the job. This catches vulnerabilities in the OS base layer and any
transitive dependency that `audit-bulk.mjs` (which reads `pnpm-lock.yaml`) does
not surface.

**Sync invariant — `.trivyignore` ↔ `scripts/audit-bulk.mjs`.** Both scanners
carry an exemption list, and they must agree: an advisory that is un-actionable
in the npm-audit gate (no reachable patched version) is equally un-actionable in
the image scan. When you add or remove an exemption in one, do the same in the
other in the same PR. Both files carry a comment stating this; keep them in sync.
Today both lists are empty.

## Fixing a transitive advisory, and when to use `pnpm.overrides`

Most advisories in transitive packages are fixed by resolving again, not by
forcing a version:

1. **Refresh the lockfile** (`pnpm update <package>`; Dependabot security updates do the same for flagged packages).
   pnpm resolves the highest version each consumer's range allows, so if the
   parent's range already includes the patched release, this is the whole fix.
2. **Bump the parent** when its range excludes the patched release but a newer
   parent allows it.
3. **Override** (`pnpm.overrides`) only when no released parent allows the fix.
   Add an `overridesDocumentation` note naming the advisory and the parent
   that needs it (`pnpm check:overrides-docs` enforces the note).

An override that outlives its reason is not harmless: it hides the parent's
real range, so nobody notices when it could be dropped. In October 2026 the
block held 33 security overrides; 30 no longer changed what got installed, and
only one (`uuid`, whose `firebase-admin` chain still declares `^9`) survived the
cleanup.

### Blocking: `stale-overrides.yml` (Stale Overrides)

`node scripts/check-stale-overrides.mjs` (`pnpm check:stale-overrides`) runs on
PRs and pushes that change `package.json` or `pnpm-lock.yaml`, and weekly. For
each security override it reads every consumer from `pnpm-lock.yaml`, looks up
the range that consumer declares (workspace specifiers from the lockfile,
third-party manifests from the npm registry), and works out what pnpm would
resolve without the override. **If no consumer would land on a vulnerable
version, the override is stale and the job fails.** Remove the override and its
note, run `pnpm install`, and confirm `node scripts/audit-bulk.mjs` still
passes.

Nested `parent>child` shims exist for peer compatibility, not security, and the
script skips them, along with any dedup pin listed in
`NON_SECURITY_OVERRIDE_BASES`. The React and `@types/react` pins are exact
`catalog:` entries in `pnpm-workspace.yaml`, not overrides. A consumer range the script cannot
evaluate (a git URL, an alias of another package) counts as still needing the
override, and a registry error fails the job rather than passing unverified.

The weekly run matters because an upstream release can make an override stale
with no change in this repo. A red scheduled run is the prompt to remove it.

## Advisory: `quality.yml` (Dependency Check)

`pnpm outdated -r` never fails the job. Falling behind on non-security
version bumps is a maintenance cost, not an incident. Dependabot does not open
PRs for routine updates (see [CONTRIBUTING.md](../../CONTRIBUTING.md#dependency-updates)),
so this summary is where staleness shows.
Its output is written to the run's job summary (`GITHUB_STEP_SUMMARY`) so
it's visible on the workflow run page without needing to expand a log —
before ADS-903 this ran with a silent `continue-on-error: true` and nobody
looked at it.

`pnpm list -r --depth 0` (duplicate-dependency check) is similarly advisory
and non-blocking.

## Why the split

Treating "outdated" and "vulnerable" as the same signal either makes CI too
noisy to trust (blocking on routine minor bumps) or too quiet to act on
(everything green regardless of a real CVE). Splitting them means:

- A red check always means something a reviewer must act on.
- Staleness is visible without being a merge gate. Routine bumps are made by
  hand when wanted; Dependabot only opens PRs for security advisories.

## Dependabot

`.github/dependabot.yml` is security-only:

- `open-pull-requests-limit: 0` on every ecosystem (npm, GitHub Actions, Docker,
  docker-compose) switches routine version updates off.
- Dependabot security updates ignore that limit and open a PR per advisory, for
  npm and GitHub Actions. Image digests have no advisory feed: the Trivy gate
  above is what flags a stale base image, and its digest is bumped by hand.
- The weekly schedule, 3-day `cooldown` and groups stay in the file, dormant,
  and apply again if a limit is raised above 0.
- Nothing automerges; every PR is reviewed.

Dependabot does not decide vulnerability policy — a CVE is gated by the two
blocking surfaces above, not by waiting for a Dependabot PR.
See [dependency-updates.md](../operations/dependency-updates.md).
