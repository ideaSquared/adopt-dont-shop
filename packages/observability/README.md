# @adopt-dont-shop/observability

## Purpose

Shared observability bootstrap for the backend microservices — OpenTelemetry
(OTLP/HTTP), Sentry (Node + profiling), and a structured logger
(`@ideasquared/log`) with optional Loki shipping, plus PII/secret redaction.
The service name is parameterised so every extracted service gets the identical
telemetry stack (same SDK versions, env contract, and redaction rules) with one
call.

This is a service-only shared package (not a `lib.*`) — the canonical backend
observability surface. See the decision tree in
[`CONTRIBUTING.md`](../../CONTRIBUTING.md#where-does-my-code-go).

## Location in the architecture

See [`docs/README.md`](../../docs/README.md#libraries) for where the shared
packages sit. Every service under `services/*` wires this into its thin
`src/instrumentation.ts` (the `--import` target), and reads its Prometheus
registry via `getMetricsRegistry`. The gateway's rate-limit and WS-handshake
counters register here. (`lib.observability` is the separate frontend-side
equivalent.)

## Scripts

```bash
pnpm build        # tsc build
pnpm dev          # tsc --watch
pnpm test         # Vitest (run mode)
pnpm lint         # ESLint
pnpm type-check   # TypeScript type-check
```

## Public API / exports

The canonical list lives in [`src/index.ts`](src/index.ts):

- `initializeOpenTelemetry({ serviceName, serviceVersion? })` — starts the OTel
  Node SDK (OTLP/HTTP + auto-instrumentations; `fs` instrumentation disabled).
  Must be invoked from a `--import` target so it hooks HTTP/pg/ioredis before
  they're imported. Silent no-op when `OTEL_EXPORTER_OTLP_ENDPOINT` is unset;
  no-throw so a misconfigured exporter degrades to "no traces".
- `initializeSentry({ serviceName, logger? })` + `redactSentryEvent` — Sentry
  with profiling, enabled only when `SENTRY_DSN` is set and `NODE_ENV` is
  production/staging; stamps the active trace/span id and the request id
  (`request_id` tag) and redacts secrets in `beforeSend`.
- `captureError(error, requestId?)` — reports an error to Sentry/GlitchTip
  tagged `request_id`, from the request context unless one is passed.
- `createLogger({ serviceName, fields, logLevel?, sink? })` — the shared logger
  (`@ideasquared/log`): fixed literal messages, declared `fields`, no personal
  data. One JSON line per event on stdout; also pushed to Loki when `LOKI_URL`
  is set (`createLokiSink`: `{service, env, level}` labels, 5s batches,
  non-blocking, tolerates Loki being down). `service` is stamped on every event; the
  active OTel `trace_id`/`span_id` and, during a request, its `requestId` go in `meta`. `BASE_LOG_FIELDS` / `BaseLogger` are the field
  set shared packages log with; each service extends it. `memorySink()` is for tests;
  `flushLogs()` pushes buffered Loki events during shutdown.
- `getMetricsRegistry` / `registerMetrics` — the shared Prometheus registry +
  `/metrics` wiring. Every logger also counts its events in
  `log_events_total{level}`, which the `ErrorLogsRising` alert reads.
- `redactSecretFields`, `REDACTED`, `SECRET_KEY_PATTERN`, `maskPiiFields`,
  `maskPiiValue`, `PII_KEY_PATTERN`, `redactUrl`, `registerRequestId` —
  redaction + request-id helpers. Secret-shaped keys (password, token, …)
  are dropped wholesale; PII-shaped keys (email, phone, address, name, …)
  are partially masked instead, so a log line stays useful for debugging.

## Environment variables consumed

All optional — the bootstraps silently no-op when unset:
`OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_SERVICE_NAME` (overrides `serviceName`),
`OTEL_TRACES_SAMPLER` / `OTEL_TRACES_SAMPLER_ARG`, `SENTRY_DSN`,
`SENTRY_RELEASE`, `HOSTNAME`, `NODE_ENV`, `LOG_LEVEL`, `LOKI_URL`. See
[`docs/env-reference.md`](../../docs/env-reference.md) for the full list.

## Testing notes

Vitest. The redaction logic (`redactSentryEvent`, `redactSecretFields`,
`maskPiiFields`) is exported separately so it's unit-tested in isolation; the
bootstraps are tested for their no-op / no-throw contracts. See
[`docs/testing.md`](../../docs/testing.md#backend-specifics) for shared
conventions.

## Ownership

See [`.github/CODEOWNERS`](../../.github/CODEOWNERS) for the current owner of
`/packages/`.
