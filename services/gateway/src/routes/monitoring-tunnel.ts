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
// project. The body is never parsed past that header line and never logged.
//
// Public and CSRF-exempt: error reports are sent before sign-in and by the
// SDK's own fetch, which carries no CSRF header. Accepting a report changes no
// user's state, so a forged one can do nothing an anonymous caller cannot.

import { Counter, getMetricsRegistry } from '@adopt-dont-shop/observability';
import type { FastifyInstance } from 'fastify';

import type { ServiceLogger } from '../logger.js';

export const MONITORING_TUNNEL_PATH = '/api/v1/monitoring/errors';

// Browser envelopes are small (an error event with breadcrumbs is a few KB).
// 1 MB leaves room for a large stack trace without accepting replays or
// attachments wholesale.
const MAX_ENVELOPE_BYTES = 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 5000;
// Per source IP. A page that throws in a loop is capped here; the SDK backs
// off on 429 by itself.
const TUNNEL_RATE_LIMIT = { max: 60, timeWindow: '1 minute' } as const;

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

        let upstream: Response;
        try {
          upstream = await fetchImpl(upstreamUrl, {
            method: 'POST',
            headers: { 'content-type': 'application/x-sentry-envelope' },
            body: new Uint8Array(body),
            signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
          });
        } catch (err) {
          countReport('upstream_error');
          logger.warn('error tracker unreachable', { route: MONITORING_TUNNEL_PATH }, err);
          return reply.code(502).send({ error: 'error tracker unreachable' });
        }

        countReport(upstream.ok ? 'forwarded' : 'upstream_error');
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
