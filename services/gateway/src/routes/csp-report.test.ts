import { __resetMetricsForTest, getMetricsRegistry } from '@adopt-dont-shop/observability';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { makeTestLogger } from '../../test/helpers/test-logger.js';
import {
  CSP_REPORT_PATH,
  classifyBlockedResource,
  normaliseDirective,
  registerCspReportRoutes,
} from './csp-report.js';

const legacyReport = (overrides: Record<string, string> = {}) => ({
  'csp-report': {
    'document-uri': 'https://adoptdontshop.app/pets/123?token=secret',
    'effective-directive': 'style-src-elem',
    'violated-directive': "style-src-elem 'self'",
    'blocked-uri': 'inline',
    'original-policy': "default-src 'self'",
    ...overrides,
  },
});

const reportingApiReport = (body: Record<string, string> = {}) => [
  {
    type: 'csp-violation',
    url: 'https://adoptdontshop.app/pets/123?token=secret',
    body: {
      documentURL: 'https://adoptdontshop.app/pets/123?token=secret',
      effectiveDirective: 'script-src-elem',
      blockedURL: 'https://evil.example.com/x.js?session=abc',
      ...body,
    },
  },
];

const violationCount = async (directive: string): Promise<number> => {
  const metric = await getMetricsRegistry().getSingleMetric('gateway_csp_violations_total')?.get();
  return metric?.values.find(v => v.labels.directive === directive)?.value ?? 0;
};

describe('normaliseDirective', () => {
  it('keeps a known directive and drops the policy value that follows it', () => {
    expect(normaliseDirective("script-src 'self'")).toBe('script-src');
    expect(normaliseDirective('STYLE-SRC-ELEM')).toBe('style-src-elem');
  });

  it('maps anything unknown or missing to other so label cardinality stays bounded', () => {
    expect(normaliseDirective('made-up-src')).toBe('other');
    expect(normaliseDirective('')).toBe('other');
    expect(normaliseDirective(undefined)).toBe('other');
  });
});

describe('classifyBlockedResource', () => {
  it.each([
    ['inline', 'inline'],
    ['eval', 'eval'],
    ['data', 'data'],
    ['self', 'self'],
    ['', 'unknown'],
    [undefined, 'unknown'],
  ])('keeps the keyword %j as %s', (input, expected) => {
    expect(classifyBlockedResource(input)).toBe(expected);
  });

  it('reduces a URL to its host, dropping path, query, fragment and credentials', () => {
    expect(
      classifyBlockedResource('https://user:pw@cdn.example.com:8443/a/b.js?token=x#frag')
    ).toBe('cdn.example.com');
  });

  it('reduces non-http schemes to a fixed class', () => {
    expect(classifyBlockedResource('data:image/png;base64,AAAA')).toBe('data');
    expect(classifyBlockedResource('blob:https://adoptdontshop.app/uuid')).toBe('blob');
    expect(classifyBlockedResource('chrome-extension://abcdef/inject.js')).toBe('extension');
    expect(classifyBlockedResource('weird://thing')).toBe('other');
    expect(classifyBlockedResource('not a url at all')).toBe('other');
  });
});

describe(`POST ${CSP_REPORT_PATH}`, () => {
  let app: FastifyInstance;
  let testLogger: ReturnType<typeof makeTestLogger>;

  beforeEach(async () => {
    __resetMetricsForTest();
    testLogger = makeTestLogger();
    app = Fastify({ logger: false });
    await registerCspReportRoutes(app, { logger: testLogger.logger });
  });

  afterEach(async () => {
    await app.close();
    __resetMetricsForTest();
  });

  it('accepts a legacy application/csp-report report, counts it and logs safe fields only', async () => {
    const res = await app.inject({
      method: 'POST',
      url: CSP_REPORT_PATH,
      headers: { 'content-type': 'application/csp-report' },
      payload: JSON.stringify(legacyReport()),
    });

    expect(res.statusCode).toBe(204);
    expect(await violationCount('style-src-elem')).toBe(1);
    expect(testLogger.events).toEqual([
      expect.objectContaining({
        message: 'csp violation reported',
        meta: expect.objectContaining({ directive: 'style-src-elem', blocked: 'inline' }),
      }),
    ]);
    const logged = JSON.stringify(testLogger.events);
    expect(logged).not.toContain('secret');
    expect(logged).not.toContain('/pets/123');
  });

  it('falls back to violated-directive when effective-directive is absent', async () => {
    const res = await app.inject({
      method: 'POST',
      url: CSP_REPORT_PATH,
      headers: { 'content-type': 'application/csp-report' },
      payload: JSON.stringify({
        'csp-report': { 'violated-directive': "img-src 'self' data:", 'blocked-uri': 'eval' },
      }),
    });

    expect(res.statusCode).toBe(204);
    expect(await violationCount('img-src')).toBe(1);
  });

  it('accepts a Reporting API application/reports+json batch and records each violation', async () => {
    const res = await app.inject({
      method: 'POST',
      url: CSP_REPORT_PATH,
      headers: { 'content-type': 'application/reports+json' },
      payload: JSON.stringify([
        ...reportingApiReport(),
        ...reportingApiReport({ effectiveDirective: 'connect-src', blockedURL: 'inline' }),
      ]),
    });

    expect(res.statusCode).toBe(204);
    expect(await violationCount('script-src-elem')).toBe(1);
    expect(await violationCount('connect-src')).toBe(1);
    expect(testLogger.events[0]?.meta).toEqual(
      expect.objectContaining({ directive: 'script-src-elem', blocked: 'evil.example.com' })
    );
    const logged = JSON.stringify(testLogger.events);
    expect(logged).not.toContain('session=abc');
    expect(logged).not.toContain('x.js');
  });

  it('answers 204 for other report types without recording anything', async () => {
    const res = await app.inject({
      method: 'POST',
      url: CSP_REPORT_PATH,
      headers: { 'content-type': 'application/reports+json' },
      payload: JSON.stringify([{ type: 'deprecation', body: { id: 'x' } }]),
    });

    expect(res.statusCode).toBe(204);
    expect(testLogger.events).toHaveLength(0);
  });

  it('buckets an unknown directive as other', async () => {
    await app.inject({
      method: 'POST',
      url: CSP_REPORT_PATH,
      headers: { 'content-type': 'application/csp-report' },
      payload: JSON.stringify(legacyReport({ 'effective-directive': 'attacker-chosen-label' })),
    });

    expect(await violationCount('other')).toBe(1);
    expect(await violationCount('attacker-chosen-label')).toBe(0);
  });

  it('refuses a body that is not valid JSON', async () => {
    const res = await app.inject({
      method: 'POST',
      url: CSP_REPORT_PATH,
      headers: { 'content-type': 'application/csp-report' },
      payload: '{not json',
    });

    expect(res.statusCode).toBe(400);
    expect(testLogger.events).toHaveLength(0);
  });

  it('refuses JSON that is not a CSP report', async () => {
    const res = await app.inject({
      method: 'POST',
      url: CSP_REPORT_PATH,
      headers: { 'content-type': 'application/csp-report' },
      payload: JSON.stringify({ hello: 'world' }),
    });

    expect(res.statusCode).toBe(400);
  });

  it('refuses a body over the size cap', async () => {
    const res = await app.inject({
      method: 'POST',
      url: CSP_REPORT_PATH,
      headers: { 'content-type': 'application/csp-report' },
      payload: JSON.stringify(legacyReport({ 'original-policy': 'x'.repeat(16 * 1024) })),
    });

    expect(res.statusCode).toBe(413);
    expect(testLogger.events).toHaveLength(0);
  });

  it('refuses a content type that is not a report format', async () => {
    const res = await app.inject({
      method: 'POST',
      url: CSP_REPORT_PATH,
      headers: { 'content-type': 'text/plain' },
      payload: JSON.stringify(legacyReport()),
    });

    expect(res.statusCode).toBe(415);
  });

  it('rate-limits a single source address', async () => {
    const limited = Fastify({ logger: false });
    const { default: rateLimit } = await import('@fastify/rate-limit');
    await limited.register(rateLimit, { global: false });
    await registerCspReportRoutes(limited, { logger: testLogger.logger });
    try {
      const send = () =>
        limited.inject({
          method: 'POST',
          url: CSP_REPORT_PATH,
          headers: { 'content-type': 'application/csp-report' },
          payload: JSON.stringify(legacyReport()),
        });
      const statuses: number[] = [];
      for (let i = 0; i < 31; i += 1) {
        statuses.push((await send()).statusCode);
      }
      expect(statuses.slice(0, 30).every(s => s === 204)).toBe(true);
      expect(statuses[30]).toBe(429);
    } finally {
      await limited.close();
    }
  });
});
