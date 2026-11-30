// POST /api/v1/monitoring/errors — the Sentry tunnel for the three SPAs.
//
// The frontends report errors with the Sentry SDK, but the error tracker
// (self-hosted GlitchTip) is private: it is only on the Docker network. The
// SDK's `tunnel` option makes the browser POST each envelope here instead,
// and this route forwards it to GlitchTip. The browser only ever talks to the
// API host its CSP already allows, and GlitchTip stays private.
//
// Only envelopes for the configured project are forwarded: the envelope
// header's DSN must carry the same public key and project id as
// SENTRY_TUNNEL_DSN, so the route cannot be used to reach any other host or
// project. Only the item types the SPAs' SDK config produces are forwarded:
// the route reads each item's header line to check its type, never parses the
// payloads, and never logs the body.
//
// Public and CSRF-exempt: error reports are sent before sign-in and by the
// SDK's own fetch, which carries no CSRF header. Accepting a report changes no
// user's state, so a forged one can do nothing an anonymous caller cannot.

import { Counter, getMetricsRegistry } from '@adopt-dont-shop/observability';
import type { FastifyInstance } from 'fastify';

import type { ServiceLogger } from '../logger.js';

export const MONITORING_TUNNEL_PATH = '/api/v1/monitoring/errors';

// Browser envelopes are small: an error event with the default 100 breadcrumbs
// is tens of KB at most. Replays and attachments are not sent (see below).
export const MAX_ENVELOPE_BYTES = 200 * 1024;
const UPSTREAM_TIMEOUT_MS = 5000;
// Per source IP. A page load sends a few envelopes (a session, its errors, a
// client report), and the SDK sends a session update on each in-app
// navigation, so 30 leaves room for a busy tab or a shared address while a
// page that throws in a loop is still capped. The SDK backs off on 429.
const TUNNEL_RATE_LIMIT = { max: 30, timeWindow: '1 minute' } as const;

// The item types the SPAs send (packages/lib.observability/src/sentry.ts):
// error events, sampled transactions (tracesSampleRate), release-health
// sessions and the SDK's client reports. Replays, attachments, profiles,
// feedback and logs are not enabled there, so they are refused.
export const ALLOWED_ITEM_TYPES: ReadonlySet<string> = new Set([
  'event',
  'transaction',
  'session',
  'sessions',
  'client_report',
]);

// The response headers the SDK reads to back off when GlitchTip rate-limits it.
const PASSTHROUGH_HEADERS = ['retry-after', 'x-sentry-rate-limits'] as const;

// Browser error reports by what became of them. Only these three values are
// ever used as a label: nothing from the envelope reaches a metric.
const REPORT_OUTCOMES = ['forwarded', 'rejected', 'upstream_error'] as const;
type ReportOutcome = (typeof REPORT_OUTCOMES)[number];

// Registry-change-aware singleton, as getOrCreateRateLimitCounter in server.ts,
// so repeated registrations in tests do not throw "already registered". Every
// outcome is exported at zero so the FrontendErrorsRising alert has a baseline
// before the first report.
let reportCounterEntry: { registryRef: object; counter: Counter<'outcome'> } | null = null;

const getReportCounter = (): Counter<'outcome'> => {
  const registry = getMetricsRegistry();
  if (reportCounterEntry && reportCounterEntry.registryRef === registry) {
    return reportCounterEntry.counter;
  }
  const counter = new Counter<'outcome'>({
    name: 'gateway_frontend_error_reports_total',
    help: 'Browser error reports received by the Sentry tunnel, by outcome (forwarded / rejected / upstream_error).',
    labelNames: ['outcome'],
    registers: [registry],
  });
  REPORT_OUTCOMES.forEach(outcome => counter.inc({ outcome }, 0));
  reportCounterEntry = { registryRef: registry, counter };
  return counter;
};

export type SentryDsn = {
  publicKey: string;
  projectId: string;
  // GlitchTip's envelope endpoint for this project, without the key.
  envelopeUrl: string;
};

// Parse a Sentry DSN (`<protocol>://<publicKey>@<host>[/<path>]/<projectId>`).
// Returns undefined for anything that is not one.
export const parseSentryDsn = (dsn: string): SentryDsn | undefined => {
  let url: URL;
  try {
    url = new URL(dsn);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return undefined;
  }
  const segments = url.pathname.split('/').filter(Boolean);
  const projectId = segments.pop();
  if (!url.username || !projectId || !/^\d+$/.test(projectId)) {
    return undefined;
  }
  const prefix = segments.length > 0 ? `/${segments.join('/')}` : '';
  return {
    publicKey: decodeURIComponent(url.username),
    projectId,
    envelopeUrl: `${url.protocol}//${url.host}${prefix}/api/${projectId}/envelope/`,
  };
};

// True when the envelope's header line names the configured project. The
// SDK puts the DSN in the envelope header whenever `tunnel` is set.
export const envelopeMatchesDsn = (envelope: string, expected: SentryDsn): boolean => {
  const newline = envelope.indexOf('\n');
  const headerLine = newline === -1 ? envelope : envelope.slice(0, newline);
  let header: unknown;
  try {
    header = JSON.parse(headerLine);
  } catch {
    return false;
  }
  if (typeof header !== 'object' || header === null || !('dsn' in header)) {
    return false;
  }
  if (typeof header.dsn !== 'string') {
    return false;
  }
  const dsn = parseSentryDsn(header.dsn);
  return dsn?.publicKey === expected.publicKey && dsn.projectId === expected.projectId;
};

const NEWLINE = 0x0a;

const lineEndFrom = (buf: Buffer, from: number): number => {
  const end = buf.indexOf(NEWLINE, from);
  return end === -1 ? buf.length : end;
};

const parseItemHeader = (line: string): { type: string; length?: number } | undefined => {
  let header: unknown;
  try {
    header = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (typeof header !== 'object' || header === null || !('type' in header)) {
    return undefined;
  }
  if (typeof header.type !== 'string') {
    return undefined;
  }
  if (!('length' in header) || header.length === undefined) {
    return { type: header.type };
  }
  const { length } = header;
  return typeof length === 'number' && Number.isInteger(length) && length >= 0
    ? { type: header.type, length }
    : undefined;
};

// The item types in a Sentry envelope, read from the item header lines only.
// An envelope is the envelope header line, then per item a header line and a
// payload that is either `length` bytes (when the item header gives it) or the
// rest of the line. Returns undefined for anything malformed.
export const envelopeItemTypes = (envelope: Buffer): string[] | undefined => {
  const types: string[] = [];
  let offset = lineEndFrom(envelope, 0) + 1;
  // A loop, not recursion: one envelope can hold thousands of tiny items.
  while (offset < envelope.length) {
    const headerEnd = lineEndFrom(envelope, offset);
    const headerLine = envelope.toString('utf8', offset, headerEnd);
    if (headerLine.trim() === '' && headerEnd >= envelope.length - 1) {
      // A trailing newline after the last item.
      return types;
    }
    const header = parseItemHeader(headerLine);
    if (!header) {
      return undefined;
    }
    types.push(header.type);
    const payloadStart = headerEnd + 1;
    const payloadEnd =
      header.length === undefined
        ? lineEndFrom(envelope, payloadStart)
        : payloadStart + header.length;
    if (payloadEnd > envelope.length) {
      return undefined;
    }
    offset = payloadEnd + 1;
  }
  return types;
};

// True when every item in the envelope is a type the SPAs send.
export const envelopeHasOnlyAllowedItems = (envelope: Buffer): boolean =>
  envelopeItemTypes(envelope)?.every(type => ALLOWED_ITEM_TYPES.has(type)) ?? false;

export type MonitoringTunnelConfig = {
  dsn: SentryDsn;
  logger: ServiceLogger;
  // Injected for tests; defaults to the global fetch.
  fetchImpl?: typeof fetch;
};

export const registerMonitoringTunnelRoutes = async (
  app: FastifyInstance,
  config: MonitoringTunnelConfig
): Promise<void> => {
  const { dsn, logger } = config;
  const fetchImpl = config.fetchImpl ?? fetch;
  const reportCounter = getReportCounter();
  const countReport = (outcome: ReportOutcome): void => reportCounter.inc({ outcome });
  const upstreamUrl = `${dsn.envelopeUrl}?sentry_key=${encodeURIComponent(dsn.publicKey)}`;

  // Encapsulated so the raw-body parser applies to this route only. The SDK
  // sends text/plain, or no content type at all for binary envelopes.
  await app.register(async scoped => {
    scoped.removeAllContentTypeParsers();
    scoped.addContentTypeParser(
      '*',
      { parseAs: 'buffer', bodyLimit: MAX_ENVELOPE_BYTES },
      (_req, body, done) => done(null, body)
    );

    scoped.post(
      MONITORING_TUNNEL_PATH,
      {
        config: { public: true, csrfExempt: true, rateLimit: TUNNEL_RATE_LIMIT },
        bodyLimit: MAX_ENVELOPE_BYTES,
        schema: {
          tags: ['monitoring'],
          summary: 'Forward a frontend Sentry envelope to the error tracker',
        },
      },
      async (req, reply) => {
        const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (!envelopeMatchesDsn(body.toString('utf8'), dsn)) {
          countReport('rejected');
          return reply.code(400).send({ error: 'unknown project' });
        }
        if (!envelopeHasOnlyAllowedItems(body)) {
          countReport('rejected');
          return reply.code(400).send({ error: 'unsupported envelope item' });
        }
        // Sessions, transactions and client reports are forwarded too, but only an
        // envelope with an error event counts as an error report.
        const carriesError = envelopeItemTypes(body)?.includes('event') ?? false;

        let upstream: Response;
        try {
          upstream = await fetchImpl(upstreamUrl, {
            method: 'POST',
            headers: { 'content-type': 'application/x-sentry-envelope' },
            body: new Uint8Array(body),
            signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
          });
        } catch (err) {
          if (carriesError) countReport('upstream_error');
          logger.warn('error tracker unreachable', { route: MONITORING_TUNNEL_PATH }, err);
          return reply.code(502).send({ error: 'error tracker unreachable' });
        }

        if (carriesError) countReport(upstream.ok ? 'forwarded' : 'upstream_error');
        if (!upstream.ok) {
          // GlitchTip's body can echo the envelope: log the status only.
          logger.warn('error tracker rejected envelope', {
            route: MONITORING_TUNNEL_PATH,
            status: upstream.status,
          });
        }
        PASSTHROUGH_HEADERS.forEach(name => {
          const value = upstream.headers.get(name);
          if (value) {
            reply.header(name, value);
          }
        });
        return reply.code(upstream.status).send();
      }
    );
  });
};
