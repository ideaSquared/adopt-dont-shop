---
name: staging-web-dev
description: >
  Running the React apps locally against the staging backend, and the delivery order that
  makes it work: backend change first, frontend second. Apply when planning a feature that
  touches both backend and frontend, when starting frontend work, or when asked how to run
  the apps without the local Docker stack.
---

# Frontend against staging

`pnpm dev:web:staging` runs the Vite dev servers on your machine and proxies every backend
call to staging. No Docker, no local gateway, services or database.

```bash
pnpm dev:web:staging            # all three apps
pnpm dev:web:staging client     # one app (client, admin, rescue)
```

It needs `cloudflared` installed and membership of the `AdoptDontShop` GitHub team. The first
run opens a GitHub login in the browser; the Access session lasts 24 hours, then rerun it.

## Delivery order: backend first, then frontend

A feature that needs both sides ships as two PRs, in this order:

1. **Backend PR.** Proto, handler, gateway route, tests (`backend-endpoint` skill). Merge it
   and let it deploy to staging.
2. **Frontend PR.** Built and checked with `pnpm dev:web:staging` against the deployed
   backend.

Do not put the backend and the frontend of one feature in the same PR. The backend PR must be
safe to deploy on its own: additive routes and fields, nothing the current frontend relies on
removed or renamed.

## Limits

- Staging data is shared. What your local code creates, edits or deletes, everyone on staging
  sees. Do not run destructive flows against data you did not create.
- Staging has no seeded personas (`pnpm db:seed` refuses to run there), so the dev-tools
  quick-login does not work. Use an account that exists on staging.
- Frontend work that depends on a backend change not yet on staging cannot use this mode.
  Use the local stack (`pnpm docker:dev`) for that, or finish the backend PR first.

## How it works

`scripts/dev-web-staging.mjs` gets a Cloudflare Access token per app hostname and starts each
app with `DEV_PROXY_TARGET` set. `getDevProxy` in `vite.shared.config.ts` then forwards
`/api`, `/socket.io`, `/uploads` and `/uploads-signed` to staging, rewrites `Origin` to the
staging origin, sends the token, and drops `Secure` from cookies so the browser keeps the
session on `http://localhost`. The browser only ever talks to `localhost`, so staging's
`CORS_ORIGIN` needs no local entry. Never add one.
