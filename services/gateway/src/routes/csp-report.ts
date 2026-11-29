// POST /api/v1/monitoring/csp-report — collects Content-Security-Policy
// violation reports from the three SPAs and the API host.
//
// Browsers POST a report here whenever the policy blocks something (the
// policies in deploy/gateway, nginx/ and Dockerfile.app name this path in
// `report-uri`). Each report becomes one count on gateway_csp_violations_total
// and one log line, so a deploy that breaks the policy, or an injection attempt
// the policy blocked, shows up on a dashboard and in an alert.
//
// Both formats browsers send are accepted: the legacy `report-uri` body
// (`application/csp-report`, `{"csp-report": {...}}`) and the Reporting API
// (`application/reports+json`, an array of `{type, body}`).
//
// A report carries the document URL, the blocked URL and a script sample, any
// of which can hold a token or personal data. Only two reduced values leave
// this file: the violated directive (mapped onto a fixed allow-list) and the
// blocked resource's class or host. Nothing else is read, stored or logged.
//
// Public and CSRF-exempt: the browser sends reports itself, before sign-in,
// with no CSRF header. A report changes no user's state, so a forged one can do
// nothing an anonymous caller cannot beyond inflating a counter, which the
// per-IP rate limit and the size cap bound.

import { getMetricsRegistry } from '@adopt-dont-shop/observability';
import type { FastifyInstance } from 'fastify';
import { Counter } from 'prom-client';
import { z } from 'zod';

import type { ServiceLogger } from '../logger.js';

export const CSP_REPORT_PATH = '/api/v1/monitoring/csp-report';

// A real report is well under 2 KB (the original-policy is the bulk of it). A
// Reporting API batch of a few reports still fits.
const MAX_REPORT_BYTES = 8 * 1024;
// Per source IP. A page that violates in a loop is capped here; browsers do
// not retry a 429.
const CSP_REPORT_RATE_LIMIT = { max: 30, timeWindow: '1 minute' } as const;
const MAX_REPORTS_PER_BATCH = 20;
const MAX_HOST_LENGTH = 253;

const REPORT_CONTENT_TYPES = ['application/csp-report', 'application/reports+json'];

// Fixed label set for the `directive` label. Anything else is `other`.
const KNOWN_DIRECTIVES: ReadonlySet<string> = new Set([
  'default-src',
  'script-src',
  'script-src-elem',
  'script-src-attr',
  'style-src',
  'style-src-elem',
  'style-src-attr',
  'img-src',
  'font-src',
  'connect-src',
  'media-src',
  'object-src',
  'frame-src',
  'child-src',
  'worker-src',
  'manifest-src',
  'prefetch-src',
  'frame-ancestors',
  'base-uri',
  'form-action',
  'navigate-to',
  'require-trusted-types-for',
  'trusted-types',
]);

// Blocked-resource values browsers use for "not a URL"; safe to log as is.
const BLOCKED_KEYWORDS: ReadonlySet<string> = new Set([
  'inline',
  'eval',
  'wasm-eval',
  'data',
  'blob',
  'filesystem',
  'about',
  'self',
]);

const LEGACY_SCHEMES: ReadonlySet<string> = new Set(['data', 'blob', 'filesystem', 'about']);

// Fields are optional strings: browsers differ in which they send, and any
// other field (document-uri, script-sample, ...) is dropped by the parse.
const legacyReportSchema = z.object({
  'csp-report': z.object({
    'effective-directive': z.string().optional(),
    'violated-directive': z.string().optional(),
    'blocked-uri': z.string().optional(),
  }),
});

const reportingApiSchema = z
  .array(
    z.object({
      type: z.string(),
      body: z
        .object({
          effectiveDirective: z.string().optional(),
          blockedURL: z.string().optional(),
        })
        .optional(),
    })
  )
  .max(MAX_REPORTS_PER_BATCH);

const reportBodySchema = z.union([legacyReportSchema, reportingApiSchema]);

export type CspViolation = { directive: string; blocked: string };

export const normaliseDirective = (raw: string | undefined): string => {
  const name = raw?.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  return KNOWN_DIRECTIVES.has(name) ? name : 'other';
};

// Reduce a blocked-uri / blockedURL to a keyword, a scheme class or a bare host.
export const classifyBlockedResource = (raw: string | undefined): string => {
  const value = raw?.trim().toLowerCase() ?? '';
  if (value === '') {
    return 'unknown';
  }
  if (BLOCKED_KEYWORDS.has(value)) {
    return value;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'other';
  }
  const scheme = url.protocol.slice(0, -1);
  if (scheme.endsWith('-extension')) {
    return 'extension';
  }
  if (LEGACY_SCHEMES.has(scheme)) {
    return scheme;
  }
  if (['http', 'https', 'ws', 'wss'].includes(scheme) && url.hostname !== '') {
    return url.hostname.slice(0, MAX_HOST_LENGTH);
  }
  return 'other';
};

const toViolations = (body: z.infer<typeof reportBodySchema>): CspViolation[] => {
  if (!Array.isArray(body)) {
    const report = body['csp-report'];
    return [
      {
        directive: normaliseDirective(
          report['effective-directive'] ?? report['violated-directive']
        ),
        blocked: classifyBlockedResource(report['blocked-uri']),
      },
    ];
  }
  return body
    .filter(entry => entry.type === 'csp-violation')
    .map(entry => ({
      directive: normaliseDirective(entry.body?.effectiveDirective),
      blocked: classifyBlockedResource(entry.body?.blockedURL),
    }));
};

// Same lazily-created, registry-change-aware singleton as the other gateway
// counters in server.ts, so repeated createServer calls in tests do not throw
// "metric already registered".
let counterEntry: { registryRef: object; counter: Counter<'directive'> } | null = null;

const getOrCreateViolationCounter = (): Counter<'directive'> => {
  const registry = getMetricsRegistry();
  if (counterEntry && counterEntry.registryRef === registry) {
    return counterEntry.counter;
  }
  const counter = new Counter({
    name: 'gateway_csp_violations_total',
    help: 'Total Content-Security-Policy violations reported by browsers, labelled by violated directive.',
    labelNames: ['directive'] as const,
    registers: [registry],
  });
  counterEntry = { registryRef: registry, counter };
  return counter;
};

export type CspReportConfig = {
  logger: ServiceLogger;
};

export const registerCspReportRoutes = async (
  app: FastifyInstance,
  config: CspReportConfig
): Promise<void> => {
  const { logger } = config;
  const violationCounter = getOrCreateViolationCounter();

  // Encapsulated so the report parsers apply to this route only. Any other
  // content type gets Fastify's 415.
  await app.register(async scoped => {
    scoped.removeAllContentTypeParsers();
    scoped.addContentTypeParser(
      REPORT_CONTENT_TYPES,
      { parseAs: 'string', bodyLimit: MAX_REPORT_BYTES },
      (_req, body, done) => {
        try {
          done(null, JSON.parse(String(body)));
        } catch {
          done(Object.assign(new Error('invalid JSON'), { statusCode: 400 }), undefined);
        }
      }
    );

    scoped.post(
      CSP_REPORT_PATH,
      {
        config: { public: true, csrfExempt: true, rateLimit: CSP_REPORT_RATE_LIMIT },
        bodyLimit: MAX_REPORT_BYTES,
        schema: {
          tags: ['monitoring'],
          summary: 'Collect a browser Content-Security-Policy violation report',
        },
      },
      async (req, reply) => {
        const parsed = reportBodySchema.safeParse(req.body);
        if (!parsed.success) {
          return reply.code(400).send({ error: 'not a CSP report' });
        }
        toViolations(parsed.data).forEach(({ directive, blocked }) => {
          violationCounter.inc({ directive });
          logger.warn('csp violation reported', { directive, blocked });
        });
        return reply.code(204).send();
      }
    );
  });
};
