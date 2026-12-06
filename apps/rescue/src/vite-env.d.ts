/// <reference types="vite/client" />

interface ImportMetaEnv {
  // Set to 'true' by docker-compose.e2e.yml: hides the dev login panel (shouldShowDevPanel).
  readonly VITE_E2E?: string;
  readonly VITE_API_BASE_URL: string;
  readonly VITE_WS_BASE_URL: string;
  // ADS-406: Sentry DSN — when unset Sentry init is a no-op.
  readonly VITE_SENTRY_DSN?: string;
  // Optional release identifier surfaced to Sentry for sourcemap matching.
  // ADS-493: Statsig client key.
  readonly VITE_STATSIG_CLIENT_KEY?: string;
  // Where rescues write to about their plan. Unset: the Plan page names no address.
  readonly VITE_SUPPORT_EMAIL?: string;
  // ADS-950: set by the PR preview workflow so BrowserRouter uses the correct
  // sub-path base when deployed under pr-previews/<PR>/rescue/.
  readonly VITE_ROUTER_BASENAME?: string;
  // more env variables...
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
