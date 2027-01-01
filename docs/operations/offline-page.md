# Offline page

A Cloudflare Worker (`deploy/offline-page/`) that shows "We'll be back in a few minutes" when the server
does not answer: a power cycle, a crash, or a tunnel that is down. It is automatic, and stops as soon as the
server answers again.

[Maintenance mode](../runbooks/maintenance-mode.md) is different: it is a switch on the server that blocks
the API while the server is running, so it cannot help when the server is off.

## What it does

- **Page loads** get the page, with status `503` and `Retry-After`, when the server is unreachable (502, 504,
  520–524, 530) or silent for 10 seconds. The page reloads itself every 30 seconds.
- **API calls, images, scripts and form posts** always pass through unchanged.
- **The server's own errors** (404, 500, and the 503 of maintenance mode) pass through unchanged.

| Environment  | Hostnames                                    | State |
| ------------ | -------------------------------------------- | ----- |
| `staging`    | `staging`, `staging-admin`, `staging-rescue` | Live  |
| `production` | `adoptdontshop.app`, `www.adoptdontshop.app` | Live  |

Staging visitors still sign in through Cloudflare Access first.

**Returning visitors may not see it.** The client and rescue apps install a service worker, which opens the app
from the browser's own cache when the server is off. Those visitors get the app without its data instead. The
page is for everyone else: first visits, the admin app, and the landing page.

## Deploy

By hand, from the repo root. No deploy workflow runs it. The first run opens a Cloudflare login.

```bash
pnpm dlx wrangler@4.166.0 deploy --config deploy/offline-page/wrangler.jsonc --env staging
```

The ideaSquared Cloudflare account is on Workers Paid: 10 million requests a month across all its Workers, then
$0.30 per million, with no daily limit. On Workers Free, going over 100,000 requests a day would show visitors
Cloudflare's error 1027 unless each route is set to fail open.

## Test on staging

1. In a private window, which has no service worker yet, sign in to `https://staging-admin.adoptdontshop.app`.
   Nothing should have changed.
2. In an SSH window on the server, stop the edge: `docker stop ads_gateway`. This also takes
   `adoptdontshop.app` offline.
3. Reload the page. The offline page shows.
4. `docker start ads_gateway`. Within about 30 seconds the page turns back into the site.

## The live site

`adoptdontshop.app` and `www` have gone through Cloudflare since 2026-12-29, which the page needs:

- **SSL/TLS mode:** **Full (strict)**, for the whole zone. "Flexible" causes a redirect loop.
- **DNS:** the `adoptdontshop.app` and `www` records are **Proxied**. If Cloudflare causes trouble, set both to
  **DNS only**: visits then go straight to the server, without the offline page.
- **Visitor addresses:** nginx sees Cloudflare's address, so
  `deploy/gateway/snippets/cloudflare-visitor-address.conf` restores the visitor's from `CF-Connecting-IP`. It
  trusts only [Cloudflare's published ranges](https://www.cloudflare.com/ips/). Update it if they change.

To deploy a change to the page, use the command above with `--env production`. After a change to the DNS or SSL
settings, check that the site loads and that the certificate can still renew. On the server:

```bash
cd /opt/ads/gateway
docker compose -f docker-compose.gateway.yml exec certbot certbot renew --dry-run --no-random-sleep-on-renew
```

## Turn off

```bash
pnpm dlx wrangler@4.166.0 delete --config deploy/offline-page/wrangler.jsonc --env staging
```

Visits then go straight to the server again.
