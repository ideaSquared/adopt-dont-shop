# ADR 0017 — Serve the shared ops contract over HTTPS, keep the rest of service-ops on the loopback

- Status: Accepted
- Date: 2026-11-15
- Scope: the `/ops/v1/` locations in `deploy/gateway/nginx.conf`, `scripts/check-gateway-staging-access.mjs`, and how `eng ops ads` reaches `service-ops`
- Linear: —
- Supersedes / Superseded by: amends [ADR 0016](./0016-developer-ops-cli.md) for the `/ops/v1` path only

## Context

[ADR 0016](./0016-developer-ops-cli.md) keeps `service-ops` on the host loopback, so reaching it takes an
SSH tunnel. That means a Unix user per engineer on the VPS, an `sshd` `Match` block, a key on the
server and a one-time host-key prompt, on top of membership of the `adoptdontshop` GitHub team. In
practice that was too much setup just to run a read-only command against staging.

`service-ops` also serves the shared `@ideasquared/ops` contract under `/ops/v1` (catalog and invoke),
which is what `eng ops` speaks for every product. creatrgrid serves the same contract on its public
Worker, gated only by GitHub team membership. Agent Idea's logs work the same way.

`/ops/v1` is already the narrow part of `service-ops` (`services/ops/src/shared-ops.ts`):

- Every request carries a GitHub token, and the handler checks it against the `adoptdontshop` team on each request. There is no session to steal.
- Unlocks are never applied, so masked fields stay masked. Request fields annotated as PII or special category, or with no annotation, are not offered.
- Production originally offered reads only. Since 2026-11-20 it offers the same writes as staging: `eng` makes the operator type the product name before any production write, `--yes` never skips that, and the server still previews (dry run) before executing.
- Calls go through the same minted principal, dry run and audit trail as `pnpm ops`.

## Decision

- The edge gateway routes `/ops/v1/` (and nothing else) to `service-ops`:
  - staging: `https://staging-api.adoptdontshop.app/ops/v1/`;
  - production: `https://api.adoptdontshop.app/ops/v1/`.
- That one location skips the staging IP allowlist and password, because the contract carries its own bearer token in the `Authorization` header, which basic auth would also use. `scripts/check-gateway-staging-access.mjs` fails CI if any other staging location skips them.
  - Update 2026-11-30: staging is now behind Cloudflare Access through a Cloudflare Tunnel, not an IP allowlist and password. The exemption is an Access application (`ads-staging-ops`, path `ops/v1`, a Bypass policy) instead of nginx directives, and the CI check now guards that staging vhosts listen only on the tunnel port. See `docs/infrastructure/STAGING-SETUP.md`, "Who can see staging".
- The rest of `service-ops` (the `/v1` API behind `pnpm ops`: device-flow sessions, unlocks, history) stays on the loopback behind the SSH tunnel, exactly as ADR 0016 says. It is the break-glass path for revealing personal data.
- `eng ops ads` calls the HTTPS URLs directly. Engineers need only the GitHub team and `gh auth login` (with `read:org`).

## Consequences

- One lock instead of two for `/ops/v1`: a GitHub token with team membership. A stolen token, valid while the person is in the team, can run staging and production writes: `eng`'s typed confirmation is a client-side step, so a direct call with the token skips it. Removing someone from the team cuts them off at once.
- `/ops/v1` is reachable from the internet, so it is rate limited at the edge (the `api` zone) like the rest of the API.
- An attacker reaches the team check first. A bug in `@ideasquared/ops`'s token check or in `shared-ops.ts` would now be exposed. Both have tests, and the PII rules there fail closed.
- Engineers need SSH only for `pnpm ops` (unlocks and history).

## Amendment 2026-12-01: demo recipes over `/ops/v1`

`/ops/v1` now serves the `demo.*` recipes in dev and staging (they stay refused in prod by the registry's `envs`). They were left out at first because they chain several RPCs; that is not a reason to keep them behind SSH, and it meant creating a test login on staging needed a Unix user on the VPS.

- The result includes the generated logins (the entry's `revealOnExecute` fields). These are fresh `demo-…@example.com` accounts made by the call, not stored personal data. Unlocks are still never applied, so every other masked field stays masked.
- `demo.latest-email` stays out: its only input is an email address, and this API takes no personal data in a request.
- A repeated string field is offered as one comma-separated string, because the contract has no list type. Today that is only `demo.delete-kit`'s `userIds`.
- New exposure: a GitHub token in the team can create staging accounts, including a demo admin and moderator, without SSH. The same token could already run every other staging write, and the team check, audit trail and rate limit are unchanged.

## Amendment 2026-12-02: Cloudflare Access sign-in for the hosted simulator (staging only)

The demo recipes are now also run from a hosted copy of `apps/dev`, the simulator, at `staging-simulator.adoptdontshop.app`, so a team member can create staging test data from a browser with no local setup. A static page cannot hold a GitHub token safely, so on staging `/ops/v1` also accepts the token Cloudflare Access signs for a signed-in user.

- nginx on the simulator host forwards the `Cf-Access-Jwt-Assertion` header to `/ops/v1` as the bearer token. `service-ops` verifies it (`services/ops/src/access.ts`): RS256 against the team's published keys, issuer `https://ideasquared.cloudflareaccess.com`, the `ads-staging` application's AUD tag, and expiry. A token that fails any check is `unauthenticated`; GitHub is not asked.
- The team check is the Access application's policy (GitHub team `AdoptDontShop`), not a GitHub API call. A valid token for that application means Access admitted a team member.
- The operator is recorded by the token's `sub`, the Access user id (a UUID; Zero Trust → Users maps it to a person), never by name or email.
- Staging only. `loadConfig` refuses `OPS_ACCESS_TEAM_DOMAIN` / `OPS_ACCESS_AUD` with any other `OPS_ENV`, so an Access session cannot reach production through this path. With `OPS_ACCESS_AUD` unset it is off, and `/ops/v1` behaves as before.
- New exposure: anyone holding a valid Access session for `ads-staging` (a team member's browser) can run every staging write `/ops/v1` offers, not only the demo recipes. That is the same reach a team member's GitHub token already has on staging. The audit trail and rate limit are unchanged.
