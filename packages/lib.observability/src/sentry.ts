import * as Sentry from '@sentry/react';

/**
 * Strip identifiable fields from `event.user` before Sentry sends an
 * event upstream. Exported for testing — callers should not need to
 * invoke this directly.
 *
 * We deliberately keep `event.user.id` if present (UUIDs are opaque)
 * and drop email / username / ip_address so a future stray
 * Sentry.setUser({ email }) call cannot leak PII to the SaaS.
 */
export const redactSentryUser = <T extends { user?: Record<string, unknown> | null }>(
  event: T
): T => {
  if (event.user) {
    delete event.user.email;
    delete event.user.username;
    delete event.user.ip_address;
  }
  return event;
};

const REDACTED = '[REDACTED]';
// Same patterns as the backend scrubber (packages/observability/src/redact.ts);
// that module is Node-only so the frontend keeps its own small copy.
const SECRET_KEY_PATTERN =
  /password|token|secret|otp|authorization|cookie|api[_-]?key|client[_-]?location/i;
const PII_KEY_PATTERN =
  /email|phone|mobile|address|postcode|postalcode|name|date[_-]?of[_-]?birth/i;

const maskPiiValue = (value: unknown): unknown => {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value !== 'string') {
    return REDACTED;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return value;
  }
  const at = trimmed.lastIndexOf('@');
  return at > 0
    ? `${trimmed.slice(0, 1)}***@${trimmed.slice(at + 1)}`
    : `${trimmed.slice(0, 1)}***`;
};

const scrubValue = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(scrubValue);
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => {
      if (SECRET_KEY_PATTERN.test(k)) {
        return [k, REDACTED];
      }
      return PII_KEY_PATTERN.test(k) ? [k, maskPiiValue(v)] : [k, scrubValue(v)];
    })
  );
};

const scrubRecord = (record: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(scrubValue(record) as Record<string, unknown>));

/**
 * Redact secret-shaped keys and mask PII-shaped keys in `event.extra` and
 * breadcrumb data, so context attached via captureException(error, context)
 * or breadcrumbs cannot ship personal data to the SaaS. Exported for testing.
 */
export const redactSentryContext = <
  T extends {
    extra?: Record<string, unknown>;
    breadcrumbs?: Array<{ data?: Record<string, unknown> }>;
  },
>(
  event: T
): T => {
  if (event.extra) {
    event.extra = scrubRecord(event.extra);
  }
  if (Array.isArray(event.breadcrumbs)) {
    event.breadcrumbs = event.breadcrumbs.map(crumb =>
      crumb.data ? { ...crumb, data: scrubRecord(crumb.data) } : crumb
    );
  }
  return event;
};

// A referee answers a reference request at /reference-response/<token>, through
// /api/v1/reference-responses/<token>. The token is the whole credential, so it must not be sent.
const REFERENCE_TOKEN_PATTERN = /(\/reference-responses?\/)[^/?#\s"'<>]+/gi;
const LINK_BEARING_FIELDS: ReadonlySet<string> = new Set([
  'message',
  'transaction',
  'request',
  'breadcrumbs',
  'exception',
  'extra',
]);

const dropLinkTokens = (value: unknown): unknown => {
  if (typeof value === 'string') {
    return value.replace(REFERENCE_TOKEN_PATTERN, '$1:token');
  }
  if (Array.isArray(value)) {
    return value.map(dropLinkTokens);
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, dropLinkTokens(v)]));
};

const redactPrivateLinks = <T extends object>(event: T): T => ({
  ...event,
  ...Object.fromEntries(
    Object.entries(event)
      .filter(([field]) => LINK_BEARING_FIELDS.has(field))
      .map(([field, value]) => [field, dropLinkTokens(value)])
  ),
});

// The gateway returns its request id in this header; the same value is `requestId` on that
// request's backend log lines and the `request_id` tag on backend error reports.
const REQUEST_ID_HEADER = 'x-request-id';
const REQUEST_ID_TAG = 'request_id';

// lib.api puts the response's request id on the errors it throws (`error.requestId`). Read it by
// shape so this package does not depend on lib.api.
const requestIdOf = (error: unknown): string | undefined => {
  if (typeof error !== 'object' || error === null || !('requestId' in error)) {
    return undefined;
  }
  return typeof error.requestId === 'string' && error.requestId.length > 0
    ? error.requestId
    : undefined;
};

/**
 * Tag an event whose error came from a failed API call with that call's request id
 * (`request_id`), so the error leads to the backend logs. Exported for testing.
 */
export const tagRequestId = <T extends { tags?: { [key: string]: unknown } }>(
  event: T,
  hint: { originalException?: unknown } | undefined
): T => {
  const requestId = requestIdOf(hint?.originalException);
  if (!requestId) {
    return event;
  }
  event.tags = { ...event.tags, [REQUEST_ID_TAG]: requestId };
  return event;
};

// Sentry's fetch breadcrumb hint carries the Response as `response`.
const responseRequestId = (response: unknown): string | undefined =>
  response instanceof Response ? (response.headers.get(REQUEST_ID_HEADER) ?? undefined) : undefined;

/**
 * Record the request id on fetch breadcrumbs, so an error thrown after a failed API call still
 * shows which request it followed. Exported for testing.
 */
export const addRequestIdToBreadcrumb = <
  T extends { category?: string; data?: { [key: string]: unknown } },
>(
  breadcrumb: T,
  hint?: { [key: string]: unknown }
): T => {
  if (breadcrumb.category !== 'fetch') {
    return breadcrumb;
  }
  const requestId = responseRequestId(hint?.response);
  return requestId
    ? { ...breadcrumb, data: { ...breadcrumb.data, [REQUEST_ID_TAG]: requestId } }
    : breadcrumb;
};

// The gateway route that forwards envelopes to the private GlitchTip
// (services/gateway/src/routes/monitoring-tunnel.ts).
const SENTRY_TUNNEL_PATH = '/api/v1/monitoring/errors';

/**
 * The URL the SDK sends error reports to: the gateway's tunnel route on the
 * API host. The error tracker itself is private, so browsers never reach it
 * directly. An empty base URL gives a same-origin path.
 */
export const sentryTunnelUrl = (apiBaseUrl: string | undefined): string => {
  const base = apiBaseUrl ?? '';
  // Linear scan, not a /\/+$/ regex: that backtracks polynomially on long runs of '/'.
  let end = base.length;
  while (end > 0 && base[end - 1] === '/') {
    end -= 1;
  }
  return `${base.slice(0, end)}${SENTRY_TUNNEL_PATH}`;
};

export type SentryInitOptions = {
  /** Sentry DSN — typically read from VITE_SENTRY_DSN by the caller. */
  dsn: string | undefined;
  /** Logical app name to tag every event with (admin / client / rescue). */
  appName: 'admin' | 'client' | 'rescue';
  /** Vite mode (e.g. development / production / staging). */
  environment: string;
  /**
   * Where the SDK posts envelopes instead of the DSN host — normally
   * `sentryTunnelUrl(import.meta.env.VITE_API_BASE_URL)`. Optional.
   */
  tunnel?: string;
  /** Build/release identifier. Optional. */
  release?: string;
  /** Sample rate for performance traces. Defaults to 0.1. */
  tracesSampleRate?: number;
  /**
   * Sample rate for replay sessions. Defaults to 0 (off). Session-replay
   * content can carry PII, so callers must only raise this after
   * analytics consent has been recorded — Sentry itself runs
   * unconditionally per the class-level note below.
   */
  replaysSessionSampleRate?: number;
  /** Replay sample rate when an error occurs. Defaults to 0. */
  replaysOnErrorSampleRate?: number;
};

// Sentry 11 collects user info, cookies, headers, query strings, request/response bodies and
// database query data unless told otherwise. All of it is off: headers and query strings carry
// the caller's coordinates (`x-client-location`, `lat`/`lng`), and spans bypass `beforeSend`.
const DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
} satisfies NonNullable<Parameters<typeof Sentry.init>[0]>['dataCollection'];

/**
 * Initialise Sentry for a frontend app. Safe to call when DSN is empty —
 * it just logs a warning and skips, so dev/local builds without a DSN
 * don't crash.
 *
 * Sentry is strictly necessary for service reliability and is NOT gated
 * on analytics consent. Do not consult `hasAnalyticsConsent()` before
 * calling this — see docs/legal/cookies.md §5 and consent.ts for the
 * scope rules. Replay sample rates default to 0 here so identifiable
 * session content stays off until callers explicitly opt in.
 */
export const initSentry = (options: SentryInitOptions): void => {
  const {
    dsn,
    appName,
    environment,
    release,
    tunnel,
    tracesSampleRate = 0.1,
    replaysSessionSampleRate = 0,
    replaysOnErrorSampleRate = 0,
  } = options;

  if (!dsn) {
    if (environment !== 'test') {
      // Don't be noisy in tests, but flag it once so devs notice in dev/prod.
      // eslint-disable-next-line no-console
      console.warn(
        `[observability] VITE_SENTRY_DSN is not set for app.${appName} — error tracking is disabled.`
      );
    }
    return;
  }

  Sentry.init({
    dsn,
    tunnel,
    dataCollection: DATA_COLLECTION,
    environment,
    release,
    tracesSampleRate,
    replaysSessionSampleRate,
    replaysOnErrorSampleRate,
    initialScope: {
      tags: { app: appName },
    },
    // Defensive PII scrub: no Sentry.setUser({ email }) call exists in
    // the codebase today, but lock the invariant so a future change
    // can't accidentally ship identifiable user fields to the SaaS.
    beforeSend: (event, hint) =>
      tagRequestId(redactPrivateLinks(redactSentryContext(redactSentryUser(event))), hint),
    beforeBreadcrumb: addRequestIdToBreadcrumb,
  });
};

/**
 * Send an error to Sentry. Safe to call before init — Sentry no-ops
 * if it isn't configured.
 */
export const captureException = (error: unknown, context?: Record<string, unknown>): void => {
  Sentry.captureException(error, context ? { extra: context } : undefined);
};

export const captureMessage = (
  message: string,
  level: 'info' | 'warning' | 'error' = 'info'
): void => {
  Sentry.captureMessage(message, level);
};
