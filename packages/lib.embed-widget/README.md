# @adopt-dont-shop/lib.embed-widget

Framework-free embeddable pet listing web component

## Purpose

The script a rescue pastes into its own website. It registers a Shadow DOM custom element,
`<ads-pets>`, that reads the rescue's public widget feed and renders a keyboard-accessible grid of
cards, each a real link to `/pets/:id` on the platform. It has no runtime dependencies and ships no
React: one self-contained file, about 3.3 KB gzipped. It is a build-output package, not a library
the apps import. The client app copies its output into its own `dist/`.

The snippet:

```html
<script src="https://<client host>/embed/v1/widget.js" async></script>
<ads-pets data-rescue="<rescue id>"></ads-pets>
```

Behaviour:

- Feed: `GET {origin}/api/v1/public/rescues/:rescueId/widget-pets`
  (`services/gateway/src/routes/widget-feed.ts`). `origin` is where the script was loaded from;
  `data-api="https://…"` overrides it for staging or local testing.
- Nothing is rendered when the feed answers 404 (unknown rescue, or embedding off) or when
  `data-rescue` is missing. Loading and empty states are a polite `role="status"`; an error is a
  `role="alert"`.
- Feed text is untrusted: DOM is built with `textContent` and attributes, never `innerHTML`. Only
  http(s) URLs are used for links and images; a pet with no safe link is dropped.
- Theme (`primary`, `background`, `text`) becomes CSS variables inside the shadow root. Only
  `#rgb`/`#rrggbb` is accepted. Text that is under 4.5:1 on its background falls back to the
  defaults; a primary colour that is too faint is kept for decoration only, never for text or the
  focus ring.
- The built file is ASCII only (non-ASCII characters are escaped at build), because a host page decodes a classic script in its own encoding. The widget root resets inherited properties (`all: initial`) and uses px/em, so host font size and text styles do not leak in.
- One feed request per page load, even when the element is parsed from HTML.
- No cookies (`credentials: 'omit'`), no storage, no third-party calls. Styles do not leak in or out.

## Location in the architecture

Built by Vite (library mode, IIFE) to `dist/embed/v1/widget.js`.
`apps/client/vite.config.ts` copies `dist/embed/` into the client build, which serves it at
`/embed/v1/widget.js`. See [`docs/README.md`](../../docs/README.md#libraries).

Caching: the URL is not hashed, so both nginx configs serve `/embed/` with `max-age=300, must-revalidate` instead of the one-year `immutable` rule for app assets, and the client service worker does not precache it.

Versioning: `v1` is the contract with pages that already embed it. A breaking change to the element
or its attributes is built as `embed/v2` alongside `v1`; the copy step publishes every version
present, so old pages keep working.

## Scripts

```bash
pnpm build        # type-check, then vite build to dist/embed/v1/widget.js
pnpm test         # Vitest (jsdom, MSW for the feed)
pnpm lint         # ESLint
pnpm type-check   # TypeScript type-check
```

The size budget (5,000 B gzip) is checked by `pnpm check:bundle-size` after `pnpm build:apps`.

## Public API / exports

There is no importable API; `src/index.ts` registers the element when the script loads.

- Element: `<ads-pets>`, attributes `data-rescue` (required) and `data-api` (optional).
- CSS variables set on the shadow root: `--ads-primary`, `--ads-bg`, `--ads-text`, `--ads-accent`,
  `--ads-ring`.

## Environment variables consumed

None. The API origin comes from the script's own `src`.

## Testing notes

Tests mount the element in jsdom and answer the feed with MSW. They cover rendering and links,
hostile feed content, theme variables and the contrast fallback, the loading / empty / error /
disabled states, and that nothing is stored.

## Ownership

See [`.github/CODEOWNERS`](../../.github/CODEOWNERS) for the current owner of
`/packages/`.
