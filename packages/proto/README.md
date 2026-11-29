# @adopt-dont-shop/proto

## Purpose

Protobuf schemas + generated TypeScript for the inter-service gRPC and NATS
contracts. Codegen is hermetic — it runs locally via ts-proto (no buf.build
remote plugin, a CAD lesson), the generated output is committed, and CI
verifies it's in sync with the `.proto` sources.

This is a service-only shared package (not a `lib.*`) — imported by every
service and by the gateway's generated clients. See the decision tree in
[`CONTRIBUTING.md`](../../CONTRIBUTING.md#where-does-my-code-go).

## Location in the architecture

See [`docs/README.md`](../../docs/README.md#libraries) for where the shared
packages sit. Every microservice domain has a versioned proto namespace under
`proto/adopt_dont_shop/<domain>/v1/`; services bind the emitted Definition
tables (`server.addService(...)`) and the gateway builds clients from the same
constructors. `@grpc/grpc-js` is a runtime dependency here, so any consumer that
imports a namespace gets it transitively.

## Scripts

```bash
pnpm generate     # regenerate src/generated (ts-proto) and src/schema.generated.ts from proto/
pnpm build        # tsc build
pnpm dev          # tsc --watch
pnpm test         # smoke test: encode/decode round-trip, dual-binding shape
pnpm check:fresh  # CI guard — generated output and schema map must match the .proto sources
pnpm check:breaking  # CI guard — no backward-incompatible change vs origin/main (PROTO_BASE_REF overrides)
pnpm lint         # ESLint
pnpm type-check   # TypeScript type-check
```

## Backward compatibility

Deploys roll images out in gRPC call order (servers before their callers, see
`scripts/deploy-plan.mjs`), so during a deploy old callers talk to new servers. Every change
must therefore be backward compatible: add fields and RPCs freely, but remove, rename or retype
one in two steps (stop using it and ship, then delete it). `pnpm check:breaking` (`buf breaking`,
rules in `buf.yaml`) fails CI otherwise.

## Field sensitivity

Every `string`, `bytes` and `map` field can carry a sensitivity level, declared with the
`(adopt_dont_shop.v1.sensitivity)` field option from
[`proto/adopt_dont_shop/v1/options.proto`](proto/adopt_dont_shop/v1/options.proto):

| Level                  | Meaning                                                                                        |
| ---------------------- | ---------------------------------------------------------------------------------------------- |
| `SENSITIVITY_PUBLIC`   | Safe to show anyone (pet name and description, rescue public name and city, published CMS).    |
| `SENSITIVITY_INTERNAL` | Operational and non-personal: ids, statuses, types, timestamps, counts, slugs, opaque cursors. |
| `SENSITIVITY_PII`      | Personal data: names, email, phone, address, date of birth, free text a person wrote.          |
| `SENSITIVITY_SPECIAL`  | UK GDPR special-category or highly sensitive: health, criminal records, credentials and 2FA.   |

The `ads-ops` masking rule is fail-closed. With no unlock in force:

- annotated `PUBLIC` / `INTERNAL` fields are visible; annotated `PII` / `SPECIAL` fields are hidden;
- an unannotated `string`, `bytes` or `map` is hidden;
- unannotated bool, numeric and enum fields are visible;
- an unannotated message field is recursed into (the container itself is visible).

So forgetting an annotation hides data rather than leaking it. Annotate a field only when you are
sure of its level, and never mark anything auth-related (passwords, tokens, secrets, TOTP, backup
codes) below `SPECIAL`.

```proto
import "proto/adopt_dont_shop/v1/options.proto";

message Example {
  string example_id = 1 [(adopt_dont_shop.v1.sensitivity) = SENSITIVITY_INTERNAL];
  string email = 2 [(adopt_dont_shop.v1.sensitivity) = SENSITIVITY_PII];
}
```

The import path starts with `proto/` because the buf module root is this package, not `proto/`.

`pnpm generate` also runs `scripts/generate-schema.mjs`, which reflects every message, enum and
service (including the sensitivity option and leading comments) into
`src/schema.generated.ts` as `PROTO_SCHEMA`. Commit the result: `pnpm check:fresh` fails CI when
either `src/generated/` or `schema.generated.ts` is stale.

## Public API / exports

The canonical list lives in [`src/index.ts`](src/index.ts). Each domain is
re-exported twice (CAD lesson #7 — ts-proto emits every message as both an
`interface` and a `const` factory, which collide in type position):

```ts
export * as AuthV1 from './generated/.../auth.js'; // value namespace
export type { LoginRequest } from './generated/.../auth.js'; // flat type
```

Namespaces follow the `<Package><Version>` convention: `PingV1` (smoke target),
`NotificationsV1`, `AuthV1`, `PetsV1`, `RescueV1`, `ApplicationsV1`, `ChatV1`,
`MatchingV1`, `ModerationV1`, `AuditV1`, `CmsV1`. `buf.gen.yaml` is configured
with `outputServices=grpc-js`, so both server Definition tables and client
constructors are emitted.

## Environment variables consumed

None.

## Testing notes

Vitest — an encode/decode round-trip smoke test plus a dual-binding shape
assertion. `pnpm check:fresh` runs `buf generate` into a tmpdir and diffs
against the committed `src/generated/`, failing the build with a "run `pnpm
generate` and commit" message when stale. See
[`docs/testing.md`](../../docs/testing.md#backend-specifics) for shared
conventions.

## Ownership

See [`.github/CODEOWNERS`](../../.github/CODEOWNERS) for the current owner of
`/packages/`.
