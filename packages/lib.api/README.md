# @adopt-dont-shop/lib.api

## Purpose

A **pure HTTP transport layer** for the frontend apps: a typed `ApiService`
with a request/response interceptor pipeline, cookie-based auth (every request
sends `credentials: 'include'`; the gateway sets the session cookies), a
double-submit CSRF token on state-changing requests (the non-HttpOnly
`csrfToken` cookie is echoed in the `x-csrf-token` header), structured error
types with HTTP status mapping, configurable `AbortController` timeouts, and a
small in-memory request cache. A `getAuthToken` config hook is a bearer-token
escape hatch for non-cookie callers, not the default path. The domain libraries
(`lib.auth`, `lib.pets`, `lib.chat`, …) build on top of this — it is the
infrastructure layer beneath them.

## Location in the architecture

See [`docs/README.md`](../../docs/README.md#libraries) for where the shared
libraries sit. This is the bottom of the frontend stack: apps → domain
libraries → `lib.api`. For authentication flows (login, register, session,
refresh) use [`@adopt-dont-shop/lib.auth`](../lib.auth/README.md), which wraps
this package — `lib.api` deliberately exports no `authService`.

## Scripts

```bash
pnpm dev          # tsc --watch
pnpm build        # tsc → dist/
pnpm test         # Vitest (run mode)
pnpm lint         # ESLint
pnpm type-check   # TypeScript type-check
pnpm openapi:types   # regenerate src/generated/gateway-api.ts from openapi/gateway.json
```

## Public API / exports

The canonical list lives in [`src/index.ts`](src/index.ts):

- `ApiService` (class), `apiService` (default singleton), `api` (alias).
- `API_PATHS`, `buildApiPath` — URL helpers. (Note: `API_PATHS.AUTH.REFRESH`
  is `/auth/refresh` in code, but the gateway route is `/auth/refresh-token` —
  tracked as a code mismatch, see F14.)
- Everything from `./interceptors` and `./errors` (the error classes each
  extend `Error` directly — `createHttpError(status, …)` picks the right one:
  `ApiError`, `NotFoundError`, `AuthenticationError`, `AuthorizationError`,
  `ConflictError`, `ValidationError`, `NetworkError`, …).
- Types from `./types` (`ApiServiceConfig`, `FetchOptions`, `ApiResponse`,
  `PaginatedResponse`, `ApiPet`, `TransformedPet`, …).
- `createGatewayClient`, `gatewayClient` and the `Gateway*` types: the typed
  gateway client (see [Typed gateway client](#typed-gateway-client-openapi)).

`ApiService` methods: `get` / `post` / `put` / `patch` / `delete`, `fetch` /
`fetchWithAuth`, `uploadFile`, `healthCheck`, `getCsrfToken()` (resolves the
double-submit CSRF token — public, and reused by `lib.chat` for its own
requests), plus `updateConfig` / `getConfig` / `clearCache` / `clearCsrfToken`.
Configure the singleton once per app via
`apiService.updateConfig({ apiUrl, getAuthToken, timeout, debug })` — pass
`getAuthToken` only for the bearer-token escape hatch; cookie auth needs no
config.

## Typed gateway client (OpenAPI)

`createGatewayClient(api)` wraps an `ApiService` with types generated from the
gateway's OpenAPI document. Paths are the spec's templates, and params, query,
body and response are typed per operation. An unknown path, a wrong method, a
missing path param or a wrong body field fails `pnpm type-check`. Every call
still goes through the `ApiService` you pass in, so cookies, the CSRF token and
`ApiError` work exactly as with a direct call.

```ts
import { apiService, createGatewayClient } from '@adopt-dont-shop/lib.api';

const gateway = createGatewayClient(apiService); // or a service's injected ApiService
const { data } = await gateway.get('/api/v1/pets/{id}', { path: { id: petId } });
await gateway.post('/api/v1/pets/{id}/status', {
  path: { id: petId },
  body: { toStatus: 'adopted', reason },
});
```

`gatewayClient` is a ready-made client over the shared `apiService`. The
response type is the published contract, not a runtime parse, just as it is for
`apiService.get<T>`.

The files involved:

- `openapi/gateway.json` is the committed spec. It is written from the
  gateway's route schemas (`services/gateway/src/routes/*.schemas.ts`).
- `src/generated/gateway-api.ts` is generated from that spec by
  openapi-typescript. Do not edit it.
- `pnpm check:openapi-fresh` (in `ci:local` and CI) regenerates both and
  fails if either differs from the committed copy.

To add or change a route:

1. In the gateway, declare the request and response as Zod schemas in the
   domain's `*.schemas.ts` file. Wire them into the route's `schema:` with
   `requestSchema` / `responseSchema` from `services/gateway/src/routes/route-schema.ts`.
   Add a test that the response keeps the fields the route sends.
2. From the repo root, run `pnpm openapi:generate`. It writes the spec, then the
   types. Commit both files.
3. On the frontend, call the route through `createGatewayClient`.

Only the pets routes have been moved to Zod schemas so far. Every route is in
the spec, but a route with no response schema has a response type of
`unknown` until its domain is migrated.

## Environment variables consumed

Reads the API base URL from `VITE_API_BASE_URL` (canonical) or `VITE_API_URL`
(legacy fallback) — prefer `VITE_API_BASE_URL`, the name in `.env.example` and
each app's `vite-env.d.ts`. Consumers typically pass these through
`updateConfig` rather than the library reading them directly. See
[`docs/env-reference.md`](../../docs/env-reference.md) for the full list.

## Testing notes

Vitest — the interceptor pipeline, auth/CSRF injection, timeout/abort, and the
error-class mapping are tested with a mocked `fetch`. This is a widely-consumed
library, so treat its public surface as a contract when changing it. See
[`docs/testing.md`](../../docs/testing.md) or the backend equivalent
for anything not library-specific.

## Ownership

See [`.github/CODEOWNERS`](../../.github/CODEOWNERS) for the current owner of
`/packages/`.

<!-- CONSUMERS:START (auto-generated by scripts/generate-dependency-docs.mjs — do not edit by hand) -->

## Consumers

21 workspace package(s) depend on this library. See [lib.api-consumers.md](../../docs/libraries/lib.api-consumers.md) for the auto-generated list — check it before making a breaking change.
<!-- CONSUMERS:END -->
