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

| Environment  | Hostnames                                    | State                                              |
| ------------ | -------------------------------------------- | -------------------------------------------------- |
| `staging`    | `staging`, `staging-admin`, `staging-rescue` | Works once deployed                                |
| `production` | `adoptdontshop.app`, `www.adoptdontshop.app` | Needs the DNS change below before it does anything |

Staging visitors still sign in through Cloudflare Access first.

**Returning visitors may not see it.** The client and rescue apps install a service worker, which opens the app
from the browser's own cache when the server is off. The admin app has none, but the server sends its pages
without a `Cache-Control` header, so a browser that loaded one recently may reuse it. Those visitors get the app
without its data instead. The page is mainly for first visits.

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
3. Open the same address with `?offline-test=1` on the end, so that the browser cannot reuse its copy. The
   offline page shows.
4. `docker start ads_gateway`. Within about 30 seconds the page turns back into the site.

## Turn on for adoptdontshop.app

Its DNS records point straight at the server, so Cloudflare does not see the visits yet. Turning the proxy on
is a live change. Do it at a quiet time, in this order:

1. Cloudflare → SSL/TLS: check the mode is **Full (strict)**. "Flexible" causes a redirect loop.
2. Deploy with `--env production`.
3. Cloudflare → DNS: set the `adoptdontshop.app` and `www` records to **Proxied**.
4. Check that the site loads, and that the certificate can still renew. On the server:

   ```bash
   cd /opt/ads/gateway
   docker compose -f docker-compose.gateway.yml exec certbot certbot renew --dry-run
   ```

If anything is wrong, set both records back to **DNS only**.

**Before launch:** once proxied, nginx sees Cloudflare's address instead of the visitor's. The landing page does
not mind, but the production app's rate limits do. Restore the visitor's address from `CF-Connecting-IP`, trusting
only [Cloudflare's published ranges](https://www.cloudflare.com/ips/), before the app replaces the landing page.

## Turn off

```bash
pnpm dlx wrangler@4.166.0 delete --config deploy/offline-page/wrangler.jsonc --env staging
```

Visits then go straight to the server again.
