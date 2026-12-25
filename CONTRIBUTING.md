# Contributing to Adopt Don't Shop

**Scope:** how to contribute — branch, commit, test, and get a PR through CI. For running the stack see [README.md](./README.md#quick-start); for architecture and code patterns see [.claude/CLAUDE.md](./.claude/CLAUDE.md).

## Contents

- [Getting started](#getting-started)
- [Where does my code go?](#where-does-my-code-go)
- [Development workflow](#development-workflow)
- [Before opening a PR](#before-opening-a-pr)
- [Code style](#code-style)
- [Test requirements](#test-requirements)
- [Licensing of contributions](#licensing-of-contributions)
- [Reporting bugs / proposing features](#reporting-bugs--proposing-features)
- [Reviewing & code ownership](#reviewing--code-ownership)
- [Dependency updates](#dependency-updates)
- [E2E Testing](#e2e-testing)

## AI agent skills

This repo is set up for AI coding agents (Claude Code). [`.claude/CLAUDE.md`](./.claude/CLAUDE.md) holds the normative repo-wide rules and dispatches to task-specific skills under [`.claude/skills/`](./.claude/skills/) (backend endpoints, migrations, tests, forms, styling, and more) that load on demand. Read the relevant skill before writing code in its area — the same conventions apply whether a human or an agent is writing the change.

## Getting started

Follow the Quick Start in [README.md](./README.md#quick-start) to get the stack running locally. This repo uses pnpm, provided via Corepack — run `corepack enable` once and the version pinned by `package.json` `"packageManager"` is used automatically. Prefer [asdf](https://asdf-vm.com/) or [mise](https://mise.jdx.dev/) over nvm/Corepack? The root [`.tool-versions`](./.tool-versions) pins the same Node and pnpm versions as `.nvmrc` / `package.json` — `asdf install` or `mise install` provisions both.

### Onboarding health

`.github/workflows/onboarding-smoke.yml` runs nightly (03:17 UTC) and on manual dispatch, and — since ADS-1110 — on any push or PR that touches an onboarding-critical file (`scripts/bootstrap.mjs`, `.env.example`, `scripts/validate-env.ts`, `pnpm-workspace.yaml`, `docker-compose*.yml`), so a regression is caught on the introducing PR rather than at the next nightly run. It checks out a clean copy of the repo (no restored caches) and runs the bootstrap script non-interactively, asserting `.env` gets created, secrets get generated, and `pnpm validate:env` passes. It does not boot the docker dev stack — see the workflow file's header comment for the scope rationale (ADS-951).

## Where does my code go?

This monorepo has four workspace families. New code belongs in exactly one of them — use this decision tree to pick:

1. **Cross-service contract / DTO** (a type shared between a service and an app, or between two services) → **`packages/lib.types`**. Zero-dependency shared types and constants live here so every consumer agrees on the same shape.
2. **Reusable React UI primitive** (a button, input, layout, or any other presentational component) → **`packages/lib.components`**. Styled with vanilla-extract; consumed by `app.client` / `app.admin` / `app.rescue`. Browse the existing catalogue on [Storybook](https://ideasquared.github.io/adopt-dont-shop/) before adding a new one — see [packages/lib.components/README.md](./packages/lib.components/README.md#scripts). New components under `src/components/ui/` should ship a `*.stories.tsx` alongside the `*.tsx` / `*.test.tsx` — `pnpm run check:stories` reports stories coverage for that directory (also a nightly job summary in `.github/workflows/storybook.yml`), and a persisted floor in `stories-coverage-threshold.json` only ever ratchets upward. A drop below the floor fails the required `CI Required` check via `ci.yml`.
3. **Runtime helper shared across workspaces** (no UI) — pick by who consumes it:
   - Consumed by the **React apps** (HTTP client, hooks, formatters, domain services) → **`packages/lib.<domain>`** (e.g. `lib.api`, `lib.auth`, `lib.utils`). These are the frontend-consumable libraries.
   - Consumed only by the **services** (gRPC stubs, event schemas, DB access, infra plumbing) → **`packages/<shared>`** (e.g. `proto`, `events`, `authz`, `db`, `storage`, `observability`). These are service-only and are **not** imported by any `app.*`.
4. **Service-specific business logic** (logic that belongs to one domain service and is not shared) → **`services/<svc>/src`** (e.g. `services/pets`, `services/applications`). Follow the Gateway routes → gRPC handlers → DB layering in [.claude/CLAUDE.md](./.claude/CLAUDE.md).

The key distinction is **`lib.*` vs `packages/<shared>`**: both live under `packages/`, but `lib.*` packages are frontend-consumable (imported by the apps) while the bare `packages/*` packages (`proto`, `events`, `authz`, `db`, `storage`, `observability`, …) are service-only. When in doubt, prefer the narrowest home — promote code to a shared package only once a second consumer actually needs it.

Before making a breaking change to a `lib.*` package's public API, **check its consumer list** (`docs/libraries/<lib>-consumers.md`, linked from that package's README's "Consumers" section) — it's auto-generated from the workspace `package.json` files by `scripts/generate-dependency-docs.mjs`, so it always reflects who actually imports the package.

See the [README Project Structure](./README.md#project-structure) for the full tree and [docs/infrastructure/MICROSERVICES-STANDARDS.md](./docs/infrastructure/MICROSERVICES-STANDARDS.md) for service boundaries and gRPC/NATS ownership.

### New package READMEs

Every new `apps/*`, `services/*`, or `packages/*` package needs a README
following the canonical template for its family:
[app](./docs/templates/README.app.md), [service](./docs/templates/README.service.md),
[lib](./docs/templates/README.lib.md). `pnpm check:readmes` fails CI (the
workspace-drift job) if any workspace README is missing one of the template's
required sections.

## Development workflow

### Branch naming

```
<owner>/<ticket>-<short-slug>
# e.g. paragonjenko/ads-123-add-rescue-search
```

### Commits

All commits must follow [Conventional Commits](https://www.conventionalcommits.org/):

```
feat: add rescue search endpoint (ADS-123)
fix: correct date format in profile (ADS-124)
refactor: extract validation logic (ADS-125)
test: add edge cases for registration (ADS-126)
docs: update API reference (ADS-127)
```

Put the Linear ticket at the end of the subject, in parentheses, when the change has one. That is a team convention, not a gate: commitlint checks only the type and format, so a ticket-less subject still passes the hook and CI.

A Husky `commit-msg` hook runs [commitlint](https://commitlint.js.org/) with `@commitlint/config-conventional` to enforce the Conventional Commits format locally — non-conforming messages will be rejected before the commit is created. In an emergency you can bypass the hook with `git commit --no-verify`, but the CI commit-message check will still fail the PR.

A `.gitmessage` template at the repo root prefills `git commit` with the conventional-commit format and a list of allowed types/scopes. `pnpm bootstrap` wires it in automatically via `git config commit.template .gitmessage`; if you skipped setup, run that command yourself to enable it.

### TDD loop

This project follows strict Test-Driven Development — **no new behaviour without a test first**:

1. **Red** — write a failing test that describes the desired behaviour
2. **Green** — write the minimum code to make it pass
3. **Refactor** — clean up while keeping tests green

### Test DOM environment

All tests run on **jsdom**. Do not switch test environments per package or
re-introduce `happy-dom` — the workspace consistency check (ADS-764) will
fail CI if it reappears.

## Before opening a PR

CI spans `.github/workflows/ci.yml` (whose `ci-required` aggregator fans in fourteen jobs — see the [Full CI matrix](#full-ci-matrix-for-reference) below), plus the standalone required checks in `lib-test-guard.yml`, `schema-equivalence.yml`, and `docker.yml`'s `prod-image-smoke-gate`, plus the advisory `security.yml` and `quality.yml`. The four-command list previously documented here only covered a subset, so PRs that passed locally could still fail CI. Run the relevant tiers below before pushing.

The PR description includes a short "Before requesting review" checklist (see [`.github/pull_request_template.md`](./.github/pull_request_template.md)) that mirrors the most-failed CI checks — tick it off before requesting review.

### One-shot preflight (recommended before pushing)

Two aggregated scripts run the CI-equivalent checks for you:

```bash
pnpm ci:local:quick   # fast preflight (~30s): format:check + turbo run lint type-check
pnpm ci:local         # full preflight (~3-5min): format:check + turbo run lint type-check test:coverage + the check:* guards + test:scripts
```

`ci:local` runs `test:coverage` (with the per-package thresholds), so it covers the coverage gate as well as the drift/consistency guards. What it does **not** cover is the Playwright E2E suite — run that separately when relevant.

**Coverage parity.** Because `ci:local` runs `turbo run … test:coverage`, it enforces the same per-package thresholds CI does. Root `pnpm test` alone runs plain `turbo run test` and skips them, so a PR that's green on `pnpm test` locally can still fail CI on coverage. To reproduce just the coverage gate without the full `ci:local`, run coverage the way CI does:

```bash
pnpm exec turbo run test:coverage                 # every package, with thresholds
pnpm exec turbo run test:coverage --filter='@adopt-dont-shop/lib.api'   # scope to what you changed
```

**Coverage & timing PR comment (ADS-947).** Once `test-frontend`, `test-libs`, `test-packages`, and `test-services` finish, `ci.yml`'s `coverage-report` job posts a sticky comment on the PR showing per-package coverage delta vs `main` (only packages whose coverage changed) and this run's job timings. It updates the same comment in place on every push rather than posting a new one, and it's purely informational — it never blocks merge.

#### Pre-commit hook (lint-staged)

`.husky/pre-commit` runs [`.lintstagedrc.mjs`](./.lintstagedrc.mjs): Prettier formats the exact staged files, and ESLint runs via `pnpm exec turbo run lint --filter=...[HEAD] --continue` (ADS-905) — scoped to only the workspace packages your commit touches, using each package's own `eslint.config.js` (matching CI) rather than a single shared root config. A commit that only touches one package only lints that package.

#### Pre-push hook (ADS-732 / ADS-905)

`.husky/pre-push` will run `ci:local:quick` automatically before every `git push`. The hook file itself defaults to off so a fresh `git clone` (without running `pnpm bootstrap`) never surprises anyone — but `pnpm bootstrap`'s interactive prompt defaults to **yes**, so answering with a bare Enter during onboarding enables it. Recommended for at least your first month. You can also toggle it manually once per checkout:

```bash
pnpm hooks:enable    # creates .husky/.prepush-enabled (gitignored)
pnpm hooks:disable   # removes the marker
pnpm hooks:status    # show whether the hook is currently enabled
```

One-off run without enabling: `ADS_PREPUSH=1 git push`. Emergency bypass when the hook is enabled: `git push --no-verify` (the same flag works for the existing pre-commit / commit-msg hooks). The hook is always skipped under `CI=true`.

### Fast feedback (run every time, ~30s)

These are the quickest signals and cover lint, unit tests, type-check and formatting across every workspace:

```bash
pnpm lint
pnpm test
pnpm type-check
pnpm format:check
```

### Slow but matches CI (run before pushing the final commit)

These checks are enforced by CI but are **not** covered by the fast tier above:

```bash
# Service tests (lint + test + type-check across all services/*)
pnpm exec turbo run lint test type-check --filter='@adopt-dont-shop/service.*'

# Catches new lib.* packages without tests
node scripts/check-lib-tests.mjs

# Catches high-severity vulnerabilities across all workspaces (mirrors security.yml).
# NOT `pnpm audit`: npm's quick-audit endpoint returns 410, so CI queries npm's
# bulk advisory endpoint against pnpm-lock.yaml via this script instead.
node scripts/audit-bulk.mjs

# Fast @smoke E2E subset — the headline journeys only (~1-2 min).
# On PRs touching app/service code, CI runs this same subset automatically
# (the `test-e2e-smoke` job) unless the PR carries the `run-e2e` label — and
# it BLOCKS MERGE on failure (ADS-1321), so run it locally before pushing.
pnpm test:e2e:smoke

# Full Playwright E2E suite — run if you touched anything user-facing or auth (~5 min).
# Requires the Docker stack running (pnpm docker:dev:detach).
# In CI this is opt-in on PRs: add the `run-e2e` label to run it there too
# (see "CI behaviour" under E2E Testing below).
pnpm test:e2e
```

> The `test-services` CI job runs lint, `test:coverage`, and type-check for every `service.*` package. Every service declares its own coverage thresholds in its own `vitest.config.ts` (see "Coverage thresholds" below) — that's what makes its coverage gate; there is no shared fallback file.

### Full CI matrix (for reference)

The `ci-required` aggregator job in `ci.yml` fans in these fourteen jobs (its `needs:` list, in order). For the authoritative branch-protection reference, see [`.github/workflows/README.md`](./.github/workflows/README.md#branch-protection):

1. **Verify Workspace ↔ Filesystem Alignment** (`ci.yml` → `workspace-drift`) — catches a `lib.*` added to the `pnpm-workspace.yaml` globs with no matching directory (or vice-versa); also runs the repo-wide format/docs/env drift guards.
2. **Verify Commit Messages** (`ci.yml` → `commit-lint`) — runs commitlint over every commit on the PR (ADS-1103); the local `commit-msg` hook that `--no-verify` bypasses is not enough.
3. **Detect Changes** (`ci.yml` → `changes`) — classifies which areas a change reaches (`scripts/ci-affected.mjs`, from turbo's dependency graph) and its outputs gate the heavier jobs below. A frontend-lib change reaches only the apps that depend on it; a service change reaches only backend and e2e. Root configs and edits to `ci.yml` run everything.
4. **Build Shared Libraries** (`ci.yml` → `build-libs`) — compiles every `lib.*` package into `dist/` and saves it to an `actions/cache` entry (ADS-909) that the downstream test jobs restore via `.github/actions/checkout-and-setup` instead of rebuilding.
5. **Frontend Tests (app.client / app.admin / app.rescue)** (`ci.yml` → `test-frontend` matrix, ×3) — lint + test:coverage + type-check + build per app.
6. **Library Tests** (`ci.yml` → `test-libs`) — lint, test:coverage and type-check across every `lib.*`.
7. **Package Tests** (`ci.yml` → `test-packages`) — lint + test:coverage + type-check across the service-only shared packages under `packages/*` that are not `lib.*` (`proto`, `events`, `authz`, `db`, `storage`, `observability`, …). Gated on the `packages` output (a shared package, or something that depends on it, changed).
8. **Service Tests** (`ci.yml` → `test-services`) — lint + test:coverage + type-check across every `services/*` package. Added in ADS-822 so zero-test services no longer merge green. DB-backed integration tests (ADS-1315) run here too, against a real Postgres service container — see [docs/testing.md](./docs/testing.md#integration-tests-real-postgres--ads-1315).
9. **Contract Tests (Pact)** (`ci.yml` → `test-contracts`) — two-phase consumer-driven Pact verification (consumers write pact files, providers verify them). Gated on the `backend` path filter — frontend-only PRs skip it (treated as success). See [ADR 0005](./docs/adr/0005-pact-contract-tests.md) (ADS-816).
10. **Verify Dev Auth is Properly Gated** (`ci.yml` → `dev-auth-guard`) — production bundle scan ensuring dev-auth bypass code is properly gated (ADS-676).
11. **E2E Tests (Playwright) shard N/4** (`ci.yml` → `test-e2e-shard` matrix, ×4) — the full Playwright suite split across four shards (`--shard=i/4`), each on its own runner and stack. Same opt-in gating as `test-e2e` below, which fans the shards in.
12. **E2E Tests (Playwright)** (`ci.yml` → `test-e2e`) — full Docker stack + browser suite. **Opt-in on PRs:** runs in the merge queue and on `workflow_dispatch`, or on a PR carrying the **`run-e2e`** label; otherwise skipped (treated as success). When it runs, a failure blocks the PR. Reworked for the post-monolith gateway stack in ADS-792.
13. **E2E Smoke (Playwright)** (`ci.yml` → `test-e2e-smoke`) — the `@smoke` critical-path subset, running automatically on PRs touching app/service code (unless labelled `run-e2e`, where the full suite already covers it). **Required (ADS-1242 / ADS-1321)** — unlike the full suite, a smoke failure blocks merge.
14. **Validate Observability Config** (`ci.yml` → `validate-observability-config`) — `promtool`/`amtool` syntax-check the committed Prometheus rules/config and Alertmanager config (ADS-1324). Path-filtered to `infra/prometheus/rules/**` and `observability/{prometheus,alertmanager}/**`.

Checks that run but are **not** part of `ci-required`:

- **Verify every lib.\* package has tests** (`lib-test-guard.yml`) — runs `scripts/check-lib-tests.mjs`. A separate required check in branch protection.
- **Schema Equivalence** (`schema-equivalence.yml`) — applies every service's migrations against a fresh Postgres and asserts they apply cleanly and idempotently, then replays new migrations against seeded data. A separate required check in branch protection, path-filtered to migrations.
- **Production Image Smoke** (`docker.yml` → `prod-image-smoke-gate`, which always reports and wraps the `prod-image-smoke` boot job, ADS-1400) — a separate required check in branch protection (ADS-1314), not part of `ci-required` because it lives in a different workflow file — see [`.github/workflows/README.md`](./.github/workflows/README.md#docker-workflow-dockeryml). The boot job only runs on PRs that change deploy files or carry the `run-smoke` label (and on every push to `main`, where the deploy gate requires it); run `pnpm smoke:prod` locally for the same test.
- **Dependency Audit** (`security.yml`) — one `dependency-audit` job running `node scripts/audit-bulk.mjs`; advisory.
- **Dependency Check** (`quality.yml`) — one `dependency-check` job: `pnpm outdated -r` and `pnpm list -r --depth 0`, both advisory (`continue-on-error`).

If you skip the slow tier locally, expect CI feedback within ~10 minutes — just be ready to fix and push again. PRs that fail any of the fourteen `ci-required` jobs above, or the `Production Image Smoke` / `Verify every lib.* package has tests` / `Schema Equivalence` checks, will not be merged.

## Code style

Full guidelines are in [.claude/CLAUDE.md](./.claude/CLAUDE.md). Key rules:

- TypeScript strict mode — no `any`, no type assertions without justification
- Schema-first types: define a [Zod](https://zod.dev/) schema, then `z.infer<>` the type
- Immutable data; pure functions; no nested if/else (use early returns)
- Functional components only in React; no class components

### Markdown formatting

Markdown (`*.md`) is formatted by Prettier like everything else:

- `pnpm format` / `pnpm format:check` cover it, and `.vscode/settings.json` formats it on save.
- **Exception:** `docs/tasks.md` is excluded in `.prettierignore` — `scripts/generate-task-index.mjs` regenerates it with unpadded Markdown tables that Prettier would re-pad, so the generator and Prettier would otherwise fight on every run.
- Other generated Markdown stays **in** Prettier's scope because its generator already emits Prettier-idempotent output: `docs/libraries/*-consumers.md`, and the `## Consumers` / `### Library consumer lists` blocks `scripts/generate-dependency-docs.mjs` writes into `docs/README.md` and `packages/lib.*/README.md`.
- If you touch either generator, keep its Markdown idempotent under `prettier --write` (blank line before headings, no unpadded tables) rather than reaching for another `.prettierignore` entry.

### Editor configuration

A repo-root `.editorconfig` enforces 2-space indent, LF line endings, UTF-8, final newline, and trimmed trailing whitespace — matching Prettier so format-only diffs don't show up in code review. VSCode picks this up out of the box (see `.vscode/extensions.json`). For other editors, install the EditorConfig plugin:

- **WebStorm / IntelliJ**: bundled, no install needed
- **Vim**: [editorconfig-vim](https://github.com/editorconfig/editorconfig-vim)
- **Neovim**: [editorconfig.nvim](https://github.com/gpanders/editorconfig.nvim) (or built-in since 0.9)
- **Sublime Text**: [EditorConfig](https://github.com/sindresorhus/editorconfig-sublime)
- **Zed / Helix**: built-in support

## Test requirements

Every package uses **Vitest** (`vitest run`). The React apps and `lib.components` add React Testing Library on top. Use the `pnpm test` / `pnpm test:watch` / `pnpm test:coverage` scripts defined in each package.

The tightest inner loop is `pnpm --filter <pkg> test:watch` — run it from the repo root, scoped to the package you're editing (e.g. `pnpm --filter @adopt-dont-shop/lib.api test:watch`). The root `pnpm test:watch` / `pnpm test:changed` scripts (ADS-944) exist for discoverability and repo-wide use, but for a single package `--filter` is still preferred.

Tests must cover **behaviour**, not implementation. 100% coverage is expected but tests must always be grounded in business requirements, not internal structure.

### Test layout

Pick the layout that matches the package, and keep new tests inside `src/`:

- **React libs / apps** (`app.*`, `lib.components`, anything exporting `.tsx`): co-locate next to the source — `Button.tsx` + `Button.test.tsx`.
- **Services and non-UI libs** (`services/*`, `lib.api`, `lib.utils`, …): tests co-located next to the source in `src/` (e.g. `src/grpc/handlers.ts` → `src/grpc/handlers.test.ts`).
- **Top-level `__tests__/` outside `src/` is disallowed** — the shared Vitest `include` glob only picks up files under `src/`, so anything else is silently skipped. `scripts/check-workspace-consistency.mjs` enforces this.

This is a forward-looking rule (ADS-737); we are not bulk-moving existing tests. If you touch a file that lives in an old location, move it as part of that change.

### Coverage thresholds

CI runs `test:coverage` (not plain `test`) across `app.*`, `lib.*`, the
non-`lib.*` `packages/*`, and `services/*`. Enforcement lives **per package**:
every `packages/lib.*` and `services/*` package declares its own
`test.coverage.thresholds` in its own `vitest.config.ts`, inheriting
everything else from `vitest.shared.config.ts` (whose own default is 0% —
a safety net, not a real floor). This is the only coverage-threshold
mechanism in the repo (ADS-1004); there is no persisted root thresholds file.

```typescript
import { defineLibConfig } from '../../vitest.shared.config';

export default defineLibConfig({
  test: {
    coverage: {
      thresholds: { statements: 80, branches: 80, functions: 80, lines: 80 },
    },
  },
});
```

`scripts/check-workspace-consistency.mjs` fails CI if any `packages/lib.*`,
`services/*`, or hand-written non-`lib.*` `packages/*` package (e.g. `authz`,
`events`) omits this block — a new package can't silently land at 0%.
Generated `packages/proto` is exempt: ts-proto output isn't hand-written code
worth a coverage floor. A package that genuinely can't be measured yet (e.g.
pre-existing test failures) still declares the block explicitly, at 0, with a
comment explaining why and linking the tracking ticket — that counts as
"declared".

#### Automated ratchet (ADS-796)

Thresholds are raised over time by a ratchet instead of being edited by hand
to an arbitrary number. `scripts/ratchet-coverage.mjs` reads a package's v8
coverage summary (`coverage/coverage-summary.json`, emitted by the vitest
`json-summary` reporter) and the thresholds already declared in that
package's own `vitest.config.ts`, then rewrites them in place:

```bash
# raise packages/lib.api's declared thresholds towards measured coverage
# (minus a 1% margin) — run test:coverage for the package first so
# coverage/coverage-summary.json exists
pnpm --filter @adopt-dont-shop/lib.api test:coverage
pnpm run ratchet:coverage -- --package packages/lib.api

# preview without writing vitest.config.ts
pnpm run ratchet:coverage -- --package services/chat --dry-run
```

The rule is one-directional and pure (unit-tested via `pnpm run test:scripts`):
a threshold is **never lowered**, and is only raised when measured coverage
clears the current floor by more than the safety margin. The ratchet requires
an existing `thresholds` block to raise — it errors if the package's
`vitest.config.ts` doesn't declare one yet (add the initial block by hand
first, per the example above).

**Exemptions:** a package that cannot meet a rising floor sets (or keeps) a
lower `thresholds` block in its own `vitest.config.ts`, with a comment linking
the tracking ticket. Nothing outside that file overrides it.

## Licensing of contributions

Contributions are accepted under the [AGPL-3.0-only](./LICENSE) licence that covers this repository. A Contributor Licence Agreement (CLA) will be required before external contributions are merged; details to follow.

## Reporting bugs / proposing features

Use the issue templates in [`.github/ISSUE_TEMPLATE/`](./.github/ISSUE_TEMPLATE/):

- [Bug report](./.github/ISSUE_TEMPLATE/bug_report.yml)
- [Feature request](./.github/ISSUE_TEMPLATE/feature_request.yml)

## Reviewing & code ownership

Code ownership is defined in [`.github/CODEOWNERS`](./.github/CODEOWNERS). All PRs require at least one approved review before merge.

## Dependency updates

[Dependabot](./.github/dependabot.yml) is the single source of truth for dependency PRs (npm workspace, GitHub Actions, Docker image digests and compose images). It opens monthly grouped minor/patch version-update PRs (majors as their own PRs) plus security updates; see [docs/operations/dependency-updates.md](docs/operations/dependency-updates.md). Adjust the schedule there; do not add a second update bot.

Shared toolchain and runtime deps (typescript, react, pg, nats, the vitest and eslint stacks and their `@types/*`) are declared once under `catalog:` in `pnpm-workspace.yaml`. To share another dep, add it there and write `"catalog:"` in every `dependencies` / `devDependencies` entry; `pnpm check:catalog` fails on a literal range for a cataloged dep. Bump a cataloged dep in the catalog only. `peerDependencies` stay literal ranges and are never cataloged: several are multi-major (`^18 || ^19`), and a single catalog entry would drop React 18 support for consumers of our published libs. Dependabot [supports pnpm workspace catalogs](https://github.blog/changelog/2025-02-04-dependabot-now-supports-pnpm-workspace-catalogs-ga/), so the existing `npm` update entry needs no catalog-specific config.

To fix an advisory in a transitive dependency, refresh the lockfile or bump the parent package first. Use `pnpm.overrides` only when no released parent allows the patched version; the Stale Overrides check fails once an override stops being needed. See [docs/security/dependency-policy.md](docs/security/dependency-policy.md#fixing-a-transitive-advisory-and-when-to-use-pnpmoverrides).

## E2E Testing

End-to-end tests live in `e2e/` and run against the full Docker Compose stack. Playwright is used for all browser automation.

### Running E2E tests locally

You need the full stack running first (`pnpm docker:dev` or `pnpm docker:dev:detach`). Then:

```bash
# Run the full suite (headless)
pnpm test:e2e

# Interactive UI mode — pick individual tests, see live browser, time-travel debug
pnpm test:e2e:ui

# Step-by-step debugger (opens browser + Playwright Inspector)
pnpm test:e2e:debug

# Headed mode — runs tests in a visible browser window
pnpm test:e2e:headed

# Open the last HTML report
pnpm test:e2e:report
```

### Debugging a flaky or failing test

1. Identify the failing spec from the Playwright HTML report (`pnpm test:e2e:report`) or the CI artifact `e2e-playwright-report`.
2. Run it in headed mode to watch what the browser does:
   ```bash
   pnpm exec playwright test --headed tests/client/my-test.spec.ts
   ```
3. Use `test:e2e:debug` to pause at each action with the Playwright Inspector.
4. Check `e2e/test-results/` for screenshots and videos captured on failure (`screenshot: 'only-on-failure'`, `video: 'retain-on-failure'`).
5. Traces are captured on the first retry (`trace: 'on-first-retry'`). Open a trace with:
   ```bash
   pnpm exec playwright show-trace e2e/test-results/<test-dir>/trace.zip
   ```

### CI behaviour

- **E2E is opt-in on PRs.** The `test-e2e` job runs automatically in the merge queue (when the change reaches the stack), on `main` before each deploy (`ship.yml` starts CI there) and via manual `workflow_dispatch`. On a pull request it is skipped (which `ci-required` treats as success) **unless** you add the **`run-e2e`** label — adding it re-triggers CI and runs the full Playwright suite. Add the label once your branch is ready (especially for user-facing, auth, or cross-app changes); leaving it off keeps in-progress PRs fast, but a failure then only shows up once the PR is queued. See the `test-e2e` job in `.github/workflows/ci.yml`.
- **A `@smoke` subset runs automatically and blocks merge.** On PRs touching app/service code, the `test-e2e-smoke` job runs the critical-path `@smoke` journeys without waiting for the `run-e2e` label (ADS-1242). It **is** in `ci-required`'s needs (ADS-1321 / P1-15) — a smoke failure blocks the PR, closing the gap where any of the headline journeys could regress and merge green; it is skipped when the PR carries `run-e2e` (the full suite already covers it). Reproduce it locally with `pnpm test:e2e:smoke`.
- Playwright runs with `retries: 1` in CI (`retries: CI ? 1 : 0` in `e2e/playwright.config.ts`). A test must fail twice in a row before it counts as a failure.
- Flaky retry counts are printed in the "Report E2E retry counts" CI step.
- When E2E does run (labelled PR or `main` push) it is a blocking signal — a failure fails the PR check. The suite was reworked for the post-monolith gateway stack in ADS-792 (see the `ci-required` aggregator in `.github/workflows/ci.yml`).

### Selector guidelines

- Prefer `data-testid` attributes and ARIA role queries over CSS selectors.
- Use `getByRole`, `getByLabel`, `getByTestId` in that order of preference.
- Add deterministic waits (`waitForURL`, `waitForSelector`, `expect(locator).toBeVisible()`) instead of arbitrary `page.waitForTimeout` calls.
